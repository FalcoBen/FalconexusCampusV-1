import {
  Controller,
  Post,
  Body,
  Req,
  Res,
  UseGuards,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { TwoFactorService } from './two-factor.service.js';
import { SessionAuthGuard } from '../session-auth.guard.js';
import { TwoFactorCodeDto } from './dto/two-factor-code.dto.js';
import { AuthService } from '../auth.service.js';
import {
  cookieOptions,
  TWO_FACTOR_COOKIE,
  TWO_FACTOR_COOKIE_PATH,
} from '../cookie.config.js';
import { TwoFactorSetupDto } from './dto/two-factor-setup.dto.js';
import { TwoFactorDisableDto } from './dto/two-factor-disable.dto.js';
interface RequestWithUser extends Request {
  user: {
    sub: number;
    email: string;
    role: string;
  };
}

@Controller('auth/2fa')
export class TwoFactorController {
  constructor(
    private readonly twoFactorService: TwoFactorService,
    private readonly authService: AuthService,
  ) {}

  @Post('generate')
  @UseGuards(SessionAuthGuard)
  async register(@Req() req: RequestWithUser, @Body() body: TwoFactorSetupDto) {
    return this.twoFactorService.generateTwoFactorQRCode(
      req.user.sub,
      req.user.email,
      body.password,
    );
  }

  @Post('turn-on')
  @UseGuards(SessionAuthGuard)
  async turnOnTwoFactor(
    @Req() req: RequestWithUser,
    @Body() body: TwoFactorCodeDto,
  ) {
    return this.twoFactorService.turnOnTwoFactor(req.user.sub, body.code);
  }

  @Post('disable')
  @UseGuards(SessionAuthGuard)
  async disableTwoFactor(
    @Req() req: RequestWithUser,
    @Body() body: TwoFactorDisableDto,
  ) {
    return this.twoFactorService.disableTwoFactor(
      req.user.sub,
      body.code,
      body.password,
    );
  }

  @Post('authenticate')
  async authenticateTwoFactor(
    @Body() body: TwoFactorCodeDto,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const challengeToken = req.cookies?.[TWO_FACTOR_COOKIE];
    if (!challengeToken) {
      throw new UnauthorizedException(
        '2FA session missing or expired. Please sign in again.',
      );
    }

    const result = await this.authService.completeTwoFactorLogin(
      challengeToken,
      body.code,
      { ip: req.ip, userAgent: req.headers['user-agent'] },
    );

    res.clearCookie(TWO_FACTOR_COOKIE, { path: TWO_FACTOR_COOKIE_PATH });
    res.cookie('session', result.session_token, cookieOptions);

    return { message: result.message, user: result.user };
  }
}
