import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';


@Injectable()
export class RedisService implements OnModuleDestroy {
  private readonly client = new Redis(
    process.env.REDIS_URL || 'redis://redis:6379',
    {
      connectTimeout: 1_000,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
    },
  );

  private connected = false;

  constructor() {
    this.client.on('ready', () => {
      this.connected = true;
    });
    this.client.on('close', () => {
      this.connected = false;
    });
    this.client.on('end', () => {
      this.connected = false;
    });
    this.client.on('error', () => {
      this.connected = false;
    });
  }

  get available(): boolean {
    return this.connected;
  }

  private async safe<T>(op: () => Promise<T>, fallback: T): Promise<T> {
    try {
      return await op();
    } catch {
      return fallback;
    }
  }

  async get(key: string): Promise<string | null> {
    return this.safe(() => this.client.get(key), null);
  }

  async ping(): Promise<void> {
    await this.client.ping();
  }

  async set(key: string, value: string, ttlSeconds = 60): Promise<void> {
    await this.safe(() => this.client.set(key, value, 'EX', ttlSeconds), 'OK');
  }

  async del(key: string): Promise<void> {
    await this.safe(() => this.client.del(key), 0);
  }

  async delByPrefix(prefix: string): Promise<void> {
    await this.safe(async () => {
      let cursor = '0';
      do {
        const [next, keys] = await this.client.scan(
          cursor,
          'MATCH',
          `${prefix}*`,
          'COUNT',
          100,
        );
        cursor = next;
        if (keys.length > 0) await this.client.del(...keys);
      } while (cursor !== '0');
      return true;
    }, false);
  }

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await this.get(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setJson(key: string, value: unknown, ttlSeconds = 60): Promise<void> {
    await this.set(key, JSON.stringify(value), ttlSeconds);
  }

  async onModuleDestroy() {
    if (this.connected) {
      await this.client.quit().catch(() => this.client.disconnect());
    } else {
      this.client.disconnect();
    }
  }
}
