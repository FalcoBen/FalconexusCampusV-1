import { Injectable } from '@nestjs/common';

export type SeedEvent = 'created' | 'updated';

export type SeedPayload = {
  userTagId: string;
  username: string;
  email: string;
  avatarUrl: string | null;
};

export type SeedResult =
  | { ok: true; created: number; updated: number }
  | { ok: false; retryable: boolean; error: string };

export type SeederState =
  'up' | 'down' | 'degraded' | 'unauthorized' | 'unconfigured';

// Subset of the documented response bodies we care about. The seeder returns
// `{ status, code, message, ... }` on successes and errors alike.
type SeedResponseBody = {
  code?: string;
  message?: string;
  userTagId?: string;
  tables?: { total?: number; created?: number; updated?: number };
};

const DEFAULT_SCHEMAS = 'chat,study,schedule';

const parseBody = (text: string): SeedResponseBody | undefined => {
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object'
      ? (parsed as SeedResponseBody)
      : undefined;
  } catch {
    return undefined;
  }
};

// The seeder's `GET /dashboard` cross-service snapshot. Only the keys we merge
// into an export are typed; the rest is passed through untouched.
export type WorkspaceSnapshot = {
  profile?: Record<string, unknown>;
  schedules?: unknown[];
  notes?: unknown[];
  peers?: unknown[];
  metrics?: Record<string, number>;
  [key: string]: unknown;
};

export type DashboardResult =
  { ok: true; data: WorkspaceSnapshot } | { ok: false; error: string };

@Injectable()
export class SeedClient {
  private readonly base?: string;
  private readonly endpoint?: string;
  private readonly secret?: string;

  constructor() {
    const base : string = process.env.SEEDER_URL!;
    this.base = base || undefined;

    const schemas = ( process.env.SEEDER_SCHEMAS ?? DEFAULT_SCHEMAS )
      .split(',')
      .map((schema) => schema.trim())
      .filter(Boolean);
    // Commas stay literal, like the README examples (`?schemas=study,chat`);
    // each name is still escaped in case one ever needs it.
    const selector =
      schemas.length > 0
        ? `?schemas=${schemas.map((schema) => encodeURIComponent(schema)).join(',')}`
        : '';

    this.endpoint = base ? `${base}/seed${selector}` : undefined;
    this.secret = process.env.SEEDER_SHARED_SECRET?.trim() || undefined;
  }

  get configured(): boolean {
    return Boolean(this.endpoint);
  }


  async ping(): Promise<SeederState> {
    if (!this.base) return 'unconfigured';

    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.secret) headers['x-seeder-key'] = this.secret;

    const probe = process.env.SEEDER_PROBE_USER_TAG_ID?.trim() || ' ';
    const url = `${this.base}/dashboard?userTagId=${encodeURIComponent(probe)}`;

    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(2000),
      });
      if (res.status === 401) return 'unauthorized';
      if (res.status === 503) return 'degraded';
      // 400 is the expected answer and any 2xx means the probe somehow
      // resolved; both prove the process is answering.
      return 'up';
    } catch {
      return 'down';
    }
  }

  async fetchWorkspace(userTagId: string): Promise<DashboardResult> {
    if (!this.base) {
      return { ok: false, error: 'SEEDER_URL is not set' };
    }

    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.secret) headers['x-seeder-key'] = this.secret;

    const url = `${this.base}/dashboard?userTagId=${encodeURIComponent(userTagId)}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(5000),
      });
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        const body = parseBody(text);
        return {
          ok: false,
          error:
            `${res.status} ${body?.code ?? res.statusText} ${body?.message ?? ''}`
              .trim()
              .slice(0, 500),
        };
      }
      const data = parseBody(text);
      if (!data) return { ok: false, error: 'seeder returned a non-JSON body' };
      return { ok: true, data: data as unknown as WorkspaceSnapshot };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /**
   * Full, untruncated workspace for the GDPR export. Same key and shape as
   * `fetchWorkspace`, but it hits `/export`, where note content is complete and
   * roadmaps, messages and settings are included.
   */
  async fetchFullExport(userTagId: string): Promise<DashboardResult> {
    if (!this.base) {
      return { ok: false, error: 'SEEDER_URL is not set' };
    }

    const headers: Record<string, string> = { accept: 'application/json' };
    if (this.secret) headers['x-seeder-key'] = this.secret;

    const url = `${this.base}/export?userTagId=${encodeURIComponent(userTagId)}`;
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      const text = await res.text().catch(() => '');
      if (!res.ok) {
        const body = parseBody(text);
        return {
          ok: false,
          error:
            `${res.status} ${body?.code ?? res.statusText} ${body?.message ?? ''}`
              .trim()
              .slice(0, 500),
        };
      }
      const data = parseBody(text);
      if (!data) return { ok: false, error: 'seeder returned a non-JSON body' };
      return { ok: true, data: data as unknown as WorkspaceSnapshot };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  /**
   * Ask the seeder to remove every workspace row this user owns (chat, study,
   * schedule, settings). auth-service deletes its own `auth.*` rows afterwards,
   * so a failed call leaves the account untouched instead of half-deleted.
   *
   * Uses the ADMIN key: the read/seed key must not be able to delete accounts.
   */
  async deleteWorkspace(
    userTagId: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    if (!this.base) return { ok: false, error: 'SEEDER_URL is not set' };
    const adminKey = process.env.SEEDER_ADMIN_KEY?.trim();
    if (!adminKey) return { ok: false, error: 'SEEDER_ADMIN_KEY is not set' };

    const url =
      `${this.base}/user?userTagId=${encodeURIComponent(userTagId)}` +
      '&schemas=chat,study,schedule,settings';
    try {
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { accept: 'application/json', 'x-seeder-admin-key': adminKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        return {
          ok: false,
          error: `${res.status} ${text.slice(0, 300)}`.trim(),
        };
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async send(payload: SeedPayload): Promise<SeedResult> {
    if (!this.endpoint) {
      return { ok: false, retryable: true, error: 'SEEDER_URL is not set' };
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (this.secret) headers['x-seeder-key'] = this.secret;

    try {
      const res = await fetch(this.endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(5000),
      });

      const text = await res.text().catch(() => '');
      const body = parseBody(text);
      const detail = body?.message ?? text;

      if (!res.ok) {
        const retryable =
          res.status >= 500 ||
          res.status === 429 ||
          (res.status === 404 && body?.code === 'no_user_tables');
        return {
          ok: false,
          retryable,
          error: `${res.status} ${body?.code ?? res.statusText} ${detail}`
            .trim()
            .slice(0, 500),
        };
      }

      if (body?.userTagId && body.userTagId !== payload.userTagId) {
        return {
          ok: false,
          retryable: false,
          error: `seeder stored userTagId ${body.userTagId} but ${payload.userTagId} was sent`,
        };
      }

      return {
        ok: true,
        created: body?.tables?.created ?? 0,
        updated: body?.tables?.updated ?? 0,
      };
    } catch (err) {
      // Timeout or connection refused: transient, safe to retry.
      return { ok: false, retryable: true, error: (err as Error).message };
    }
  }
}
