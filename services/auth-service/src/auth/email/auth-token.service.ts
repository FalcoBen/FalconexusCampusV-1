import { Injectable, Logger } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { hashToken } from '../../common/token.util.js';
import type { AuthTokenPurpose } from '../../generated/prisma/client.js';

// How long an emailed link stays valid. Short windows limit the damage if an
// inbox is compromised; the user can always ask for a fresh link.
export const TOKEN_TTL_MS = 30 * 60 * 1000;

@Injectable()
export class AuthTokenService {
  private readonly logger = new Logger(AuthTokenService.name);

  constructor(private readonly prisma: PrismaService) {}
  async issue(
    userId: number,
    purpose: AuthTokenPurpose,
  ): Promise<{ raw: string; expiresAt: Date }> {
    const raw = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + TOKEN_TTL_MS);

    await this.prisma.authToken.deleteMany({
      where: { userId, purpose },
    });

    await this.prisma.authToken.create({
      data: { userId, purpose, tokenHash: hashToken(raw), expiresAt },
    });

    return { raw, expiresAt };
  }

  async consume(rawToken: string, purpose: AuthTokenPurpose) {
    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const token = await this.prisma.authToken.findUnique({
      where: { tokenHash },
    });
    if (!token || token.purpose !== purpose) return null;
    if (token.expiresAt < now) return null;

    const { count } = await this.prisma.authToken.updateMany({
      where: { id: token.id, consumedAt: null },
      data: { consumedAt: now },
    });
    if (count !== 1) return null; // lost the race, or already used

    return token;
  }

  /** Most recent token of a purpose, used to enforce a resend cooldown. */
  async latest(userId: number, purpose: AuthTokenPurpose) {
    return this.prisma.authToken.findFirst({
      where: { userId, purpose },
      orderBy: { createdAt: 'desc' },
    });
  }

  // drop expired tokens
  async sweepExpired(now = new Date()): Promise<void> {
    try {
      await this.prisma.authToken.deleteMany({
        where: { expiresAt: { lt: now } },
      });
    } catch (err) {
      this.logger.warn(
        `expired auth token sweep failed: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }
}
