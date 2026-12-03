import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  ForbiddenException,
  ServiceUnavailableException,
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

import { TwoFactorService } from './two-factor/two-factor.service.js';
import { SeedClient } from '../seeding/seed-client.service.js';
import { EmailVerificationService } from './email/email-verification.service.js';
import { RedisService } from '../redis/redis.service.js';
import { profileCacheKey, sessionCacheKey } from '../redis/cache-keys.js';
import {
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
const SEEDER_UNAVAILABLE_MESSAGE =
  'Could not create your account right now. Please try again.';
const MAIL_UNAVAILABLE_MESSAGE =
  'Your account was created, but the verification email could not be sent. Use "Resend verification email" once mail delivery is available.';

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
    private readonly seedClient: SeedClient,
    private readonly emailVerification: EmailVerificationService,
    private readonly redis: RedisService,
  ) {}

  async onModuleInit() {
    try {
      await this.bootstrapAdmin();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `Admin bootstrap skipped, database not reachable at startup: ${message}`,
      );
    }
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
      const admin = await this.prisma.user.create({
        data: {
          userTagId: newTag(),
          username,
          email,
          passwordHash,
          role: Role.ADMIN,
          emailVerifiedAt: new Date(),
        },
      });
      const seeded = await this.seedUser(admin);
      if (!seeded) {
        this.logger.error(
          `Admin account created but the user-seeder refused it (${admin.userTagId})`,
        );
      }
    } catch (err) {
      if (isUniqueViolation(err)) {
        this.logger.log(`Admin account for ${email} already exists (race)`);
        return;
      }
      throw err;
    }
    this.logger.log(`Admin account created for ${email}`);
  }

  private async seedUser(user: {
    userTagId: string;
    username: string;
    email: string;
    avatarUrl: string | null;
  }): Promise<boolean> {
    const result = await this.seedClient.send({
      userTagId: user.userTagId,
      username: user.username,
      email: user.email,
      avatarUrl: user.avatarUrl,
    });
    if (!result.ok) {
      this.logger.warn(
        `user-seeder rejected ${user.userTagId}: ${result.error}`,
      );
    }
    return result.ok;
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

  private async createSession(userId: number, meta: SessionMeta = {}) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + sessionTtlMs());
    await this.prisma.session.create({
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
    if (typeof token !== 'string' || token.length === 0) return null;
    const cacheKey = sessionCacheKey(token);

    const cached = await this.redis.getJson<{
      sub: number;
      email: string;
      role: string;
      sessionId: number;
      userTag: string;
      expiresAt: number;
    }>(cacheKey);
    if (cached?.userTag && cached.expiresAt) {
      if (cached.expiresAt > Date.now()) return cached;
      await this.redis.del(cacheKey);
    }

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
    if (typeof token !== 'string' || token.length === 0) return;
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
    await this.redis.del(sessionCacheKey(token));
  }

  async rotateSession(token?: string, meta: SessionMeta = {}) {
    if (typeof token !== 'string' || token.length === 0) {
      throw new UnauthorizedException();
    }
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

  async signup(dto: SignUpDto) {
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

      if (!(await this.seedUser(created))) {
        await this.prisma.user.delete({ where: { userId: created.userId } });
        throw new ServiceUnavailableException(SEEDER_UNAVAILABLE_MESSAGE);
      }

      const sent = await this.emailVerification.sendVerification(
        created.userId,
        created.email,
        created.username,
      );
      if (!sent) {
        throw new ServiceUnavailableException(MAIL_UNAVAILABLE_MESSAGE);
      }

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
    if (!isPasswordValid)
      throw new UnauthorizedException('Invalid email or password');

    if (!user.emailVerifiedAt) {
      throw new ForbiddenException({
        statusCode: 403,
        code: 'EMAIL_NOT_VERIFIED',
        message: EMAIL_NOT_VERIFIED_MESSAGE,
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

    if (typeof challengeToken !== 'string' || challengeToken.length === 0) {
      throw expired();
    }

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
      const updated = await this.prisma.user.update({
        where: { userId: existing.userId },
        data: {
          avatarUrl: profile.avatarUrl ?? existing.avatarUrl,
          ...(profile.emailVerified && !existing.emailVerifiedAt
            ? { emailVerifiedAt: new Date() }
            : {}),
        },
        include: { twoFactor: true },
      });
      user = updated;

      const changed = ['username', 'email', 'role', 'avatarUrl'].some(
        (field) =>
          previous[field as keyof typeof previous] !==
          updated[field as keyof typeof updated],
      );
      if (changed) await this.seedUser(updated);

      if (
        updated.avatarUrl !== previous.avatarUrl ||
        (Boolean(updated.emailVerifiedAt) && !previous.emailVerifiedAt)
      ) {
        await this.redis.del(profileCacheKey(updated.userId));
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
        const created = await this.prisma.user.create({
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

        if (!(await this.seedUser(created))) {
          await this.prisma.user.delete({ where: { userId: created.userId } });
          throw new ServiceUnavailableException(SEEDER_UNAVAILABLE_MESSAGE);
        }
        return created;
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
