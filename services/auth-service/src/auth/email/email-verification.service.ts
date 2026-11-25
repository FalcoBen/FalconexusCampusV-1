import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { MailService } from '../../mail/mail.service.js';
import {
  emailChangeEmail,
  signupAttemptEmail,
  supersededSignupEmail,
  verificationEmail,
} from '../../mail/email-templates.js';
import { AuthTokenService } from './auth-token.service.js';
import { checkMailDomain, domainOf } from './mx-check.util.js';
import { SeedEventsService } from '../../seeding/seed-events.service.js';
import { isUniqueViolation } from '../../common/prisma-errors.js';
import { RedisService } from '../../redis/redis.service.js';
import { mxCacheKey, profileCacheKey } from '../../redis/cache-keys.js';
import { AccountBlacklistService } from '../account-blacklist.service.js';

// Minimum gap between two verification emails to the same account. Prevents a
// user (or a script) from hammering the mail server through the resend button.
const RESEND_COOLDOWN_MS = 60 * 1000;

// DNS answers are stable for hours, so cache the MX verdict for one hour. We
// cache 'unknown' too (same TTL) so a transient resolver blip is not re-queried
// on every signup, but it expires so a real fix takes effect within the hour.
const MX_CACHE_TTL_S = 60 * 60;

// SMTP hosts that mean "mail never leaves this machine" — the Mailpit catcher
// docker-compose starts. With a local catcher the message is not delivered to
// the address the user typed, so an MX verdict would reject addresses that are
// perfectly usable for the demo (e.g. someone@nexuscampus.local) because of a
// delivery path that is not used. See the mail block in .env.example.
const LOCAL_CATCHER_HOSTS = new Set([
  'mailpit',
  'localhost',
  '127.0.0.1',
  '::1',
]);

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

  // Build the browser URL that carries the token. The token goes in the URL
  // FRAGMENT (#), which browsers never send to the server, so it stays out of
  // nginx access logs and Referer headers. The frontend page reads it from
  // `location.hash` and POSTs it to /api/auth/email/verify.
  private link(path: string, rawToken: string): string {
    const base = process.env.FRONTEND_URL;
    return `${base}${path}#token=${encodeURIComponent(rawToken)}`;
  }

  //  Send the "verify your email" message for an account. Called from signup.
  //  Never throws: signup must succeed even if SMTP is down (the user can resend).

  async sendVerification(userId: number, email: string, username: string) {
    const { raw } = await this.tokens.issue(userId, 'EMAIL_VERIFICATION');
    const content = verificationEmail(
      this.link('/verify-email', raw),
      username,
    );
    await this.mail.send({ to: email, ...content });
  }

  /** Notify an address owner that an unverified account was replaced. Never throws. */
  async notifySuperseded(email: string, username: string) {
    await this.mail.send({
      to: email,
      ...supersededSignupEmail(username, email),
    });
  }

  // Tell an address owner that someone tried to sign up with their (already
  // registered) address. Used to keep signup enumeration-safe without leaving
  // the owner unaware. Best-effort; never throws.

  async notifySignupAttempt(email: string, username: string) {
    await this.mail.send({ to: email, ...signupAttemptEmail(username, email) });
  }

  //  Confirm an address from the emailed link. On success the account becomes
  //  active (emailVerifiedAt set) and the seed fan-out is enqueued, so identity
  //  is only projected into the other schemas once the address is proven.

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

      // Seed only after verification (decision D2): unverified signups never
      // reach chat/study/schedule/settings, so no dummy@dummy.dummy ghost rows.
      await tx.seedOutbox.create({
        data: {
          userId: user.userId,
          userTagId: user.userTagId,
          event: 'created',
        },
      });
    });

    // emailVerified flips in the profile payload; drop this user's cached copy.
    await this.redis.del(profileCacheKey(token.userId));

    return { ok: true };
  }

  //  Resend the verification email. Always answers the same way so it cannot be
  //  used to discover which addresses are registered (enumeration). The cooldown
  //  is enforced silently.

  async resend(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    // Unknown address, already verified, or OAuth-only (no password): do nothing
    // visible. OAuth accounts are verified by the provider and need no link.
    if (!user || user.emailVerifiedAt || !user.passwordHash) return;

    const latest = await this.tokens.latest(user.userId, 'EMAIL_VERIFICATION');
    if (
      latest &&
      Date.now() - latest.createdAt.getTime() < RESEND_COOLDOWN_MS
    ) {
      return; // within cooldown: pretend we sent it
    }

    await this.sendVerification(user.userId, user.email, user.username);
  }

  // the new address mail stored in pendingEnail and only swapped into email after the link is confirmed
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
    // An email on the deleted-account blacklist can never be claimed again, so
    // an existing account cannot move onto it either.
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
    // Capture the narrowed value: inside the transaction closure TS would widen
    // it back to `string | null`.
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
        // Propagate the new address to the other schemas. The projections keep
        // their own copy of `email`, so without this the user would be verified
        // with the new address in auth while chat/study/schedule/settings still
        // hold the old one. Same `updated` event the OAuth/profile path uses.
        await this.seedEvents.enqueue(
          tx,
          user.userId,
          user.userTagId,
          'updated',
        );
      });
    } catch (error) {
      // Another account claimed the address between request and confirm.
      if (isUniqueViolation(error, 'email')) {
        return { ok: false as const, reason: 'email_taken' };
      }
      throw error;
    }

    await this.redis.del(profileCacheKey(user.userId));

    return { ok: true as const, email: newEmail };
  }

  private usesLocalMailCatcher(): boolean {
    const host = (process.env.SMTP_HOST ?? '')
      .trim()
      .toLowerCase();
    return LOCAL_CATCHER_HOSTS.has(host);
  }

  async isDeliverableDomain(email: string): Promise<boolean> {
    const domain = domainOf(email);
    if (!domain) return false;

    // Mail is captured locally, so every address is reachable through the
    // catcher. Skip DNS: the check only exists to catch typos that could never
    // receive the verification link.
    if (this.usesLocalMailCatcher()) return true;

    const key = mxCacheKey(domain);
    const cached = await this.redis.get(key);
    if (cached) return cached !== 'no_mail_domain';

    const result = await checkMailDomain(domain);
    await this.redis.set(key, result, MX_CACHE_TTL_S);
    return result !== 'no_mail_domain';
  }
}
