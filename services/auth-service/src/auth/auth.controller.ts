import {
  ConflictException,
  Controller,
  Logger,
  Post,
  Body,
  HttpCode,
  HttpStatus,
  Res,
  Req,
  Get,
  Query,
  UseGuards,
  ForbiddenException,
  UnauthorizedException,
  StreamableFile,
  Header,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { Throttle, SkipThrottle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { GdprService } from './gdpr/gdpr.service.js';
import { isExportFormat } from './gdpr/gdpr-export.util.js';
import { RequestDeletionDto } from './gdpr/dto/request-deletion.dto.js';
import { SignUpDto } from './dto/signup.dto.js';
import { SignInDto } from './dto/signin.dto.js';
import { ChangeEmailDto } from './email/dto/change-email.dto.js';
import { SessionAuthGuard } from './session-auth.guard.js';
import { isDependencyUnavailable } from '../common/prisma-errors.js';
import { GithubAuthGuard } from './guards/github-auth.guard.js';
import { GoogleAuthGuard } from './guards/google-auth.guard.js';
import { IntraAuthGuard } from './guards/intra42-auth.gard.js';
import {
  cookieOptions,
  sessionMeta,
  TWO_FACTOR_COOKIE,
  twoFactorCookieOptions,
} from './cookie.config.js';

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);
  constructor(
    private readonly authService: AuthService,
    private readonly gdpr: GdprService,
  ) {}

  // Hardcoded limits, matched by the nginx zones in
  // services/gateway/conf.d/upstreams.conf (login_zone 60r/m, burst 20).
  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('signup')
  @HttpCode(HttpStatus.CREATED)
  async signup(@Body() signupDto: SignUpDto) {
    const result = await this.authService.signup(signupDto);
    return { message: result.message };
  }

  @Throttle({ default: { limit: 60, ttl: 60_000 } })
  @Post('signin')
  @HttpCode(HttpStatus.OK)
  async signin(
    @Body() dto: SignInDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.signin(dto, sessionMeta(req));

    if ('isTwoFactorRequired' in result) {
      res.cookie(
        TWO_FACTOR_COOKIE,
        result.challenge_token,
        twoFactorCookieOptions,
      );
      return { isTwoFactorRequired: true, message: result.message };
    }

    res.cookie('session', result.session_token, cookieOptions);
    return { message: result.message, user: result.user };
  }
  @Get('session')
  async session(@Req() req: Request) {
    const token = req.cookies?.session;
    if (!token) return { user: null };

    const current = await this.authService.validateSession(token);
    if (!current) return { user: null };

    try {
      const profile = await this.authService.getDataProfile(current.sub);
      // expiresAt is the absolute deadline (ms) of the DB session. The frontend
      // uses it to warn the user before the session lapses.
      return { ...profile, expiresAt: current.expiresAt };
    } catch (error) {
      // getDataProfile only throws UnauthorizedException, and only when the row
      // is gone. A dependency error is not that: rethrow it so the filter
      // answers 503 and the user keeps a session that is still valid. Swallowing
      // it here signs the user out silently, which is worse than the outage.
      if (isDependencyUnavailable(error)) throw error;
      // Session points at a user that no longer exists: treat as anonymous.
      return { user: null };
    }
  }

  // Extend the current session before it lapses. The frontend calls this from
  // the "session about to expire" dialog. Rotates the token and re-sets the
  // cookie, so the browser keeps a fresh value.
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('session/refresh')
  @HttpCode(HttpStatus.OK)
  async refreshSession(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.rotateSession(
      req.cookies?.session,
      sessionMeta(req),
    );
    if (!result) {
      throw new UnauthorizedException('Session expired or invalid');
    }

    res.cookie('session', result.token, cookieOptions);
    return {
      message: 'Session refreshed',
      expiresAt: result.expiresAt.getTime(),
    };
  }

  /**
   * hadchi lik a fahd like recheck it and tell me cause this is a solution for a 500 inside my code
   * verify must never be throttled.  
   *
   * Nginx calls this endpoint via `auth_request` for EVERY protected API  
   * request (see services/gateway/conf.d/api-locations.conf). A throttle  
   * rejection here (429) is not a 401/403, so nginx converts it into a  
   * 500 for the client — meaning a burst of parallel requests from one  
   * user (page load, reconnect, multiple tabs) could turn into 500s even  
   * though the session is valid.  
   *
   * Rate limiting still applies at the edge: nginx's `api_zone` limit_req  
   * bounds how fast any client can reach protected endpoints, so skipping  
   * the throttle here does not open a brute-force path — it only removes  
   * the throttle-to-500 conversion on the internal verify subrequest.  
   */
  @SkipThrottle()
  @UseGuards(SessionAuthGuard)
  @Get('verify')
  async verify(@Req() req: any, @Res({ passthrough: true }) res: Response) {
    // The guard already validated the session and cached the immutable tag with
    // it. Returning only the tag avoids loading the full profile on every
    // protected API request.
    res.setHeader('X-User-Tag', req.user.userTag);
    res.setHeader('Cache-Control', 'no-store');
    return { userTagId: req.user.userTag };
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(SessionAuthGuard)
  @Post('email/change')
  @HttpCode(HttpStatus.ACCEPTED)
  async changeEmail(@Req() req: any, @Body() dto: ChangeEmailDto) {
    const result = await this.authService.requestEmailChange(
      req.user.sub,
      dto.email,
    );
    if (!result.ok) {
      const messages: Record<string, string> = {
        not_found: 'Account not found.',
        same_email: 'That is already your email address.',
        email_taken: 'That email address is already in use.',
        blacklisted:
          'That email address belongs to a deleted account and cannot be used again.',
      };
      throw new ConflictException(messages[result.reason] ?? 'Request failed.');
    }
    return {
      message:
        'Check the new inbox to confirm the change. The address stays pending until then.',
    };
  }

  // --- GDPR (auth-only scope) ------------------------------------------------

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(SessionAuthGuard)
  @Get('gdpr/export')
  @Header('Cache-Control', 'no-store')
  async gdprExport(
    @Req() req: any,
    @Res({ passthrough: true }) res: Response,
    @Query('format') format?: string,
  ): Promise<StreamableFile> {
    const data = await this.gdpr.exportData(req.user.sub);
    const chosen = isExportFormat(format) ? format : 'json';
    const file = await this.gdpr.serializeExport(data, chosen);

    res.setHeader('Content-Type', file.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="nexuscampus-my-data.${file.extension}"`,
    );

    await this.gdpr.notifyExportReady(req.user.sub, chosen);
    // StreamableFile writes the raw bytes. Returning a bare Buffer would let
    // Nest JSON-serialize it (a PDF would arrive as {"type":"Buffer",...}).
    return new StreamableFile(file.body);
  }

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @UseGuards(SessionAuthGuard)
  @Post('gdpr/delete/request')
  @HttpCode(HttpStatus.ACCEPTED)
  async gdprDeleteRequest(@Req() req: any, @Body() dto: RequestDeletionDto) {
    const result = await this.gdpr.requestDeletion(req.user.sub, dto?.password);
    if (!result.ok) {
      if (result.reason === 'password_required') {
        throw new ForbiddenException({
          statusCode: 403,
          code: 'PASSWORD_REQUIRED',
          message: 'Enter your password to confirm the deletion.',
        });
      }
      const messages: Record<string, string> = {
        not_found: 'Account not found.',
        invalid_password: 'That password is not correct.',
        last_admin:
          'The last administrator account cannot be deleted. Promote another administrator first.',
      };
      throw new ConflictException(messages[result.reason] ?? 'Request failed.');
    }
    return {
      message:
        'Confirmation sent. Open the link in your email to delete the account. Nothing is removed until then.',
    };
  }

  @Post('signout')
  @HttpCode(HttpStatus.OK)
  async signout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.authService.signout(req.cookies?.session);

    res.clearCookie('session', {
      path: '/',
      httpOnly: true,
      secure: cookieOptions.secure,
      sameSite: cookieOptions.sameSite,
    });
    return { message: 'Signed out successfully' };
  }

  @UseGuards(SessionAuthGuard)
  @Get('profile')
  getProfile(@Req() req: any) {
    return this.authService.getDataProfile(req.user.sub);
  }

  private async finishOAuth(
    provider: 'github' | 'google' | 'intra42',
    cancelledCode: string,
    req: any,
    res: Response,
  ): Promise<void> {
    const successUrl = process.env.FRONTEND_REDIRECT_URL;
    if(!successUrl)
        throw new Error('FRONTEND_REDIRECT_URL environment variable is missing or undefined');
    const frontendOrigin = new URL(successUrl).origin;
    const fail = (code: string) =>
      res.redirect(`${frontendOrigin}/auth?error=${code}`);

    if (!req.user) return fail(cancelledCode);

    try {
      const result = await this.authService.loginWithOAuth(
        req.user,
        sessionMeta(req),
      );

      if (result.isTwoFactorRequired) {
        res.cookie(
          TWO_FACTOR_COOKIE,
          result.challenge_token,
          twoFactorCookieOptions,
        );
        return res.redirect(`${frontendOrigin}/auth?2fa=required`);
      }

      res.cookie('session', result.session_token, cookieOptions);
      return res.redirect(successUrl);
    } catch (error) {
      if (error instanceof ConflictException) {
        this.logger.warn(
          `OAuth ${provider} sign-in conflicts with an existing account`,
        );
        return fail('oauth_conflict');
      }
      // Deleted accounts are blacklisted and cannot come back through a
      // provider; tell the frontend why instead of a generic failure.
      if (error instanceof ForbiddenException) {
        this.logger.warn(
          `OAuth ${provider} sign-in blocked: the account was deleted`,
        );
        return fail('account_blocked');
      }
      this.logger.error(
        `OAuth ${provider} callback failed: ${
          error instanceof Error ? error.message : String(error)
        }`,
        error instanceof Error ? error.stack : undefined,
      );
      return fail('oauth_failed');
    }
  }

  @Get('github')
  @UseGuards(GithubAuthGuard)
  githubLogin() {}

  @Get('github/callback')
  @UseGuards(GithubAuthGuard)
  async githubCallback(@Req() req: any, @Res() res: Response) {
    return this.finishOAuth('github', 'github_cancelled', req, res);
  }

  @Get('google')
  @UseGuards(GoogleAuthGuard)
  googleLogin() {}

  @Get('google/callback')
  @UseGuards(GoogleAuthGuard)
  async googleCallback(@Req() req: any, @Res() res: Response) {
    return this.finishOAuth('google', 'google_cancelled', req, res);
  }

  @Get('intra42')
  @UseGuards(IntraAuthGuard)
  IntraLogin() {}

  @Get('intra42/callback')
  @UseGuards(IntraAuthGuard)
  async intraCallback(@Req() req: any, @Res() res: Response) {
    return this.finishOAuth('intra42', 'intra_cancelled', req, res);
  }
}
