import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { AuthService } from './auth.service.js';
import { SessionAuthGuard } from './session-auth.guard.js';

// 401 is the contract every other service relies on: "this request carried no
// valid session". These tests keep it from being widened (a guard that lets an
// anonymous request through would expose /api/auth/profile) or narrowed (a
// guard that rejects before validating would log everyone out).

const contextFor = (cookies?: Record<string, string>) => {
  const request: { cookies?: Record<string, string>; user?: unknown } = { cookies };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
};

const guardWith = (validateSession: (token: string) => Promise<unknown>) =>
  new SessionAuthGuard({ validateSession } as unknown as AuthService);

describe('SessionAuthGuard', () => {
  it('rejects a request with no session cookie', async () => {
    const guard = guardWith(() => Promise.resolve(null));
    const { context } = contextFor(undefined);

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(guard.canActivate(context)).rejects.toThrow('No session cookie found');
  });

  it('rejects an empty session cookie', async () => {
    const guard = guardWith(() => Promise.resolve(null));
    const { context } = contextFor({ session: '' });

    await expect(guard.canActivate(context)).rejects.toThrow('No session cookie found');
  });

  it('rejects an unknown or expired session token', async () => {
    const guard = guardWith(() => Promise.resolve(null));
    const { context } = contextFor({ session: 'stale-token' });

    await expect(guard.canActivate(context)).rejects.toThrow('Invalid or expired session');
  });

  it('attaches the resolved user and allows the request', async () => {
    const user = { sub: 7, email: 'f@x', role: 'USER', sessionId: 3 };
    const guard = guardWith(() => Promise.resolve(user));
    const { context, request } = contextFor({ session: 'good-token' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual(user);
  });
});
