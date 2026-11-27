import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { EmailVerificationService } from './email-verification.service.js';
import { VerifyEmailDto } from './dto/verify-email.dto.js';
import { ResendEmailDto } from './dto/resend-email.dto.js';

const RESEND_MESSAGE =
  'If that address needs verification, a new link has been sent.';

@Controller('auth/email')
export class EmailController {
  constructor(private readonly email: EmailVerificationService) {}

  @Post('verify')
  @HttpCode(HttpStatus.OK)
  async verify(@Body() dto: VerifyEmailDto) {
    const result = await this.email.verify(dto.token);
    if (!result.ok) {
      throw new BadRequestException(
        'This verification link is invalid or has expired. Request a new one.',
      );
    }
    return { message: 'Email verified. You can sign in now.' };
  }

  @Post('resend')
  @HttpCode(HttpStatus.ACCEPTED)
  async resend(@Body() dto: ResendEmailDto) {
    await this.email.resend(dto.email);
    return { message: RESEND_MESSAGE };
  }

  @Post('change/confirm')
  @HttpCode(HttpStatus.OK)
  async changeConfirm(@Body() dto: VerifyEmailDto) {
    const result = await this.email.confirmEmailChange(dto.token);
    if (!result.ok) {
      const messages: Record<string, string> = {
        invalid_or_expired:
          'This confirmation link is invalid or has expired. Request a new one.',
        email_taken: 'That email address is already in use.',
      };
      throw new BadRequestException(
        messages[result.reason] ?? 'Confirmation failed.',
      );
    }
    return { message: 'Email address updated.', email: result.email };
  }
}
