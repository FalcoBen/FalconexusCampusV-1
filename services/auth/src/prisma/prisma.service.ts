import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
// NOT '@prisma/client': the Prisma 7 `prisma-client` generator emits real TS
// source into src/generated/prisma (db_dev.md §11 — "import from
// generated/prisma/client"). The folder is git-ignored and rebuilt by `make db`.
// `.js` extension required: this package is ESM ("type": "module", nodenext).
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy {
  constructor(configService: ConfigService) {
    const adapter = new PrismaPg(
      {
        connectionString: configService.getOrThrow<string>('DATABASE_URL'),
        max: 5,
      },
      {
        schema: 'auth',
      },
    );
    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
