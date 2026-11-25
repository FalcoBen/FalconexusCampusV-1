import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

/**
 * Hard bounds on the database path.
 *
 * Without these node-postgres waits forever: a hung query holds one of the five
 * pool slots until the client gives up. With pgbouncer's `query_wait_timeout =
 * 120` and nginx's `proxy_read_timeout 60s`, the browser saw a 504 after a full
 * minute, and five such requests exhausted the pool for everyone else. Failing
 * in seconds turns that into a fast 503 the caller can retry.
 */
const CONNECT_TIMEOUT_MS = 3_000;
const QUERY_TIMEOUT_MS = 5_000;
const POOL_SIZE = 5;

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const connectionString = process.env.DATABASE_URL!;
    const adapter = new PrismaPg(
      {
        connectionString,
        max: POOL_SIZE,
        // Bounds "wait for a free connection in the pool".
        connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
        // Bounds "wait for the server to answer a query". This has to be the
        // client-side `query_timeout`, not the server-side `statement_timeout`:
        // pgbouncer rejects `statement_timeout` as an unsupported startup
        // parameter and lists `options` in `ignore_startup_parameters`, so
        // neither way of asking Postgres to enforce it gets through the pooler.
        query_timeout: QUERY_TIMEOUT_MS,
      },
      {
        schema: 'auth',
      },
    );
    super({ adapter });
  }

  /**
   * Connect eagerly so a bad DATABASE_URL fails at boot. A database that is
   * merely DOWN must not abort startup: with `restart: unless-stopped` that
   * turns a Postgres blip into a crash loop of this container, and the pool
   * reconnects by itself once Postgres returns.
   */
  async onModuleInit() {
    try {
      await this.$connect();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      process.stderr.write(
        `Database not reachable at startup, continuing and retrying in the background: ${message}\n`,
      );
    }
  }

  async onModuleDestroy() {
    await this.$disconnect(); // release pool connections on graceful shutdown
  }

  /**
   * Readiness probe: exercises the real pool rather than a cached flag, and
   * returns false instead of throwing so the health endpoint can answer 503.
   */
  async ping(): Promise<boolean> {
    try {
      await this.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
