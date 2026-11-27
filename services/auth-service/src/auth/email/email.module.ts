import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { SeedingModule } from '../../seeding/seeding.module.js';
import { EmailController } from './email.controller.js';
import { EmailVerificationService } from './email-verification.service.js';
import { AuthTokenService } from './auth-token.service.js';
import { AuthCleanupService } from './auth-cleanup.service.js';


@Module({
  imports: [PrismaModule, SeedingModule],
  controllers: [EmailController],
  providers: [EmailVerificationService, AuthTokenService, AuthCleanupService],
  exports: [EmailVerificationService, AuthTokenService],
})
export class EmailModule {}
