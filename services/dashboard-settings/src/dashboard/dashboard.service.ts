import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '../redis/redis.service.js';

export interface DashboardMetric {
  totalTasks: number;
  completedTasks: number;
  upcomingTasks: number;
  totalNotes: number;
  peersCount: number;
  roomsCount: number;
}

export interface DashboardPayload {
  profile: {
    username: string;
    email: string;
    avatarUrl: string;
    currentActivity: string;
    status: string;
  };
  schedules: unknown[];
  notes: unknown[];
  peers: unknown[];
  friendRequests: unknown[];
  metrics: DashboardMetric;
  cached?: boolean;
}

export function emptyDashboardPayload(): DashboardPayload {
  return {
    profile: {
      username: '',
      email: '',
      avatarUrl: '',
      currentActivity: 'Online',
      status: 'online',
    },
    schedules: [],
    notes: [],
    peers: [],
    friendRequests: [],
    metrics: {
      totalTasks: 0,
      completedTasks: 0,
      upcomingTasks: 0,
      totalNotes: 0,
      peersCount: 0,
      roomsCount: 0,
    },
    cached: false,
  };
}

type SeederDashboardPayload = Omit<DashboardPayload, 'profile' | 'peers'> & {
  profile?: DashboardPayload['profile'] & { userTag?: string; user_tag?: string };
  peers?: Array<Record<string, unknown> & { userTag?: string; user_tag?: string }>;
};

export function sanitizeDashboardPayload(raw: unknown): DashboardPayload {
  if (!raw || typeof raw !== 'object') {
    return emptyDashboardPayload();
  }

  const data = raw as SeederDashboardPayload;

  const rawProfile = (data.profile && typeof data.profile === 'object' ? data.profile : {}) as Record<string, unknown>;
  const profile = {
    username: String(rawProfile.username || ''),
    email: String(rawProfile.email || ''),
    avatarUrl: String(rawProfile.avatarUrl || rawProfile.avatar_url || ''),
    currentActivity: String(rawProfile.currentActivity || rawProfile.current_activity || 'Online'),
    status: String(rawProfile.status || 'online'),
  };

  const schedules = Array.isArray(data.schedules) ? data.schedules : [];
  const notes = Array.isArray(data.notes) ? data.notes : [];
  const friendRequests = Array.isArray(data.friendRequests) ? data.friendRequests : [];

  const rawPeers = Array.isArray(data.peers) ? data.peers : [];
  const peers = rawPeers.map((peer) => {
    if (!peer || typeof peer !== 'object') return {};
    const safePeer = { ...peer };
    delete safePeer.userTag;
    delete safePeer.user_tag;
    return safePeer;
  });

  const rawMetrics = (data.metrics && typeof data.metrics === 'object' ? (data.metrics as unknown as Record<string, unknown>) : {});
  const metrics: DashboardMetric = {
    totalTasks: Number(rawMetrics.totalTasks) || 0,
    completedTasks: Number(rawMetrics.completedTasks) || 0,
    upcomingTasks: Number(rawMetrics.upcomingTasks) || 0,
    totalNotes: Number(rawMetrics.totalNotes) || 0,
    peersCount: Number(rawMetrics.peersCount) || peers.length,
    roomsCount: Number(rawMetrics.roomsCount) || 0,
  };

  return {
    profile,
    schedules,
    notes,
    peers,
    friendRequests,
    metrics,
    cached: false,
  };
}

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);
  private readonly defaultTtlSeconds = 60;

  constructor(private readonly redis: RedisService) {}

  private get userSeederUrl(): string {
    return process.env.USER_SEEDER_URL || 'http://user-seeder:6969';
  }

  private get userSeederKey(): string {
    return (
      process.env.USER_SEEDER_KEY ||
      process.env.SEEDER_SHARED_SECRET ||
      process.env.SEEDER_KEY ||
      'change_me_seeder_secret'
    );
  }

  async getDashboard(rawTag: string, skipCache = false): Promise<DashboardPayload> {
    const cleanTag = (rawTag || '').trim();
    if (!cleanTag) {
      this.logger.warn('getDashboard invoked with empty userTag');
      return emptyDashboardPayload();
    }

    const cacheKey = `dashboard:${cleanTag}`;

    if (!skipCache) {
      try {
        const cached = await this.redis.get(cacheKey);
        if (cached) {
          try {
            const parsed = JSON.parse(cached) as DashboardPayload;
            parsed.cached = true;
            this.logger.log(`[Cache HIT] Serving dashboard for "${cleanTag}" from Redis`);
            return parsed;
          } catch (parseErr) {
            this.logger.warn(`Corrupted cache for "${cleanTag}", purging key: ${(parseErr as Error).message}`);
            await this.redis.del(cacheKey).catch(() => {});
          }
        }
      } catch (redisErr) {
        this.logger.warn(`Redis GET failed for key "${cacheKey}": ${(redisErr as Error).message}`);
      }
    }

    this.logger.log(`[Cache MISS] Fetching fresh dashboard data for "${cleanTag}" (skipCache=${skipCache})`);
    const url = `${this.userSeederUrl}/dashboard?userTagId=${encodeURIComponent(cleanTag)}`;

    let response: Response | null = null;
    try {
      response = await fetch(url, {
        headers: {
          'X-Seeder-Key': this.userSeederKey,
          'X-Seeder-Caller': 'dashboard',
        },
        signal: AbortSignal.timeout(3000),
      });
    } catch (fetchErr) {
      this.logger.warn(
        `Failed to reach UserSeeder at ${this.userSeederUrl} for "${cleanTag}": ${(fetchErr as Error).message}`,
      );
      return this.serveStaleOrEmpty(cacheKey);
    }

    if (!response || !response.ok) {
      this.logger.warn(
        `UserSeeder returned non-OK status ${response?.status ?? 'none'} for "${cleanTag}"`,
      );
      return this.serveStaleOrEmpty(cacheKey);
    }

    let rawJson: unknown;
    try {
      rawJson = await response.json();
    } catch (jsonErr) {
      this.logger.error(`UserSeeder returned invalid JSON for "${cleanTag}": ${(jsonErr as Error).message}`);
      return this.serveStaleOrEmpty(cacheKey);
    }

    const payload = sanitizeDashboardPayload(rawJson);
    payload.cached = false;

    try {
      await this.redis.set(cacheKey, JSON.stringify(payload), this.defaultTtlSeconds);
      this.logger.log(`[Cache SET] Stored dashboard for "${cleanTag}" (TTL: ${this.defaultTtlSeconds}s)`);
    } catch (setErr) {
      this.logger.warn(`Redis SET failed for "${cacheKey}": ${(setErr as Error).message}`);
    }

    return payload;
  }

  private async serveStaleOrEmpty(cacheKey: string): Promise<DashboardPayload> {
    try {
      const stale = await this.redis.get(cacheKey);
      if (stale) {
        const parsed = JSON.parse(stale) as DashboardPayload;
        parsed.cached = true;
        this.logger.log(`[Cache STALE] Serving emergency cached data for "${cacheKey}"`);
        return parsed;
      }
    } catch {
    }
    return emptyDashboardPayload();
  }

  async invalidateCache(rawTag: string): Promise<void> {
    const cleanTag = (rawTag || '').trim();
    if (!cleanTag) return;

    const cacheKey = `dashboard:${cleanTag}`;
    this.logger.log(`[Cache INVALIDATE] Clearing dashboard cache for "${cleanTag}"`);
    try {
      await this.redis.del(cacheKey);
    } catch (err) {
      this.logger.warn(`Redis DEL failed for "${cacheKey}": ${(err as Error).message}`);
    }
  }
}
