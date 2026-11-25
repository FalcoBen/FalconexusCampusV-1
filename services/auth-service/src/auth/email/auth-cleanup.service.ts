import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuthTokenService } from './auth-token.service.js';

// An unverified signup older than this is considered abandoned and removed.
// Without this, someone could "squat" an address (including a victim's) forever
// with a row nobody ever verified.
const ABANDONED_AFTER_MS = 48 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 60 * 60 * 1000; // hourly

// delete unverified accounts after a period of time and drop expired tokens
@Injectable()
export class AuthCleanupService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AuthCleanupService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: AuthTokenService,
  ) {}

  onModuleInit() {
    // Allow disabling in tests / one-off runs.
    if(process.env.AUTH_CLEANUP_DISABLED! === '1')
        return ;

    this.timer = setInterval(() => void this.tick(), SWEEP_INTERVAL_MS);
    this.timer.unref?.();
    // Run once shortly after boot so a freshly started stack cleans up too.
    const first = setTimeout(() => void this.tick(), 15_000);
    first.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.running) return; // a slow sweep must not stack up
    this.running = true;
    try {
      await this.tokens.sweepExpired();
      await this.clearStalePendingEmails();
      await this.deleteAbandoned();
    } catch (err) {
      this.logger.error(
        `cleanup sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async clearStalePendingEmails() {
    const stale = await this.prisma.user.findMany({
      where: { pendingEmail: { not: null } },
      select: {
        userId: true,
        authTokens: { where: { purpose: 'EMAIL_CHANGE' } },
      },
    });

    const now = Date.now();
    const ids = stale
      .filter((u) => u.authTokens.every((t) => t.expiresAt.getTime() < now))
      .map((u) => u.userId);

    if (ids.length === 0) return;
    await this.prisma.user.updateMany({
      where: { userId: { in: ids } },
      data: { pendingEmail: null },
    });
    this.logger.log(`cleared ${ids.length} stale pending email(s)`);
  }

  private async deleteAbandoned() {
    const cutoff = new Date(Date.now() - ABANDONED_AFTER_MS);
    // Only rows that never verified AND never signed in are safe to drop; a
    // verified row has emailVerifiedAt set and is excluded by the filter.
    const { count } = await this.prisma.user.deleteMany({
      where: {
        emailVerifiedAt: null,
        createdAt: { lt: cutoff },
        // Never touch the bootstrap admin, even if it somehow stayed unverified.
        role: { not: 'ADMIN' },
      },
    });
    if (count > 0) {
      this.logger.log(`removed ${count} abandoned unverified account(s)`);
    }
  }
}
