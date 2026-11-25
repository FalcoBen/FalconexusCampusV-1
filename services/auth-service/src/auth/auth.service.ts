import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { nanoid } from 'nanoid';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordHasher } from '@nestjs/authentication';
import { SignUpDto } from './dto/signup.dto.js';
import { SignInDto } from './dto/signin.dto.js';
import type { OAuthProfile } from './interfaces/oauth-profile.interface.js';
// Generated Prisma 7 client (see prisma.service.ts for why not '@prisma/client').
// `.js` extension required: this package is ESM ("type": "module", nodenext).
import { Role } from '../generated/prisma/client.js';
import type { Prisma } from '../generated/prisma/client.js';

import { TwoFactorService } from './two-factor/two-factor.service.js';
import { SeedEventsService } from '../seeding/seed-events.service.js';
import { SeedClient } from '../seeding/seed-client.service.js';
import { EmailVerificationService } from './email/email-verification.service.js';
import { RedisService } from '../redis/redis.service.js';
import { AccountBlacklistService } from './account-blacklist.service.js';
import { profileCacheKey, sessionCacheKey } from '../redis/cache-keys.js';
import {
  isDependencyUnavailable,
  isUniqueViolation,
  uniqueViolationFields,
} from '../common/prisma-errors.js';

const newTag = () => nanoid();

// Session lifetime: 2 hours. The browser cookie maxAge follows the same value.
const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const sessionTtlMs = (): number => SESSION_TTL_MS;
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const EXPIRED_CHALLENGE_SWEEP_MS = 60 * 60 * 1000;
const OAUTH_USERNAME_ATTEMPTS = 4;

// Cache lifetimes. Sessions are short-lived (5 min) so a revoked session stops
// working quickly even if an invalidation is missed; profiles are shorter still
// because the frontend polls /verify and any user-row write clears them.
const SESSION_CACHE_TTL_S = 300;
const PROFILE_CACHE_TTL_S = 30;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

// same response send to the caller the account cannot be created without revealing which field matched.
const ACCOUNT_EXISTS_MESSAGE = 'An account with these details already exists.';
const OAUTH_EMAIL_CONFLICT_MESSAGE =
  'This email is already used by another sign-in method. Use that method instead.';
const OAUTH_CREATE_FAILED_MESSAGE =
  'Could not complete sign-in. Please try again.';
const EMAIL_NOT_VERIFIED_MESSAGE =
  'Please verify your email address before signing in. Check your inbox for the link.';
const EMAIL_DOMAIN_MESSAGE =
  'This email domain cannot receive mail. Please use a different address.';
const SIGNUP_PENDING_MESSAGE =
  'Account created. Check your inbox to verify your email before signing in.';
// The account is valid but the seeder has not created its workspace rows yet.
// Distinct from every error: the user did nothing wrong and the sign-in will
// succeed by itself, so the frontend shows a waiting screen instead of a
// failure, and asks again after `IDENTITY_PENDING_RETRY_S`.
const IDENTITY_PENDING_MESSAGE =
  'Your workspace is being prepared. This page will continue on its own.';
const IDENTITY_PENDING_RETRY_S = 60;
// The seeder cannot accept the write that makes an account usable everywhere
// else. That is a dependency failure, not an identity failure, so it is answered
// with 424 and the same envelope shape the edge uses: the SPA already knows how
// to recognise "not now, wait" and nothing is silently retried as a success.
const SEEDER_UNAVAILABLE_MESSAGE =
  'The service that prepares accounts is temporarily unavailable. Nothing was changed. Please try again in a moment.';
const SEEDER_RETRY_S = 5;
// Shown when the address (or username) belongs to an account that was deleted.
// Deletion is permanent by policy, so this is an explicit refusal, not the
// enumeration-safe generic message.
const ACCOUNT_BLOCKED_MESSAGE =
  'This account was deleted and cannot be created again. Contact an administrator if you believe this is a mistake.';

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const normalizeUsername = (
  username: string | undefined,
  provider: string,
  providerId: string,
) => (username ?? '').trim() || `${provider}_${providerId}`;

export type SessionMeta = { ip?: string; userAgent?: string };

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);
  private lastExpiredChallengeSweep = 0;

  constructor(
    private prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly twoFactor: TwoFactorService,
    private readonly seedEvents: SeedEventsService,
    private readonly seedClient: SeedClient,
    private readonly emailVerification: EmailVerificationService,
    private readonly redis: RedisService,
    private readonly blacklist: AccountBlacklistService,
  ) {}

  async onModuleInit() {
    try {
      await this.bootstrapAdmin();
    } catch (error) {
      if (!isDependencyUnavailable(error)) throw error;
      this.logger.warn(`Admin bootstrap deferred, database unavailable: ${error as Error}.message`)
      this.scheduleAdminRetry();
    }
  }

  private scheduleAdminRetry(attempt = 1) {
    const delayMs = Math.min(5_000 * 2 ** (attempt - 1), 60_000);
    const timer = setTimeout(() => {
      void this.bootstrapAdmin()
        .then(() => this.logger.log('Admin bootstrap completed after retry'))
        .catch((error: unknown) => {
          if (!isDependencyUnavailable(error)) {
            this.logger.error(
              `Admin bootstrap failed: ${(error as Error).message}`,
            );
            return;
          }
          this.scheduleAdminRetry(attempt + 1);
        });
    }, delayMs);
    timer.unref?.();
  }

  private async bootstrapAdmin() {
    const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
    const username = process.env.ADMIN_USERNAME?.trim();
    const password = process.env.ADMIN_PASSWORD;

    if (!email || !username || !password) {
      this.logger.warn('ADMIN_* variables not set: skipping admin bootstrap');
      return;
    }
    if (process.env.NODE_ENV === 'production' && password.length < 12) {
      throw new Error(
        'ADMIN_PASSWORD must be at least 12 characters in production',
      );
    }

    const existing = await this.prisma.user.findFirst({
      where: { OR: [{ email }, { username }] },
    });
    if (existing) {
      if (existing.role !== Role.ADMIN) {
        const message =
          'ADMIN_EMAIL or ADMIN_USERNAME belongs to a non-admin account; set different ADMIN_* values instead of promoting it';
        // In production an expected admin that cannot be provisioned is a
        // deployment error: fail fast instead of running without it.
        if (process.env.NODE_ENV === 'production') throw new Error(message);
        this.logger.error(message);
      }
      return;
    }

    const passwordHash = await this.passwordHasher.hash(password);
    try {
      await this.prisma.$transaction(async (tx) => {
        const admin = await tx.user.create({
          data: {
            userTagId: newTag(),
            username,
            email,
            passwordHash,
            role: Role.ADMIN,
            // The bootstrap admin never receives a verification email, marking it verified upfront so the signin would not lock it out
            emailVerifiedAt: new Date(),
          },
        });
        await this.seedEvents.enqueue(
          tx,
          admin.userId,
          admin.userTagId,
          'created',
        );
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        this.logger.log(`Admin account for ${email} already exists (race)`);
        return;
      }
      throw err;
    }
    this.logger.log(`Admin account created for ${email}`);
  }

  private publicUser(user: {
    userTagId: string;
    username: string;
    email: string;
    role: string;
    avatarUrl: string | null;
    passwordHash?: string | null;
    emailVerifiedAt?: Date | null;
    twoFactor?: { isEnabled: boolean } | null;
  }) {
    return {
      userTagId: user.userTagId,
      username: user.username,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatarUrl,
      // The GDPR/2FA dialogs use this to decide whether to ask for a password.
      // Without it the UI assumes every account has one and an OAuth-only
      // account can never submit the deletion/setup form.
      hasPassword: Boolean(user.passwordHash),
      // Exposed so the frontend can render a real "verified" state instead of
      // assuming it (the settings page used to hardcode a fake badge).
      emailVerified: Boolean(user.emailVerifiedAt),
      // Source of truth for the settings 2FA toggle; the dashboard-settings
      // copy is not authoritative.
      twoFactorEnabled: Boolean(user.twoFactor?.isEnabled),
    };
  }

  private async createSession(
    userId: number,
    meta: SessionMeta = {},
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    await db.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt,
        ipAddress: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });
    return { token, expiresAt };
  }

  private async createTwoFactorChallenge(userId: number) {
    const token = randomBytes(32).toString('base64url');
    const now = new Date();
    // One active challenge per user: a new sign-in invalidates older ones, so
    // two parallel attempts cannot both stay valid.
    await this.prisma.twoFactorChallenge.deleteMany({ where: { userId } });
    await this.sweepExpiredChallenges(now);
    await this.prisma.twoFactorChallenge.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + TWO_FACTOR_CHALLENGE_TTL_MS),
      },
    });
    return token;
  }

  // Global cleanup of expired challenges is expensive, so it runs at most once
  // an hour per instance instead of on every sign-in. Expired rows are already
  // unusable (completeTwoFactorLogin rejects them); this only reclaims space.

  private async sweepExpiredChallenges(now: Date) {
    if (
      now.getTime() - this.lastExpiredChallengeSweep <
      EXPIRED_CHALLENGE_SWEEP_MS
    ) {
      return;
    }
    this.lastExpiredChallengeSweep = now.getTime();
    try {
      await this.prisma.twoFactorChallenge.deleteMany({
        where: { expiresAt: { lt: now } },
      });
    } catch (err) {
      this.logger.warn(
        `expired 2FA challenge sweep failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  async validateSession(token: string) {
    const cacheKey = sessionCacheKey(token);

    // Fast path: a hit means we skip the session join entirely. Keyed by the
    // token hash so the raw cookie value never lands in Redis.
    const cached = await this.redis.getJson<{
      sub: number;
      email: string;
      role: string;
      sessionId: number;
      userTag: string;
      expiresAt: number;
    }>(cacheKey);
    // Entries written before `userTag`/`expiresAt` were added lack them. Fall
    // back to the DB once, then replace them with the complete identity.
    if (cached?.userTag && cached.expiresAt) return cached;

    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: true },
    });
    if (!session) return null;

    if (session.expiresAt < new Date()) {
      await this.prisma.session
        .delete({ where: { id: session.id } })
        .catch(() => undefined);
      return null;
    }

    const { user } = session;
    const result = {
      sub: user.userId,
      email: user.email,
      role: user.role,
      sessionId: session.id,
      userTag: user.userTagId,
      // Absolute deadline of the DB session. The frontend counts down to this
      // and warns the user before it lapses, so it must travel with the session.
      expiresAt: session.expiresAt.getTime(),
    };

    // Never let the cached copy outlive the DB session: cap the TTL to the time
    // the session has left, so a session expiring in 10s is cached for 10s, not
    // the full 5 minutes.
    const remainingS = Math.ceil(
      (session.expiresAt.getTime() - Date.now()) / 1000,
    );
    const ttl = Math.max(1, Math.min(SESSION_CACHE_TTL_S, remainingS));
    await this.redis.setJson(cacheKey, result, ttl);
    return result;
  }

  async signout(token?: string) {
    if (!token) return;
    // Delete the row first: it is the source of truth, and `redis.del` below is
    // best-effort. The other order evicts the cache and then throws, leaving the
    // session alive but every request on the slow path. This way a database
    // outage fails the whole call, so the cookie and the row both survive and the
    // caller gets an honest 503 it can retry.
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
    await this.redis.del(sessionCacheKey(token));
  }

  // Extend a still-valid session by rotating its token: the old row + cache entry
  // are dropped and a fresh one is minted with a full TTL. Rotation (vs bumping
  // `expiresAt` in place) keeps the token's lifetime bounded and reuses the exact
  // create path, so no new invalidation surface is introduced. Returns null if the
  // presented token is already invalid/expired, so the caller can answer 401.
  async rotateSession(token: string, meta: SessionMeta = {}) {
    const current = await this.validateSession(token);
    if (!current) return null;

    await this.signout(token);

    const session = await this.createSession(current.sub, meta);
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: current,
    };
  }


  private async seederOutage(): Promise<HttpException | null> {
    if (!this.seedClient.configured) return null;

    const state = await this.seedClient.ping();
    if (state === 'up') return null;

    this.logger.warn(`account flow blocked: user-seeder is ${state}`);
    return new HttpException(
      {
        ok: false,
        error: 'SERVICE_UNAVAILABLE',
        service: 'seeder',
        retryAfter: SEEDER_RETRY_S,
        message: SEEDER_UNAVAILABLE_MESSAGE,
      },
      HttpStatus.FAILED_DEPENDENCY,
    );
  }

  async signup(dto: SignUpDto) {
    const outage = await this.seederOutage();
    if (outage) throw outage;

    // Permanent account blacklist: an account that was deleted (GDPR
    // self-service) must never be recreated with the same address or username.
    // Checked first because it is a cheap indexed lookup and no other work is
    // useful once it matches.
    if (await this.blacklist.isBlocked(dto.email, dto.username)) {
      throw new ForbiddenException(ACCOUNT_BLOCKED_MESSAGE);
    }

    // Cheap domain filter. Rejects a domain that clearly cannot receive mail
    // (e.g. notvaliddomain.com) before we write anything. A DNS timeout is not a
    // rejection, so a flaky resolver never blocks a real user.
    if (!(await this.emailVerification.isDeliverableDomain(dto.email))) {
      throw new BadRequestException(EMAIL_DOMAIN_MESSAGE);
    }

    const existingEmail = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    const existingUsername = await this.prisma.user.findUnique({
      where: { username: dto.username },
    });

    // A username owned by a different account is a plain conflict. Usernames are
    // public (they show up in chat), so this does not leak anything secret; the
    // enumeration concern is about email addresses, handled below.
    if (existingUsername && existingUsername.userId !== existingEmail?.userId) {
      throw new ConflictException(ACCOUNT_EXISTS_MESSAGE);
    }

    const passwordHash = await this.passwordHasher.hash(dto.password);

    // // Policy check before any DB write. Best-effort: fails open if the HIBP
    // // range service is unreachable, but always rejects common/derived passwords.
    // await this.passwordPolicy.assertAcceptable(dto.password, {
    //   username: dto.username,
    //   email: dto.email,
    // });

    if (existingEmail) {
      const isReplaceableUnverified =
        !existingEmail.emailVerifiedAt && Boolean(existingEmail.passwordHash);
      if (!isReplaceableUnverified) {
        await this.emailVerification.notifySignupAttempt(
          existingEmail.email,
          existingEmail.username,
        );
        return { message: SIGNUP_PENDING_MESSAGE };
      }

      await this.prisma.user.update({
        where: { userId: existingEmail.userId },
        data: { username: dto.username, passwordHash },
      });
      await this.emailVerification.notifySuperseded(
        existingEmail.email,
        existingEmail.username,
      );
      await this.emailVerification.sendVerification(
        existingEmail.userId,
        existingEmail.email,
        dto.username,
      );
      return { message: SIGNUP_PENDING_MESSAGE };
    }

    try {
      const created = await this.prisma.user.create({
        data: {
          userTagId: newTag(),
          username: dto.username,
          email: dto.email,
          passwordHash,
        },
      });

      await this.emailVerification.sendVerification(
        created.userId,
        created.email,
        created.username,
      );

      return { message: SIGNUP_PENDING_MESSAGE };
    } catch (error) {
      // The pre-check is not atomic; two concurrent signups can both pass it.
      // The loser of the unique index must answer like the pre-check would: a
      // generic 201 with an owner notice when the clash is on the email, or the
      // plain username conflict otherwise.
      if (isUniqueViolation(error)) {
        const clash = await this.prisma.user.findUnique({
          where: { email: dto.email },
          select: { email: true, username: true },
        });
        if (clash) {
          await this.emailVerification.notifySignupAttempt(
            clash.email,
            clash.username,
          );
          return { message: SIGNUP_PENDING_MESSAGE };
        }
        throw new ConflictException(ACCOUNT_EXISTS_MESSAGE);
      }
      throw error;
    }
  }

  async signin(dto: SignInDto, meta: SessionMeta = {}) {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email },
      include: { twoFactor: true },
    });

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const isPasswordValid = await this.passwordHasher.verify(
      dto.password,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // Verification gate (decision D1): a correct password is not enough while
    // the address is unproven. 403 with a machine-readable code so the frontend
    // can show the "check your inbox / resend" screen instead of a generic error.
    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: EMAIL_NOT_VERIFIED_MESSAGE,
      });
    }

    // Projection gate. Password sign-in is the only place that knows both
    // identities: auth owns the row, and the seeder's acknowledgement is what
    // makes the userTagId resolvable in chat, study, schedule and settings
    // (they query their own projection tables, so an unknown tag is honestly a
    // 404). A correct password is therefore not enough while the outbox row is
    // still pending: the user would land in a workspace that knows nobody.
    //
    // The answer reuses the edge outage envelope so the SPA needs one shape for
    // "not yet, wait": { ok: false, error, retryAfter }.
    if (!(await this.seedEvents.isProjected(user.userId))) {
      const outage = await this.seederOutage();
      if (outage) throw outage;

      throw new ForbiddenException({
        ok: false,
        error: 'IDENTITY_PENDING',
        retryAfter: IDENTITY_PENDING_RETRY_S,
        message: IDENTITY_PENDING_MESSAGE,
      });
    }

    if (user.twoFactor?.isEnabled) {
      return {
        isTwoFactorRequired: true as const,
        message: '2FA verification required',
        challenge_token: await this.createTwoFactorChallenge(user.userId),
      };
    }

    const session = await this.createSession(user.userId, meta);

    return {
      message: 'User logged in successfully',
      session_token: session.token,
      session_expires_at: session.expiresAt,
      user: this.publicUser(user),
    };
  }

  async completeTwoFactorLogin(
    challengeToken: string,
    code: string,
    meta: SessionMeta = {},
  ) {
    const expired = () =>
      new UnauthorizedException('Your sign-in expired. Please sign in again.');

    const tokenHash = hashToken(challengeToken);

    const challenge = await this.prisma.twoFactorChallenge.findUnique({
      where: { tokenHash },
    });

    if (!challenge) throw expired();

    if (challenge.expiresAt < new Date()) {
      await this.prisma.twoFactorChallenge.deleteMany({
        where: { id: challenge.id },
      });
      throw expired();
    }

    await this.twoFactor.authenticateWithTwoFactor(challenge.userId, code);

    const { count } = await this.prisma.twoFactorChallenge.deleteMany({
      where: { id: challenge.id },
    });
    if (count !== 1) throw expired();

    const user = await this.prisma.user.findUnique({
      where: { userId: challenge.userId },
      include: { twoFactor: true },
    });
    if (!user) throw expired();

    const session = await this.createSession(user.userId, meta);

    return {
      message: '2FA verification successful. Logged in!',
      session_token: session.token,
      session_expires_at: session.expiresAt,
      user: this.publicUser(user),
    };
  }

  async getDataProfile(userId: number) {
    const cacheKey = profileCacheKey(userId);

    const cached = await this.redis.getJson<{
      user: ReturnType<AuthService['publicUser']>;
    }>(cacheKey);
    if (cached) return cached;

    const user = await this.prisma.user.findUnique({
      where: { userId },
      include: { twoFactor: true },
    });
    if (!user) {
      throw new UnauthorizedException('Invalid user');
    }
    const result = { user: this.publicUser(user) };
    await this.redis.setJson(cacheKey, result, PROFILE_CACHE_TTL_S);
    return result;
  }

  async requestEmailChange(userId: number, newEmail: string) {
    return this.emailVerification.requestEmailChange(userId, newEmail);
  }

  async loginWithOAuth(profile: OAuthProfile, meta: SessionMeta = {}) {
    const email = normalizeEmail(profile.email);
    const username = normalizeUsername(
      profile.username,
      profile.provider,
      profile.providerId,
    );

    const account = await this.prisma.account.findUnique({
      where: {
        provider_providerAccountId: {
          provider: profile.provider,
          providerAccountId: profile.providerId,
        },
      },
      include: { user: { include: { twoFactor: true } } },
    });

    let user = account?.user;

    if (!user) {
      const emailOwner = await this.prisma.user.findUnique({
        where: { email },
        select: { userId: true },
      });
      if (emailOwner) {
        throw new ConflictException(OAUTH_EMAIL_CONFLICT_MESSAGE);
      }

      // A deleted account cannot come back through a provider either; the
      // password signup path enforces the same rule.
      if (await this.blacklist.isBlocked(email)) {
        throw new ForbiddenException(ACCOUNT_BLOCKED_MESSAGE);
      }

      user = await this.createOAuthUser({
        ...profile,
        email,
        username,
      });
    } else {
      const existing = user;
      const previous = {
        userId: existing.userId,
        userTagId: existing.userTagId,
        username: existing.username,
        email: existing.email,
        role: existing.role,
        avatarUrl: existing.avatarUrl,
        emailVerifiedAt: existing.emailVerifiedAt,
      };
      user = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { userId: existing.userId },
          data: {
            avatarUrl: profile.avatarUrl ?? existing.avatarUrl,
            // Provider-verified login can promote an unverified local account
            // (e.g. someone who signed up by email and later used OAuth).
            ...(profile.emailVerified && !existing.emailVerifiedAt
              ? { emailVerifiedAt: new Date() }
              : {}),
          },
          include: { twoFactor: true },
        });
        // Only fan out when a projection field actually moved; a plain repeat
        // login that changes nothing emits nothing (decision D4).
        await this.seedEvents.enqueueIfChanged(tx, previous, {
          userId: updated.userId,
          userTagId: updated.userTagId,
          username: updated.username,
          email: updated.email,
          role: updated.role,
          avatarUrl: updated.avatarUrl,
        });
        return updated;
      });

      // The cached profile payload carries `avatarUrl` and `emailVerified`, so a
      // provider-side avatar change (or an unverified account promoted by a
      // verified provider email) must drop the stale copy, or `/verify` would
      // serve the old values for up to PROFILE_CACHE_TTL_S.
      if (
        user.avatarUrl !== previous.avatarUrl ||
        (Boolean(user.emailVerifiedAt) && !previous.emailVerifiedAt)
      ) {
        await this.redis.del(profileCacheKey(user.userId));
      }
    }

    if (user.twoFactor?.isEnabled) {
      return {
        isTwoFactorRequired: true as const,
        message: '2FA verification required',
        challenge_token: await this.createTwoFactorChallenge(user.userId),
      };
    }

    const session = await this.createSession(user.userId, meta);

    return {
      isTwoFactorRequired: false as const,
      message: 'User logged in successfully',
      session_token: session.token,
      session_expires_at: session.expiresAt,
    };
  }

  private async createOAuthUser(profile: OAuthProfile) {
    for (let attempt = 0; attempt < OAUTH_USERNAME_ATTEMPTS; attempt++) {
      const username =
        attempt === 0
          ? profile.username
          : `${profile.username}_${randomBytes(3).toString('hex')}`;

      try {
        return await this.prisma.$transaction(async (tx) => {
          const created = await tx.user.create({
            data: {
              userTagId: newTag(),
              username,
              email: profile.email,
              avatarUrl: profile.avatarUrl,
              // OAuth signup: the provider already proved control of the address
              // (see each strategy), so the account is verified from the start.
              emailVerifiedAt: new Date(),
              accounts: {
                create: {
                  provider: profile.provider,
                  providerAccountId: profile.providerId,
                },
              },
            },
            include: { twoFactor: true },
          });
          // First OAuth login creates the user: same fan-out as signup (E8).
          await this.seedEvents.enqueue(
            tx,
            created.userId,
            created.userTagId,
            'created',
          );
          return created;
        });
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;

        const fields = uniqueViolationFields(error).map((field) =>
          field.toLowerCase(),
        );
        if (fields.some((field) => field.includes('username'))) continue;

        const raced = await this.prisma.account.findUnique({
          where: {
            provider_providerAccountId: {
              provider: profile.provider,
              providerAccountId: profile.providerId,
            },
          },
          include: { user: { include: { twoFactor: true } } },
        });
        if (raced) return raced.user;

        if (fields.some((field) => field.includes('email'))) {
          throw new ConflictException(OAUTH_EMAIL_CONFLICT_MESSAGE);
        }
      }
    }

    this.logger.error(
      `OAuth signup for ${profile.provider} could not allocate a unique username`,
    );
    throw new ConflictException(OAUTH_CREATE_FAILED_MESSAGE);
  }
}
