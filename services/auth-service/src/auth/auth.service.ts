import {
  Injectable,
  ConflictException,
  UnauthorizedException,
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
import { ConfigService } from '@nestjs/config';
import { TwoFactorService } from './two-factor/two-factor.service.js';
import { SeedEventsService } from '../seeding/seed-events.service.js';
import {
  isUniqueViolation,
  uniqueViolationFields,
} from '../common/prisma-errors.js';

const newTag = () => nanoid();

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const EXPIRED_CHALLENGE_SWEEP_MS = 60 * 60 * 1000;
const OAUTH_USERNAME_ATTEMPTS = 4;

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

// same response send to the caller the account cannot be created without revealing which field matched.
const ACCOUNT_EXISTS_MESSAGE = 'An account with these details already exists.';
const OAUTH_EMAIL_CONFLICT_MESSAGE =
  'This email is already used by another sign-in method. Use that method instead.';
const OAUTH_CREATE_FAILED_MESSAGE =
  'Could not complete sign-in. Please try again.';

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
    private readonly config: ConfigService,
    private readonly twoFactor: TwoFactorService,
    private readonly seedEvents: SeedEventsService,
  ) { }

  async onModuleInit() {
    const email = this.config.get<string>('ADMIN_EMAIL')?.trim().toLowerCase();
    const username = this.config.get<string>('ADMIN_USERNAME')?.trim();
    const password = this.config.get<string>('ADMIN_PASSWORD');

    if (!email || !username || !password) {
      this.logger.warn('ADMIN_* variables not set: skipping admin bootstrap');
      return;
    }
    if (process.env.NODE_ENV === 'production' && password.length < 12) {
      throw new Error('ADMIN_PASSWORD must be at least 12 characters in production');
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
          },
        });
        await this.seedEvents.enqueue(tx, admin.userId, admin.userTagId, 'created');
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
  }) {
    return {
      userTagId: user.userTagId,
      username: user.username,
      email: user.email,
      role: user.role,
      avatarUrl: user.avatarUrl,
    };
  }

  private async createSession(
    userId: number,
    meta: SessionMeta = {},
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const token = randomBytes(32).toString('base64url');
    await db.session.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + SESSION_TTL_MS),
        ipAddress: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      },
    });
    return token;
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
    if (now.getTime() - this.lastExpiredChallengeSweep < EXPIRED_CHALLENGE_SWEEP_MS) {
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
    return {
      sub: user.userId,
      email: user.email,
      role: user.role,
      sessionId: session.id,
    };
  }

  async signout(token?: string) {
    if (!token) return;
    await this.prisma.session.deleteMany({
      where: { tokenHash: hashToken(token) },
    });
  }

  async signup(dto: SignUpDto, meta: SessionMeta = {}) {
    // Both unique columns are checked, not just email: otherwise a duplicate
    // username only fails later, inside the insert, as an opaque 500.
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { username: dto.username }] },
      select: { userId: true },
    });
    if (existingUser) throw new ConflictException(ACCOUNT_EXISTS_MESSAGE);

    const passwordHash = await this.passwordHasher.hash(dto.password);

    try {
      // User row + outbox row + session in one transaction: no account without
      // a seed job, no account created when the session cannot be persisted.
      const { user, sessionToken } = await this.prisma.$transaction(
        async (tx) => {
          const created = await tx.user.create({
            data: {
              userTagId: newTag(),
              username: dto.username,
              email: dto.email,
              passwordHash,
            },
          });
          await this.seedEvents.enqueue(
            tx,
            created.userId,
            created.userTagId,
            'created',
          );
          const token = await this.createSession(created.userId, meta, tx);
          return { user: created, sessionToken: token };
        },
      );

      return {
        message: 'User registered successfully',
        session_token: sessionToken,
        user: this.publicUser(user),
      };
    } catch (error) {
      // The pre-check is not atomic; two concurrent signups can both pass it.
      // The loser of the unique index now gets the same 409 as the pre-check.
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

    if (user.twoFactor?.isEnabled) {
      return {
        isTwoFactorRequired: true as const,
        message: '2FA verification required',
        challenge_token: await this.createTwoFactorChallenge(user.userId),
      };
    }

    return {
      message: 'User logged in successfully',
      session_token: await this.createSession(user.userId, meta),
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
      await this.prisma.twoFactorChallenge.deleteMany({ where: { id: challenge.id } });
      throw expired();
    }

    await this.twoFactor.authenticateWithTwoFactor(challenge.userId, code);

    const { count } = await this.prisma.twoFactorChallenge.deleteMany({
      where: { id: challenge.id },
    });
    if (count !== 1) throw expired();

    const user = await this.prisma.user.findUnique({
      where: { userId: challenge.userId },
    });
    if (!user) throw expired();

    return {
      message: '2FA verification successful. Logged in!',
      session_token: await this.createSession(user.userId, meta),
      user: this.publicUser(user),
    };
  }

  async getDataProfile(userId: number) {
    const user = await this.prisma.user.findUnique({ where: { userId } });
    if (!user) {
      throw new UnauthorizedException('Invalid user');
    }
    return { user: this.publicUser(user) };
  }

  async loginWithOAuth(profile: OAuthProfile, meta: SessionMeta = {}) {
    // Normalize once, here, so a provider that forgets to lowercase the email
    // (intra42) cannot create a second account or a unique collision.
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
      };
      user = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.user.update({
          where: { userId: existing.userId },
          data: { avatarUrl: profile.avatarUrl ?? existing.avatarUrl },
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
    }


    if (user.twoFactor?.isEnabled) {
      return {
        isTwoFactorRequired: true as const,
        message: '2FA verification required',
        challenge_token: await this.createTwoFactorChallenge(user.userId),
      };
    }

    return {
      isTwoFactorRequired: false as const,
      message: 'User logged in successfully',
      session_token: await this.createSession(user.userId, meta),
    };
  }

  /**
   * Race-safe first OAuth login. Instead of looping `findUnique(username)` and
   * hoping nothing changes before the insert, we insert and react to P2002:
   *  - username taken        -> retry with a random suffix
   *  - account already there -> a request finished the same login; reuse it
   *  - email taken           -> another sign-in method owns it; 409
   */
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

        // The same provider identity may have been created concurrently.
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
        // A userTagId collision or unknown constraint: retry with a new tag.
      }
    }

    this.logger.error(
      `OAuth signup for ${profile.provider} could not allocate a unique username`,
    );
    throw new ConflictException(OAUTH_CREATE_FAILED_MESSAGE);
  }
}