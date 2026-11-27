import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { SeedClient } from './seed-client.service.js';

const TICK_MS = 2_000;
const BATCH = 20;
// A retryable failure (seeder unreachable, 5xx, 429, timeout) never becomes
// terminal: the row stays pending with this capped backoff, so a projection
// that missed its window heals by itself once the seeder is back. Only a real
// contract error (a non-retryable 4xx) is marked `failed`, and that is worth an
// alarm rather than a silent ghost user.
const SEED_BACKOFF_MAX_MS = 5 * 60_000;
// Prefix written to `lastError` for the terminal rows. It is also what the
// startup sweep keys off: everything *without* it was a transient failure and
// gets re-armed.
const PERMANENT_PREFIX = '[permanent]';

@Injectable()
export class SeedWorker implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SeedWorker.name);
  private timer?: NodeJS.Timeout;
  private running = false;
  // The re-arm sweep runs once, on the first drain that reaches the database.
  // Doing it there (instead of in onModuleInit) means a database that is down
  // at boot cannot leave the stale rows behind: the sweep just runs later.
  private rearmed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly client: SeedClient,
  ) {}

  onModuleInit() {
    if (!this.client.configured) {
      // Not fatal: accounts still get created, their outbox rows just wait.
      this.logger.warn('SEEDER_URL not set: seed worker disabled');
      return;
    }
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref?.();
    this.logger.log(
      `seed worker started (tick ${TICK_MS}ms, retry backoff capped at ${Math.round(
        SEED_BACKOFF_MAX_MS / 1000,
      )}s, no attempt ceiling)`,
    );
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return; // a slow drain must not stack up
    this.running = true;
    try {
      await this.drain();
    } catch (err) {
      this.logger.error(`drain failed: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  private async drain(): Promise<void> {
    if (!this.rearmed) {
      await this.rearmFailedRows();
      this.rearmed = true;
    }

    const pending = await this.prisma.seedOutbox.findMany({
      where: { status: 'pending', nextRetryAt: { lte: new Date() } },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });

    for (const row of pending) {
      const user = await this.prisma.user.findUnique({
        where: { userId: row.userId },
      });
      if (!user) {
        await this.prisma.seedOutbox.update({
          where: { id: row.id },
          data: {
            status: 'failed',
            lastError: `${PERMANENT_PREFIX} user no longer exists`,
          },
        });
        continue;
      }

      const result = await this.client.send({
        userTagId: user.userTagId,
        username: user.username,
        email: user.email,
        avatarUrl: user.avatarUrl,
      });

      if (result.ok) {
        await this.prisma.seedOutbox.update({
          where: { id: row.id },
          data: {
            status: 'sent',
            sentAt: new Date(),
            attempts: row.attempts + 1,
            lastError: null,
          },
        });
        this.logger.log(
          `seeded ${user.userTagId} (${row.event}; ${result.created} created, ${result.updated} updated)`,
        );
        continue;
      }

      // A non-retryable 4xx (e.g. 409, or a body naming another userTagId) is a
      // contract error and is terminal. Everything else stays pending: an
      // attempt ceiling would turn a two-minute outage into a permanently
      // invisible user, because nothing in this process can tell that the
      // seeder has come back.
      const attempts = row.attempts + 1;
      await this.prisma.seedOutbox.update({
        where: { id: row.id },
        data: {
          attempts,
          lastError: result.retryable
            ? result.error
            : `${PERMANENT_PREFIX} ${result.error}`,
          status: result.retryable ? 'pending' : 'failed',
          nextRetryAt: new Date(Date.now() + backoffMs(attempts)),
        },
      });
      if (result.retryable) {
        // Visible on every attempt: a misconfigured seeder (wrong DSN, auth
        // schema without grants, projection tables missing) has to be
        // diagnosable from `docker compose logs auth-service` alone.
        this.logger.warn(
          `seed attempt ${attempts} failed for ${user.userTagId} (still pending): ${result.error}`,
        );
      } else {
        this.logger.error(
          `seed permanently failed for ${user.userTagId}: ${result.error}`,
        );
      }
    }
  }

  /**
   * Re-arm rows that were marked `failed` while the seeder was unreachable.
   *
   * Older builds gave up after a fixed number of attempts, so an outage of a
   * few minutes left rows (and therefore users) permanently unprojected with no
   * way back except an admin running SQL. Those rows carry no PERMANENT_PREFIX,
   * so the sweep puts them back in the queue: once the seeder answers, every
   * ghost heals by itself. Contract errors keep their prefix and stay failed.
   */
  private async rearmFailedRows() {
    const stale = await this.prisma.seedOutbox.findMany({
      where: {
        status: 'failed',
        OR: [
          { lastError: null },
          // NOT on a nullable column would drop the NULL rows in SQL, so the
          // explicit `lastError: null` branch above is required.
          { NOT: { lastError: { startsWith: PERMANENT_PREFIX } } },
        ],
      },
      select: { id: true },
    });
    if (stale.length === 0) return;

    await this.prisma.seedOutbox.updateMany({
      where: { id: { in: stale.map((row) => row.id) } },
      data: { status: 'pending', attempts: 0, nextRetryAt: new Date() },
    });
    this.logger.log(
      `re-armed ${stale.length} seed row(s) that were marked failed during an outage`,
    );
  }
}

// 1s, 2s, 4s, ... capped at 5 minutes.
function backoffMs(attempts: number): number {
  return Math.min(1_000 * 2 ** (attempts - 1), SEED_BACKOFF_MAX_MS);
}
