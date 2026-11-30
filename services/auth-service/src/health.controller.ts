import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PrismaService } from './prisma/prisma.service.js';
import { RedisService } from './redis/redis.service.js';

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  @Get()
  health() {
    return {
      status: 'ok',
      service: 'auth',
      uptimeSeconds: Math.round(process.uptime()),
      time: new Date().toISOString(),
    };
  }

  @Get('ready')
  async ready(@Res({ passthrough: true }) res: Response) {
    const db = await this.prisma.ping();
    const cache = this.redis.available ? 'up' : 'down';

    res.status(db ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    if (!db) res.setHeader('Retry-After', '5');

    return {
      status: db ? 'ready' : 'unavailable',
      service: 'auth',
      dependencies: { database: db ? 'up' : 'down', cache },
      time: new Date().toISOString(),
    };
  }

  @Get('components')
  async components() {
    const db = await this.prisma.ping();
    const database = db ? 'up' : 'down';
    const cache = this.redis.available ? 'up' : 'down';

    return {
      status: db ? 'ok' : 'degraded',
      service: 'auth',
      components: { auth: 'up', database, cache },
      time: new Date().toISOString(),
    };
  }
}
