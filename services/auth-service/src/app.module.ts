import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
// import { ConfigModule } from '@nestjs/config';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module.js';
import { MailModule } from './mail/mail.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { HealthController } from './health.controller.js';
import { SeedingModule } from './seeding/seeding.module.js';

@Module({
  imports: [
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
    // HealthController injects PrismaService, RedisService and the two seeding
    // services; importing them here keeps that dependency explicit instead of
    // relying on AuthModule having pulled them in.
    PrismaModule,
    RedisModule,
    SeedingModule,
    MailModule,
    AuthModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
