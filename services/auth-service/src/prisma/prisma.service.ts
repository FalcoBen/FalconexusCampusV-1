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
        // Pool cap: `?connection_limit=` in the URL is IGNORED by the driver
        // adapter (measured — DATABASE_TOPOLOGY_DECISION.md §3 evidence table).
        // 5 conns x 4 services = 20, safely under Postgres max_connections=100.
        max: 5,
      },
      {
        // pg ignores `?schema=` — the adapter must set search_path itself so
        // every query resolves to the `auth` schema (db_dev.md §11).
        schema: 'auth',
      },
    );
    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect(); // open the pool once at boot, fail fast if the DB is down
  }

  async onModuleDestroy() {
    await this.$disconnect(); // release pool connections on graceful shutdown
  }
}
