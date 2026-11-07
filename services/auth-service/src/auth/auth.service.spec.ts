import { ConflictException, UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SeedEventsService } from '../seeding/seed-events.service.js';
import type { TwoFactorService } from './two-factor/two-factor.service.js';
import { AuthService } from './auth.service.js';

// Credential and session rules. The important invariant here is the one the
// seeder depends on: a new account and its outbox job are written in ONE
// transaction, so "user exists in auth" can never mean "chat/study will never
// hear about it".

const dbUser = (overrides: Record<string, unknown> = {}) => ({
  userId: 1,
  userTagId: 'tag-1',
  username: 'fahd',
  email: 'f@x',
  role: 'USER',
  avatarUrl: null,
  passwordHash: 'hashed-password',
  ...overrides,
});

const setup = (options: {
  existingUser?: unknown;
  signinUser?: unknown;
  session?: unknown;
  profileUser?: unknown;
} = {}) => {
  const tx = {
    user: { create: vi.fn(() => Promise.resolve(options.existingUser ?? dbUser())) },
    seedOutbox: { create: vi.fn(() => Promise.resolve({})) },
  };
  if (options.existingUser) {
    // signup() reads the freshly created row from the transaction result
    tx.user.create.mockResolvedValue(dbUser());
  }

  const prisma = {
    user: {
      findUnique: vi.fn(() =>
        Promise.resolve(
          'signinUser' in options
            ? options.signinUser
            : ('profileUser' in options ? options.profileUser : null),
        ),
      ),
    },
    session: {
      create: vi.fn(() => Promise.resolve({})),
      findUnique: vi.fn(() => Promise.resolve(options.session ?? null)),
      delete: vi.fn(() => Promise.resolve({})),
      deleteMany: vi.fn(() => Promise.resolve({ count: 1 })),
    },
    twoFactorChallenge: {
      deleteMany: vi.fn(() => Promise.resolve({ count: 1 })),
      create: vi.fn(() => Promise.resolve({})),
    },
    $transaction: vi.fn((run: (client: typeof tx) => Promise<unknown>) => run(tx)),
  };

  const passwordHasher = {
    hash: vi.fn(() => Promise.resolve('hashed-password')),
    verify: vi.fn(() => Promise.resolve(true)),
  };

  const service = new AuthService(
    prisma as unknown as PrismaService,
    passwordHasher as never,
    { get: () => undefined } as unknown as ConfigService,
    { authenticateWithTwoFactor: vi.fn() } as unknown as TwoFactorService,
    new SeedEventsService(),
  );

  return { service, prisma, tx, passwordHasher };
};

describe('AuthService.signup', () => {
  it('creates the account and its seed job in the same transaction', async () => {
    const { service, tx, prisma } = setup();

    const result = await service.signup({
      username: 'fahd',
      email: 'f@x',
      password: 'SecurePassword123!',
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.user.create).toHaveBeenCalledWith({
      data: {
        userTagId: expect.any(String),
        username: 'fahd',
        email: 'f@x',
        passwordHash: 'hashed-password',
      },
    });
    expect(tx.seedOutbox.create).toHaveBeenCalledWith({
      data: { userId: 1, userTagId: 'tag-1', event: 'created' },
    });
    expect(result.session_token).toEqual(expect.any(String));
    expect(result.user).not.toHaveProperty('passwordHash');
  });

  it('refuses an email that already has an account, without enqueuing anything', async () => {
    const { service, prisma, tx } = setup({ existingUser: dbUser() });
    prisma.user.findUnique.mockResolvedValue(dbUser());

    await expect(
      service.signup({ username: 'fahd', email: 'f@x', password: 'SecurePassword123!' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(tx.seedOutbox.create).not.toHaveBeenCalled();
  });
});

describe('AuthService.signin', () => {
  it('rejects an unknown email with 401, not 404', async () => {
    const { service } = setup({ signinUser: null });

    await expect(
      service.signin({ email: 'nobody@x', password: 'whatever123' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a wrong password', async () => {
    const { service, passwordHasher } = setup({ signinUser: dbUser() });
    passwordHasher.verify.mockResolvedValue(false);

    await expect(
      service.signin({ email: 'f@x', password: 'wrong-password' }),
    ).rejects.toThrow('Invalid email or password');
  });

  it('returns a session token and a sanitised user on success', async () => {
    const { service } = setup({ signinUser: dbUser({ twoFactor: null }) });

    const result = await service.signin({ email: 'f@x', password: 'SecurePassword123!' });

    expect(result).toMatchObject({ message: 'User logged in successfully' });
    expect('session_token' in result && result.session_token).toEqual(expect.any(String));
    expect('user' in result && result.user).not.toHaveProperty('passwordHash');
  });

  it('asks for the second factor instead of issuing a session when 2FA is on', async () => {
    const { service, prisma, tx } = setup({
      signinUser: dbUser({ twoFactor: { isEnabled: true } }),
    });

    const result = await service.signin({ email: 'f@x', password: 'SecurePassword123!' });

    expect(result).toMatchObject({ isTwoFactorRequired: true });
    expect(prisma.session.create).not.toHaveBeenCalled();
    expect(tx.user.create).not.toHaveBeenCalled(); // no re-seed on login
    expect(prisma.twoFactorChallenge.create).toHaveBeenCalled();
  });
});

describe('AuthService.validateSession', () => {
  const future = new Date(Date.now() + 60_000);

  it('returns null for an unknown token', async () => {
    const { service } = setup({ session: null });

    await expect(service.validateSession('nope')).resolves.toBeNull();
  });

  it('deletes and rejects an expired session', async () => {
    const { service, prisma } = setup({
      session: { id: 9, expiresAt: new Date(Date.now() - 1_000), user: dbUser() },
    });

    await expect(service.validateSession('old')).resolves.toBeNull();
    expect(prisma.session.delete).toHaveBeenCalledWith({ where: { id: 9 } });
  });

  it('maps a live session to request claims', async () => {
    const { service } = setup({
      session: { id: 3, expiresAt: future, user: dbUser() },
    });

    await expect(service.validateSession('good')).resolves.toEqual({
      sub: 1,
      email: 'f@x',
      role: 'USER',
      sessionId: 3,
    });
  });
});

describe('AuthService.getDataProfile', () => {
  it('rejects a session whose user row is gone', async () => {
    const { service } = setup({ profileUser: null });

    await expect(service.getDataProfile(42)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('returns the public projection of the user', async () => {
    const { service } = setup({ profileUser: dbUser() });

    await expect(service.getDataProfile(1)).resolves.toEqual({
      user: {
        userTagId: 'tag-1',
        username: 'fahd',
        email: 'f@x',
        role: 'USER',
        avatarUrl: null,
      },
    });
  });
});
