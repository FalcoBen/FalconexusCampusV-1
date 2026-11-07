import type { ConfigService } from '@nestjs/config';
import { SeedClient } from './seed-client.service.js';

// These are contract tests for the auth -> UserSeeder hop. They run without a
// network and without a database: every case fixes the exact HTTP exchange the
// seeder owner documented, because a silent contract drift here shows up as
// "account exists in auth but the user is rejected by the study room".

const configWith = (values: Record<string, string | undefined>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

const payload = {
  userTagId: 'tag-123',
  username: 'fahd',
  email: 'fahd@nexus.test',
  avatarUrl: null,
};

const jsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const textResponse = (status: number, text: string) =>
  new Response(text, { status, headers: { 'content-type': 'text/plain' } });

const capture = () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return Promise.resolve(jsonResponse(200, { tables: { created: 0, updated: 0 } }));
  };
  vi.stubGlobal('fetch', vi.fn(fetchMock));
  return calls;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('SeedClient', () => {
  it('is unconfigured, and reports a retryable failure, without SEEDER_URL', async () => {
    const client = new SeedClient(configWith({}));

    expect(client.configured).toBe(false);
    await expect(client.send(payload)).resolves.toEqual({
      ok: false,
      retryable: true,
      error: 'SEEDER_URL is not set',
    });
  });

  it('posts the four contract members to /seed, scoped by schema', async () => {
    const calls = capture();
    const client = new SeedClient(
      configWith({
        SEEDER_URL: 'http://user-seeder:6969/',
        SEEDER_SCHEMAS: 'chat, study ,schedule',
      }),
    );

    await client.send(payload);

    expect(client.configured).toBe(true);
    expect(calls).toHaveLength(1);
    // Trailing slash trimmed, trailing schema whitespace removed, order kept.
    expect(calls[0].url).toBe('http://user-seeder:6969/seed?schemas=chat,study,schedule');
    expect(calls[0].init.method).toBe('POST');

    const body = JSON.parse(String(calls[0].init.body));
    expect(Object.keys(body).sort()).toEqual([
      'avatarUrl',
      'email',
      'userTagId',
      'username',
    ]);
    // The outbox event is an auth-internal detail; it must not leak into the DTO.
    expect(body).not.toHaveProperty('event');
  });

  it('falls back to the documented default schema list', async () => {
    const calls = capture();
    await new SeedClient(configWith({ SEEDER_URL: 'http://user-seeder:6969' })).send(
      payload,
    );

    expect(calls[0].url).toBe(
      'http://user-seeder:6969/seed?schemas=chat,study,schedule',
    );
  });

  it('sends x-seeder-key only when a secret is configured', async () => {
    const withSecret = capture();
    await new SeedClient(
      configWith({ SEEDER_URL: 'http://s:6969', SEEDER_SHARED_SECRET: ' shared-key ' }),
    ).send(payload);
    expect((withSecret[0].init.headers as Record<string, string>)['x-seeder-key']).toBe(
      'shared-key',
    );

    const withoutSecret = capture();
    await new SeedClient(
      configWith({ SEEDER_URL: 'http://s:6969', SEEDER_SHARED_SECRET: '   ' }),
    ).send(payload);
    expect(
      (withoutSecret[0].init.headers as Record<string, string>)['x-seeder-key'],
    ).toBeUndefined();
  });

  it('reports the per-table created/updated counts on success', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(201, {
            status: 'created',
            userTagId: 'tag-123',
            tables: { total: 2, created: 2, updated: 0 },
          }),
        ),
      ),
    );

    const result = await new SeedClient(
      configWith({ SEEDER_URL: 'http://s:6969' }),
    ).send(payload);

    expect(result).toEqual({ ok: true, created: 2, updated: 0 });
  });

  it('retries 404 no_user_tables but treats other 4xx as terminal', async () => {
    const schemaMissing = new SeedClient(configWith({ SEEDER_URL: 'http://s:6969' }));
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(jsonResponse(404, { code: 'no_user_tables', message: 'none' })),
      ),
    );
    const retryable = await schemaMissing.send(payload);
    expect(retryable).toMatchObject({ ok: false, retryable: true });

    const rejected = new SeedClient(configWith({ SEEDER_URL: 'http://s:6969' }));
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(jsonResponse(400, { code: 'bad_request', message: 'nope' })),
      ),
    );
    const terminal = await rejected.send(payload);
    expect(terminal).toMatchObject({ ok: false, retryable: false });
    expect(terminal.ok === false && terminal.error).toContain('bad_request');
  });

  it('retries 5xx, 429 and non-JSON bodies', async () => {
    const cases: Response[] = [
      textResponse(503, 'upstream down'),
      jsonResponse(429, { message: 'slow down' }),
      textResponse(500, '<html>oops</html>'),
    ];

    for (const response of cases) {
      vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(response.clone())));
      const result = await new SeedClient(
        configWith({ SEEDER_URL: 'http://s:6969' }),
      ).send(payload);
      expect(result).toMatchObject({ ok: false, retryable: true });
    }
  });

  it('treats a network error or timeout as retryable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('The operation was aborted due to timeout'))),
    );

    const result = await new SeedClient(
      configWith({ SEEDER_URL: 'http://s:6969' }),
    ).send(payload);

    expect(result).toMatchObject({ ok: false, retryable: true });
    expect(result.ok === false && result.error).toContain('timeout');
  });

  it('stops when the seeder echoes a different userTagId', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          jsonResponse(200, { userTagId: 'somebody-else', tables: { created: 1 } }),
        ),
      ),
    );

    const result = await new SeedClient(
      configWith({ SEEDER_URL: 'http://s:6969' }),
    ).send(payload);

    expect(result).toMatchObject({ ok: false, retryable: false });
    // A mismatch is not transient: retrying writes the wrong tag forever.
    expect(result.ok === false && result.error).toContain('somebody-else');
  });
});
