import { Injectable, OnModuleDestroy, OnModuleInit, Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);
  private isConnected = false;

  constructor() {
    const connectionString =
      process.env.DATABASE_URL;
    const adapter = new PrismaPg(
      { connectionString,
        max: 5,
        
      },
      { schema: 'settings' },
    );

    super({ adapter });
  }

  async onModuleInit() {
    if (!process.env.DATABASE_URL) {
      this.logger.warn(
        'DATABASE_URL not provided. Operating with fallback for local development.',
      );
      return;
    }

    try {
      await this.$connect();
      this.isConnected = true;
      this.logger.log('Prisma connected to PostgreSQL (settings schema)');
    } catch (err) {
      this.logger.warn(
        `Could not connect to PostgreSQL: ${(err as Error).message}. Operating with fallback.`,
      );
    }
  }

  async onModuleDestroy() {
    if (this.isConnected) {
      try {
        await this.$disconnect();
      } catch {
      }
    }
  }
}
