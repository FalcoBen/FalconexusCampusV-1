import { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SeedClient } from './seed-client.service.js';
import { SeedWorker } from './seed-worker.service.js';

// The outbox is the only place that guarantees "auth committed a user" implies
// "chat/study eventually learn about it", so these tests pin its state machine:
// pending -> sent, pending -> pending (backoff), pending -> failed (terminal or
// budget exhausted). No interval and no database: the timer is exercised
// through onModuleInit, the drain through a direct call.

type OutboxRow = {
  id: string;
  userId: number;
  userTagId: string;
  event: string;
  attempts: number;
  status: string;
};

const row = (overrides: Partial<OutboxRow> = {}): OutboxRow => ({
  id: 'job-1',
  userId: 1,
  userTagId: 'tag-1',
  event: 'created',
  attempts: 0,
  status: 'pending',
  ...overrides,
});

const setup = (
  rows: OutboxRow[],
  options: { userMissing?: boolean } = {},
) => {
  const updates: { id: string; data: Record<string, unknown> }[] = [];
  const prisma = {
    seedOutbox: {
      findMany: vi.fn(() => Promise.resolve(rows)),
      update: vi.fn(({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        updates.push({ id: where.id, data });
        return Promise.resolve(data);
      }),
    },
    user: {
      findUnique: vi.fn(() =>
        Promise.resolve(
          options.userMissing
            ? null
            : { userTagId: 'tag-1', username: 'fahd', email: 'f@x', avatarUrl: null },
        ),
      ),
    },
  };
  const client = {
    configured: true,
    send: vi.fn(() =>
      Promise.resolve({ ok: true as const, created: 2, updated: 0 }),
    ),
  };
  const worker = new SeedWorker(
    prisma as unknown as PrismaService,
    client as unknown as SeedClient,
  );
  return { worker, prisma, client, updates };
};

const drain = (worker: SeedWorker) =>
  (worker as unknown as { drain: () => Promise<void> }).drain();

// The worker logs through Nest's Logger; keep the test output about pass/fail.
// Individual tests that assert on a level re-spy it and assert on that spy.
beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SeedWorker', () => {
  it('stays idle (and says so) when the seeder is not configured', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { worker } = setup([]);
    (worker as unknown as { client: { configured: boolean } }).client.configured = false;

    worker.onModuleInit();

    expect(warn).toHaveBeenCalledWith('SEEDER_URL not set: seed worker disabled');
    expect((worker as unknown as { timer?: NodeJS.Timeout }).timer).toBeUndefined();
  });

  it('starts a 2s interval when configured and clears it on destroy', () => {
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.useFakeTimers();
    const { worker } = setup([]);

    worker.onModuleInit();
    expect(log).toHaveBeenCalledWith('seed worker started (tick 2000ms)');

    worker.onModuleDestroy();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('marks a delivered job as sent with its attempt count', async () => {
    const { worker, client, updates } = setup([row()]);

    await drain(worker);

    expect(client.send).toHaveBeenCalledWith({
      userTagId: 'tag-1',
      username: 'fahd',
      email: 'f@x',
      avatarUrl: null,
    });
    expect(updates[0].data).toMatchObject({
      status: 'sent',
      attempts: 1,
      lastError: null,
    });
    expect(updates[0].data.sentAt).toBeInstanceOf(Date);
  });

  it('fails a job whose user no longer exists, without calling the seeder', async () => {
    const { worker, client, updates } = setup([row()], { userMissing: true });

    await drain(worker);

    expect(client.send).not.toHaveBeenCalled();
    expect(updates[0].data).toMatchObject({
      status: 'failed',
      lastError: 'user no longer exists',
    });
  });

  it('keeps a retryable failure pending and schedules a backoff', async () => {
    const { worker, client, updates } = setup([row({ attempts: 1 })]);
    client.send.mockResolvedValue({
      ok: false,
      retryable: true,
      error: '503 database_unavailable',
    });

    const before = Date.now();
    await drain(worker);

    const data = updates[0].data as { status: string; attempts: number; nextRetryAt: Date };
    expect(data.status).toBe('pending');
    expect(data.attempts).toBe(2);
    // 1s, 2s, 4s ...: the second attempt waits ~2s, never instantly.
    expect(data.nextRetryAt.getTime()).toBeGreaterThanOrEqual(before + 1_900);
  });

  it('fails a non-retryable (4xx) response immediately', async () => {
    const warn = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { worker, client, updates } = setup([row()]);
    client.send.mockResolvedValue({
      ok: false,
      retryable: false,
      error: '400 bad_request',
    });

    await drain(worker);

    expect(updates[0].data).toMatchObject({ status: 'failed', attempts: 1 });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('seed permanently failed for tag-1'),
    );
  });

  it('gives up when the attempt budget (8) is exhausted', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { worker, client, updates } = setup([row({ attempts: 7 })]);
    client.send.mockResolvedValue({
      ok: false,
      retryable: true,
      error: '503 database_unavailable',
    });

    await drain(worker);

    expect(updates[0].data).toMatchObject({ status: 'failed', attempts: 8 });
  });

  it('warns on every intermediate attempt so a bad DSN is visible in logs', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { worker, client } = setup([row()]);
    client.send.mockResolvedValue({
      ok: false,
      retryable: true,
      error: '503 database_unavailable',
    });

    await drain(worker);

    expect(warn).toHaveBeenCalledWith(
      'seed attempt 1/8 failed for tag-1 (retrying): 503 database_unavailable',
    );
  });
});
