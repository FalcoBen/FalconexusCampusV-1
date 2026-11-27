import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';
import { GdprService } from './gdpr.service.js';
import { ConfirmDeletionDto } from './dto/confirm-deletion.dto.js';

@Controller('auth/gdpr')
export class GdprController {
  constructor(private readonly gdpr: GdprService) {}

  @Post('delete/confirm')
  @HttpCode(HttpStatus.OK)
  async deleteConfirm(@Body() dto: ConfirmDeletionDto) {
    const result = await this.gdpr.confirmDeletion(dto.token);
    if (!result.ok) {
      const messages: Record<string, string> = {
        invalid_or_expired:
          'This confirmation link is invalid or has expired. Request a new one from your account settings.',
        last_admin:
          'The last administrator account cannot be deleted. Promote another administrator first.',
      };
      throw new BadRequestException(
        messages[result.reason] ?? 'Deletion failed.',
      );
    }
    return { message: 'Your account and personal data have been deleted.' };
  }
}
