import type { Request } from 'express';

const frontendUrl = process.env.FRONTEND_REDIRECT_URL ?? '';
const frontendIsHttps = frontendUrl.startsWith('https://');

const cookieSecure =
  process.env.COOKIE_SECURE === undefined
    ? frontendIsHttps
    : process.env.COOKIE_SECURE === 'true';

export const cookieOptions = {
  httpOnly: true,
  secure: cookieSecure,
  sameSite: 'lax' as const,
  maxAge: 24 * 60 * 60 * 1000,
  path: '/',
};
// for 2fa endpoint only
export const TWO_FACTOR_COOKIE = 'pending_2fa';
export const TWO_FACTOR_COOKIE_PATH = '/api/auth/2fa';
export const twoFactorCookieOptions = {
  ...cookieOptions,
  maxAge: 5 * 60 * 1000,
  path: TWO_FACTOR_COOKIE_PATH,
};

export const sessionMeta = (req: Request) => ({
  ip: req.ip,
  userAgent: req.headers['user-agent'],
});
