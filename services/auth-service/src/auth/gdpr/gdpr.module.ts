import { Module } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaModule } from '../../prisma/prisma.module.js';
import { SeedingModule } from '../../seeding/seeding.module.js';
import { EmailModule } from '../email/email.module.js';
import { GdprController } from './gdpr.controller.js';
import { GdprService } from './gdpr.service.js';

@Module({
  imports: [PrismaModule, SeedingModule, EmailModule],
  controllers: [GdprController],
  providers: [GdprService, PasswordHasher],
  exports: [GdprService],
})
export class GdprModule {}
