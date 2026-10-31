import {
  Injectable,
  ConflictException,
  UnauthorizedException,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { customAlphabet } from 'nanoid';
import { PrismaService } from '../prisma/prisma.service.js';
import { PasswordHasher } from '@nestjs/authentication';
import { SignUpDto } from './dto/signup.dto.js';
import { SignInDto } from './dto/signin.dto.js';
import type { OAuthProfile } from './interfaces/oauth-profile.interface.js';
// Generated Prisma 7 client (see prisma.service.ts for why not '@prisma/client').
// `.js` extension required: this package is ESM ("type": "module", nodenext).
import { Role } from '../generated/prisma/client.js';
import { ConfigService } from '@nestjs/config';
import { TwoFactorService } from './two-factor/two-factor.service.js';

const generateNumericTag = customAlphabet('0123456789', 12);
const newTag = () => generateNumericTag();

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const TWO_FACTOR_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

export type SessionMeta = { ip?: string; userAgent?: string };

@Injectable()
export class AuthService implements OnModuleInit {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private readonly passwordHasher: PasswordHasher,
    private readonly config: ConfigService,
    private readonly twoFactor: TwoFactorService,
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
        this.logger.error(
          'ADMIN_EMAIL or ADMIN_USERNAME belongs to a non-admin user: not promoting it',
        );
      }
      return;
    }

    await this.prisma.user.create({
      data: {
        userTagId: newTag(),
        username,
        email,
        passwordHash: await this.passwordHasher.hash(password),
        role: Role.ADMIN,
      },
    });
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

  private async createSession(userId: number, meta: SessionMeta = {}) {
    const token = randomBytes(32).toString('base64url');
    await this.prisma.session.create({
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
    await this.prisma.twoFactorChallenge.deleteMany({
      where: { OR: [{ userId }, { expiresAt: { lt: new Date() } }] },
    });
    await this.prisma.twoFactorChallenge.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + TWO_FACTOR_CHALLENGE_TTL_MS),
      },
    });
    return token;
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
    const existingUser = await this.prisma.user.findUnique({
      where: { email: dto.email },
    });
    if (existingUser) {
      throw new ConflictException('Email is already taken');
    }

    const passwordHash = await this.passwordHasher.hash(dto.password);

    const user = await this.prisma.user.create({
      data: {
        userTagId: newTag(),
        username: dto.username,
        email: dto.email,
        passwordHash,
      },
    });

    return {
      message: 'User registered successfully',
      session_token: await this.createSession(user.userId, meta),
      user: this.publicUser(user),
    };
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
        where: { email: profile.email },
        include: { twoFactor: true },
      });
      if (emailOwner) {
        throw new ConflictException(
          'This email is already registered with another sign-in method',
        );
      }

      let username = profile.username;
      let suffix = 0;
      while (await this.prisma.user.findUnique({ where: { username } })) {
        suffix++;
        username = `${profile.username}${suffix}`;
      }

      user = await this.prisma.user.create({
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
    } else {
      user = await this.prisma.user.update({
        where: { userId: user.userId },
        data: { avatarUrl: profile.avatarUrl ?? user.avatarUrl },
        include: { twoFactor: true },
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
}