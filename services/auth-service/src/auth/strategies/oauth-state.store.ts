import { randomBytes } from 'node:crypto';
import type { Request } from 'express';

export const OAUTH_STATE_COOKIE = 'oauth_state';
const STATE_TTL_MS = 10 * 60 * 1000;

export class CookieStateStore {
  store(
    req: Request,
    callback: (err: Error | null, state?: string) => void,
  ): void;
  store(
    req: Request,
    meta: unknown,
    callback: (err: Error | null, state?: string) => void,
  ): void;
  store(req: Request, a: unknown, b?: unknown): void {
    const callback = (typeof a === 'function' ? a : b) as (
      err: Error | null,
      state?: string,
    ) => void;

    const res = (req as Request & { res?: any }).res;
    if (!res)
      return callback(
        new Error('OAuth state store requires the response object'),
      );

    const state = randomBytes(24).toString('base64url');
    res.cookie(OAUTH_STATE_COOKIE, state, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      maxAge: STATE_TTL_MS,
      path: '/',
    });
    callback(null, state);
  }

  verify(
    req: Request,
    providedState: string,
    callback: (err: Error | null, ok: boolean, info?: unknown) => void,
  ): void;
  verify(
    req: Request,
    providedState: string,
    meta: unknown,
    callback: (err: Error | null, ok: boolean, info?: unknown) => void,
  ): void;
  verify(
    req: Request,
    providedState: string | undefined,
    a: unknown,
    b?: unknown,
  ): void {
    const callback = (typeof a === 'function' ? a : b) as (
      err: Error | null,
      ok: boolean,
      info?: unknown,
    ) => void;

    const res = (req as Request & { res?: any }).res;
    const cookieState = req.cookies?.[OAUTH_STATE_COOKIE] as string | undefined;

    // One-shot: whatever the outcome, the cookie is spent.
    res?.clearCookie(OAUTH_STATE_COOKIE, { path: '/' });

    const valid =
      typeof cookieState === 'string' &&
      typeof providedState === 'string' &&
      cookieState === providedState;

    if (!valid) {
      return callback(null, false, {
        message: 'Invalid authorization request state.',
      });
    }
    return callback(null, true);
  }
}
