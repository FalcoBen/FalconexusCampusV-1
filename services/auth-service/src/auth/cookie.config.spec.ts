// NODE_ENV=production made the session cookie Secure while the
// app was served over http, so some browsers dropped it and the next request
// was a 401. The rule is now "Secure iff the frontend is served over https",
// with COOKIE_SECURE as an explicit override. cookie.config.ts reads the env at
// import time, so each case re-imports the module after resetting it.

const original = { ...process.env };

const loadWith = async (env: Record<string, string | undefined>) => {
  vi.resetModules();
  delete process.env.FRONTEND_REDIRECT_URL;
  delete process.env.COOKIE_SECURE;
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  return import('./cookie.config.js');
};

afterAll(() => {
  process.env = { ...original };
  vi.resetModules();
});

describe('session cookie options', () => {
  it('is not Secure when the frontend is served over http', async () => {
    const { cookieOptions } = await loadWith({
      NODE_ENV: 'production',
      FRONTEND_REDIRECT_URL: 'http://localhost:5173/',
    });

    expect(cookieOptions.secure).toBe(false);
  });

  it('is Secure once the frontend is served over https', async () => {
    const { cookieOptions } = await loadWith({
      FRONTEND_REDIRECT_URL: 'https://app.nexus.test/',
    });

    expect(cookieOptions.secure).toBe(true);
  });

  it('honours an explicit COOKIE_SECURE override in both directions', async () => {
    const forcedOn = await loadWith({
      FRONTEND_REDIRECT_URL: 'http://localhost:5173/',
      COOKIE_SECURE: 'true',
    });
    expect(forcedOn.cookieOptions.secure).toBe(true);

    const forcedOff = await loadWith({
      FRONTEND_REDIRECT_URL: 'https://app.nexus.test/',
      COOKIE_SECURE: 'false',
    });
    expect(forcedOff.cookieOptions.secure).toBe(false);
  });

  it('always keeps the cookie out of JavaScript and same-site', async () => {
    const { cookieOptions, twoFactorCookieOptions, TWO_FACTOR_COOKIE_PATH } = await loadWith({
      FRONTEND_REDIRECT_URL: 'http://localhost:5173/',
    });

    expect(cookieOptions).toMatchObject({
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 24 * 60 * 60 * 1000,
    });
    // The 2FA challenge cookie is narrow on purpose: path-scoped and short-lived.
    expect(twoFactorCookieOptions).toMatchObject({
      httpOnly: true,
      path: TWO_FACTOR_COOKIE_PATH,
      maxAge: 5 * 60 * 1000,
    });
  });
});
