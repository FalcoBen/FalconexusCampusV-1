import { Module } from '@nestjs/common';
import { AuthModule } from './auth/auth.module.js';
import { MailModule } from './mail/mail.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { RedisModule } from './redis/redis.module.js';
import { HealthController } from './health.controller.js';
import { SeedingModule } from './seeding/seeding.module.js';

@Module({
  imports: [PrismaModule, RedisModule, SeedingModule, MailModule, AuthModule],
  controllers: [HealthController],
})
export class AppModule {}
