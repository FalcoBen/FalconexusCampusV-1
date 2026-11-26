import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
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

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const sessionTtlMs = (): number => SESSION_TTL_MS;
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const EXPIRED_CHALLENGE_SWEEP_MS = 60 * 60 * 1000;
const OAUTH_USERNAME_ATTEMPTS = 4;

const SESSION_CACHE_TTL_S = 300;
const PROFILE_CACHE_TTL_S = 30;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const ACCOUNT_EXISTS_MESSAGE = 'An account with these details already exists.';
const OAUTH_EMAIL_CONFLICT_MESSAGE =
  'This email is already used by another sign-in method. Use that method instead.';
const OAUTH_CREATE_FAILED_MESSAGE =
  'Could not complete sign-in. Please try again.';
const EMAIL_NOT_VERIFIED_MESSAGE =
  'Please verify your email address before signing in. Check your inbox for the link.';
const SIGNUP_PENDING_MESSAGE =
  'Account created. Check your inbox to verify your email before signing in.';
const IDENTITY_PENDING_MESSAGE =
  'Your workspace is being prepared. This page will continue on its own.';
const IDENTITY_PENDING_RETRY_S = 60;
const SEEDER_UNAVAILABLE_MESSAGE =
  'The service that prepares accounts is temporarily unavailable. Nothing was changed. Please try again in a moment.';
const SEEDER_RETRY_S = 5;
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
      this.logger.warn(
        `Admin bootstrap deferred, database unavailable: ${error as Error}.message`,
      );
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
      hasPassword: Boolean(user.passwordHash),
      emailVerified: Boolean(user.emailVerifiedAt),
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

    const cached = await this.redis.getJson<{
      sub: number;
      email: string;
      role: string;
      sessionId: number;
      userTag: string;
      expiresAt: number;
    }>(cacheKey);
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
      expiresAt: session.expiresAt.getTime(),
    };

    const remainingS = Math.ceil(
      (session.expiresAt.getTime() - Date.now()) / 1000,
    );
    const ttl = Math.max(1, Math.min(SESSION_CACHE_TTL_S, remainingS));
    await this.redis.setJson(cacheKey, result, ttl);
    return result;
  }

  async signout(token?: string) {
    if (!token) return;
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
    await this.redis.del(sessionCacheKey(token));
  }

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
  // const outage = await this.seederOutage();
  // if (outage) throw outage;

  async signup(dto: SignUpDto) {

    if (await this.blacklist.isBlocked(dto.email, dto.username)) {
      throw new ForbiddenException(ACCOUNT_BLOCKED_MESSAGE);
    }

    const existingEmail = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });

    const existingUsername = await this.prisma.user.findUnique({
      where: { username: dto.username },
    });

    if (existingEmail || existingUsername) {
      throw new ConflictException(ACCOUNT_EXISTS_MESSAGE);
    }

    const passwordHash = await this.passwordHasher.hash(dto.password);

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
      if (isUniqueViolation(error)) {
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

    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: EMAIL_NOT_VERIFIED_MESSAGE,
      });
    }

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
            ...(profile.emailVerified && !existing.emailVerifiedAt
              ? { emailVerifiedAt: new Date() }
              : {}),
          },
          include: { twoFactor: true },
        });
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
