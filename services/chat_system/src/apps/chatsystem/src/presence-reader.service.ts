import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';

@Injectable()
export class PresenceReader implements OnModuleDestroy {
  private readonly redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379', { maxRetriesPerRequest: 3 });

  async statuses(ids: bigint[]) {
    if (!ids.length) return new Map<string, string>();
    const values = await this.redis.mget(ids.map((id) => `user:${id}:presence`));
    return new Map(ids.map((id, index) => {
      const value = values[index];
      let status = 'offline';
      if (value) {
        try { status = JSON.parse(value).status ?? 'offline'; } catch { status = 'offline'; }
      }
      return [String(id), ['online', 'idle', 'dnd'].includes(status) ? status : 'offline'];
    }));
  }

  onModuleDestroy() {
    this.redis.disconnect();
  }
}
