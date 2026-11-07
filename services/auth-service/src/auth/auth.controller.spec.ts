import { UnauthorizedException } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { ConfigService } from '@nestjs/config';
import type { AuthService } from './auth.service.js';
import { AuthController } from './auth.controller.js';
import { cookieOptions, TWO_FACTOR_COOKIE } from './cookie.config.js';

// Endpoint-level tests for the two behaviours that produced the reported bugs:
// GET /auth/session must answer 200 for an anonymous caller (so the SPA boot
// probe stops printing 401), and the session cookie must be cleared with the
// same attributes it was set with.

const user = {
  userTagId: 'tag-1',
  username: 'fahd',
  email: 'f@x',
  role: 'USER',
  avatarUrl: null,
};

const makeController = (
  auth: Partial<Record<keyof AuthService, unknown>> = {},
) => {
  const res = { cookie: vi.fn(), clearCookie: vi.fn() } as unknown as Response;
  const controller = new AuthController(
    auth as unknown as AuthService,
    { getOrThrow: () => 'http://localhost:5173/' } as unknown as ConfigService,
  );
  return { controller, res };
};

describe('AuthController', () => {
  describe('GET /auth/session', () => {
    it('answers 200 with a null user when there is no cookie', async () => {
      const { controller } = makeController();

      await expect(controller.session({ cookies: {} } as Request)).resolves.toEqual({
        user: null,
      });
    });

    it('answers 200 with a null user for an unknown token', async () => {
      const { controller } = makeController({
        validateSession: () => Promise.resolve(null),
      });

      await expect(
        controller.session({ cookies: { session: 'stale' } } as unknown as Request),
      ).resolves.toEqual({ user: null });
    });

    it('returns the profile of a valid session', async () => {
      const { controller } = makeController({
        validateSession: () => Promise.resolve({ sub: 1 }),
        getDataProfile: vi.fn(() => Promise.resolve({ user })),
      });

      await expect(
        controller.session({ cookies: { session: 'good' } } as unknown as Request),
      ).resolves.toEqual({ user });
    });

    it('degrades to anonymous when the session points at a deleted user', async () => {
      const { controller } = makeController({
        validateSession: () => Promise.resolve({ sub: 1 }),
        getDataProfile: () => Promise.reject(new UnauthorizedException('Invalid user')),
      });

      await expect(
        controller.session({ cookies: { session: 'ghost' } } as unknown as Request),
      ).resolves.toEqual({ user: null });
    });
  });

  it('sets the session cookie on signup', async () => {
    const { controller, res } = makeController({
      signup: () =>
        Promise.resolve({
          message: 'User registered successfully',
          session_token: 'token-abc',
          user,
        }),
    });

    const body = await controller.signup(
      { username: 'fahd', email: 'f@x', password: 'SecurePassword123!' },
      { cookies: {}, ip: '127.0.0.1', headers: {} } as unknown as Request,
      res,
    );

    expect(res.cookie).toHaveBeenCalledWith('session', 'token-abc', cookieOptions);
    expect(body).toEqual({ message: 'User registered successfully', user });
  });

  it('sets the short-lived 2FA cookie instead of a session when 2FA is pending', async () => {
    const { controller, res } = makeController({
      signin: () =>
        Promise.resolve({
          isTwoFactorRequired: true as const,
          message: '2FA verification required',
          challenge_token: 'challenge-1',
        }),
    });

    const body = await controller.signin(
      { email: 'f@x', password: 'SecurePassword123!' },
      { cookies: {}, ip: '127.0.0.1', headers: {} } as unknown as Request,
      res,
    );

    expect(body).toEqual({ isTwoFactorRequired: true, message: '2FA verification required' });
    expect(res.cookie).toHaveBeenCalledWith(
      TWO_FACTOR_COOKIE,
      'challenge-1',
      expect.objectContaining({ path: '/api/auth/2fa' }),
    );
    expect(res.cookie).not.toHaveBeenCalledWith(
      'session',
      expect.anything(),
      expect.anything(),
    );
  });

  it('clears the session cookie on signout using the attributes it was set with', async () => {
    const signout = vi.fn(() => Promise.resolve());
    const { controller, res } = makeController({ signout });

    await controller.signout({ cookies: { session: 'token-abc' } } as unknown as Request, res);

    expect(signout).toHaveBeenCalledWith('token-abc');
    expect(res.clearCookie).toHaveBeenCalledWith('session', {
      path: '/',
      httpOnly: true,
      secure: cookieOptions.secure,
      sameSite: cookieOptions.sameSite,
    });
  });
});
