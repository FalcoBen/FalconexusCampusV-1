import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { ThrottlerModule } from '@nestjs/throttler';
import { PasswordHasher } from '@nestjs/authentication';
import { PrismaModule } from '../prisma/prisma.module.js';
import { SeedingModule } from '../seeding/seeding.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { SessionAuthGuard } from './session-auth.guard.js';
import { RolesGuard } from './roles.guard.js';
import { GithubStrategy } from './strategies/github.strategy.js';
import { GoogleStrategy } from './strategies/google.strategy.js';
import { IntraStrategy } from './strategies/intra42.strategy.js';
import { TwoFactorController } from './two-factor/two-factor.controller.js';
import { TwoFactorService } from './two-factor/two-factor.service.js';
import { EmailModule } from './email/email.module.js';
import { GdprModule } from './gdpr/gdpr.module.js';

@Module({
  imports: [
    PrismaModule,
    SeedingModule,
    PassportModule,
    EmailModule,
    GdprModule,
    ThrottlerModule.forRoot([{ limit: 10, ttl: 60_000 }]),
  ],
  controllers: [AuthController, TwoFactorController],
  providers: [
    AuthService,
    PasswordHasher,
    SessionAuthGuard,
    RolesGuard,
    GithubStrategy,
    GoogleStrategy,
    IntraStrategy,
    TwoFactorService,
  ],
  exports: [AuthService, SessionAuthGuard, RolesGuard, TwoFactorService],
})
export class AuthModule {}
