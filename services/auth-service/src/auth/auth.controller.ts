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
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { SignUpDto } from './dto/signup.dto.js';
import { SignInDto } from './dto/signin.dto.js';
import { SessionAuthGuard } from './session-auth.guard.js';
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
    private readonly config: ConfigService,
  ) {}

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('signup')
  @HttpCode(HttpStatus.CREATED)
  async signup(
    @Body() signupDto: SignUpDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.signup(signupDto, sessionMeta(req));
    res.cookie('session', result.session_token, cookieOptions);
    return { message: result.message, user: result.user };
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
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
      return await this.authService.getDataProfile(current.sub);
    } catch {
      // Session points at a user that no longer exists: treat as anonymous.
      return { user: null };
    }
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
    const successUrl = this.config.getOrThrow<string>('FRONTEND_REDIRECT_URL');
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
