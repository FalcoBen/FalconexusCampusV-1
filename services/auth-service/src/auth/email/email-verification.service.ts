import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailService } from '../../mail/mail.service.js';
import {
  emailChangeEmail,
  verificationEmail,
} from '../../mail/email-templates.js';
import { AuthTokenService } from './auth-token.service.js';
import { SeedEventsService } from '../../seeding/seed-events.service.js';
import { isUniqueViolation } from '../../common/prisma-errors.js';
import { RedisService } from '../../redis/redis.service.js';
import { profileCacheKey } from '../../redis/cache-keys.js';
import { AccountBlacklistService } from '../account-blacklist.service.js';

const RESEND_COOLDOWN_MS = 60 * 1000;

@Injectable()
export class EmailVerificationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly tokens: AuthTokenService,
    private readonly seedEvents: SeedEventsService,
    private readonly redis: RedisService,
    private readonly blacklist: AccountBlacklistService,
  ) {}
  
  private link(path : string, rawToken: string) : string {
    const base = process.env.FRONTEND_URL;
    return `${base}${path}#token=${encodeURIComponent(rawToken)}`
  }

  async sendVerification(userId: number, email: string, username: string) {
    const { raw } = await this.tokens.issue(userId, 'EMAIL_VERIFICATION');
    const content = verificationEmail(this.link('/verify-email', raw), username);
    await this.mail.send({
      to: email, 
      subject: content.subject,
      html: content.html,
      text: content.text,
    })
  }
  async verify(
    rawToken: string,
  ): Promise<{ ok: true } | { ok: false; reason: string }> {
    const token = await this.tokens.consume(rawToken, 'EMAIL_VERIFICATION');
    if (!token) return { ok: false, reason: 'invalid_or_expired' };

    await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.findUnique({
        where: { userId: token.userId },
      });
      if (!user) return;

      await tx.user.update({
        where: { userId: user.userId },
        data: { emailVerifiedAt: new Date() },
      });

      await tx.seedOutbox.create({
        data: {
          userId: user.userId,
          userTagId: user.userTagId,
          event: 'created',
        },
      });
    });

    await this.redis.del(profileCacheKey(token.userId));

    return { ok: true };
  }

  async resend(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || user.emailVerifiedAt || !user.passwordHash) return;

    const latest = await this.tokens.latest(user.userId, 'EMAIL_VERIFICATION');
    if (
      latest &&
      Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_MS
    ) {
    }

    await this.sendVerification(user.userId, user.email, user.username);
  }

  async requestEmailChange(userId: number, newEmail: string) {
    const user = await this.prisma.user.findUnique({ where: { userId } });
    if (!user) return { ok: false as const, reason: 'not_found' };

    if (newEmail === user.email) {
      return { ok: false as const, reason: 'same_email' };
    }
    const taken = await this.prisma.user.findUnique({
      where: { email: newEmail },
      select: { userId: true },
    });
    if (taken) return { ok: false as const, reason: 'email_taken' };
    if (await this.blacklist.isBlocked(newEmail)) {
      return { ok: false as const, reason: 'blacklisted' };
    }

    await this.prisma.user.update({
      where: { userId },
      data: { pendingEmail: newEmail },
    });

    const { raw } = await this.tokens.issue(userId, 'EMAIL_CHANGE');
    const content = emailChangeEmail(
      this.link('/verify-email-change', raw),
      user.username,
      newEmail,
    );
    await this.mail.send({ to: newEmail, ...content });
    return { ok: true as const };
  }

  /** Confirm a pending email change and swap the verified address. */
  async confirmEmailChange(rawToken: string) {
    const token = await this.tokens.consume(rawToken, 'EMAIL_CHANGE');
    if (!token) return { ok: false as const, reason: 'invalid_or_expired' };

    const user = await this.prisma.user.findUnique({
      where: { userId: token.userId },
    });
    if (!user?.pendingEmail) {
      return { ok: false as const, reason: 'invalid_or_expired' };
    }
    const newEmail = user.pendingEmail;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { userId: user.userId },
          data: {
            email: newEmail,
            pendingEmail: null,
            emailVerifiedAt: new Date(),
          },
        });
        await this.seedEvents.enqueue(
          tx,
          user.userId,
          user.userTagId,
          'updated',
        );
      });
    } catch (error) {
      if (isUniqueViolation(error, 'email')) {
        return { ok: false as const, reason: 'email_taken' };
      }
      throw error;
    }

    await this.redis.del(profileCacheKey(user.userId));

    return { ok: true as const, email: newEmail };
  }
}
