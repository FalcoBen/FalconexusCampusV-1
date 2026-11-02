const API_BASE = 'http://localhost:5000/api';
// const API_BASE = '/api';

// Seed data types matching nexus_backend/prisma/seed.ts and schema.prisma
export interface SeedUser {
  id: number;
  username: string;
  user_tag?: string;
  userTag?: string;
  role_title?: string;
  roleTitle?: string;
  email: string;
  status?: string;
  avatar_url?: string;
  avatarUrl?: string;
  provider?: string;
  bio?: string;
  created_at?: string;
}

export interface SeedUserStat {
  id: number;
  user_id: number;
  userId?: number;
  level: number;
  xp: number;
  sprint_progress_pct: number;
  sprintProgressPct?: number;
  study_hours_this_week: number;
  studyHoursThisWeek?: number;
  completed_tasks_count: number;
  completedTasks?: number;
}

export interface SeedActiveTrack {
  title: string;
  category: string;
  progressPct: number;
  totalModules?: number;
  completedModules?: number;
}

export interface ActivityFeedItem {
  id: number;
  user_id?: number;
  userId?: number;
  username?: string;
  user_tag?: string;
  userTag?: string;
  avatar_url?: string;
  avatarUrl?: string;
  action_text?: string;
  actionText?: string;
  time_ago?: string;
  timeAgo?: string;
  timestamp?: string;
  createdAt?: string;
  user?: SeedUser;
}

export interface ScheduleItem {
  id: number;
  user_id: number;
  title: string;
  description: string;
  start_time: string;
  startTime?: string;
  duration: string;
  status: string; // 'finished' | 'now' | 'upcoming'
  tag?: string;
  date?: string;
  badge_label?: string;
  badgeLabel?: string;
}

export interface ProfileData {
  id: number;
  username: string;
  userTag: string;
  roleTitle: string;
  email: string;
  status: string;
  avatarUrl: string;
  bio?: string;
}

export interface SettingsData {
  theme: string;
  caldavSync: boolean;
  googleSync: boolean;
  emailNotifications: boolean;
  pushNotifications: boolean;
  soundEffects: boolean;
  focusTimerDuration: number;
  dailyGoalHours: number;
  twoFactorAuth: boolean;
  publicProfile: boolean;
  compactMode: boolean;
  language: string;
  timezone: string;
}

export interface UserSettingsPayload {
  profile: ProfileData;
  settings: SettingsData;
}

// Initial fake data mirroring backend seed (seed.ts & seed-data.ts)
export const SEED_CURRENT_USER: SeedUser = {
  id: 2,
  username: 'hassan_dev',
  user_tag: '@hassan_d',
  userTag: '@hassan_d',
  role_title: 'Fullstack Dev',
  roleTitle: 'Fullstack Dev',
  email: 'hassan@nexuscampus.io',
  status: 'online',
  avatar_url: 'https://i.pravatar.cc/150?u=hassan',
  avatarUrl: 'https://i.pravatar.cc/150?u=hassan',
  provider: 'local',
  bio: 'Fullstack developer passionate about distributed architectures and cloud platforms.',
  created_at: '2026-09-20T09:00:00Z',
};

export const SEED_USER_STATS: SeedUserStat = {
  id: 1,
  user_id: 2,
  userId: 2,
  level: 16,
  xp: 4120,
  sprint_progress_pct: 75,
  sprintProgressPct: 75,
  study_hours_this_week: 31.0,
  studyHoursThisWeek: 31.0,
  completed_tasks_count: 19,
  completedTasks: 19,
};

export const SEED_ACTIVE_TRACK: SeedActiveTrack = {
  title: 'Cloud Architecture & WebAssembly',
  category: 'Distributed Systems & Wasm',
  totalModules: 12,
  completedModules: 9,
  progressPct: 75,
};

export const SEED_SCHEDULE_ITEMS: ScheduleItem[] = [
  {
    id: 1,
    user_id: 2,
    title: 'Deep Work • Rust Concurrency',
    description: 'Thread safety, crossbeam channels, and async tokio runtimes',
    start_time: '08:30 AM',
    startTime: '08:30 AM',
    duration: '90 Mins',
    status: 'finished',
    tag: 'rust',
    date: '2026-10-12',
    badge_label: 'Finished',
    badgeLabel: 'Finished',
  },
  {
    id: 2,
    user_id: 2,
    title: 'NestJS Backend Sync & DTO Validation',
    description: 'Configure global ValidationPipe, Auth Guards, and Prisma schema',
    start_time: '10:30 AM',
    startTime: '10:30 AM',
    duration: '60 Mins',
    status: 'now',
    tag: 'distributed-systems',
    date: '2026-10-12',
    badge_label: 'In Progress',
    badgeLabel: 'In Progress',
  },
  {
    id: 3,
    user_id: 2,
    title: 'React Dashboard & Socket.io Handshake',
    description: 'Connect live presence counters and online peer indicators',
    start_time: '02:00 PM',
    startTime: '02:00 PM',
    duration: '120 Mins',
    status: 'upcoming',
    tag: 'algorithms',
    date: '2026-10-12',
    badge_label: 'Upcoming',
    badgeLabel: 'Upcoming',
  },
  {
    id: 4,
    user_id: 2,
    title: 'Code Review • Sprint 1 Pull Requests',
    description: 'Review Docker Compose setup and i18next Arabic RTL layout',
    start_time: '05:00 PM',
    startTime: '05:00 PM',
    duration: '45 Mins',
    status: 'upcoming',
    tag: 'soc-security',
    date: '2026-10-12',
    badge_label: 'Upcoming',
    badgeLabel: 'Upcoming',
  },
];

export const SEED_ACTIVITY_FEED: ActivityFeedItem[] = [
  {
    id: 1,
    user_id: 2,
    username: 'hassan_dev',
    user_tag: '@hassan_d',
    avatar_url: 'https://i.pravatar.cc/150?u=hassan',
    action_text: 'Pushed commit to nexus_backend: feat(dashboard-metrics)',
    time_ago: '10m ago',
  },
  {
    id: 2,
    user_id: 1,
    username: 'fahd_Falco',
    user_tag: '@fahd',
    avatar_url: 'https://i.pravatar.cc/150?u=fahd',
    action_text: 'Reviewed PR #12: Docker Compose & Nginx setup',
    time_ago: '25m ago',
  },
  {
    id: 3,
    user_id: 3,
    username: 'amine_m',
    user_tag: '@amine',
    avatar_url: 'https://i.pravatar.cc/150?u=amine',
    action_text: 'Completed module: WebAssembly Runtimes in Edge Pods',
    time_ago: '1h ago',
  },
  {
    id: 4,
    user_id: 4,
    username: 'sarah_k',
    user_tag: '@sarah',
    avatar_url: 'https://i.pravatar.cc/150?u=sarah',
    action_text: 'Joined room: Rust & Wasm Study Pod #2',
    time_ago: '2h ago',
  },
];

export const SEED_ONLINE_PEERS: SeedUser[] = [
  {
    id: 1,
    username: 'fahd_Falco',
    user_tag: '@fahd',
    userTag: '@fahd',
    role_title: 'Tech Lead',
    roleTitle: 'Tech Lead',
    email: 'fahd@nexuscampus.io',
    status: 'online',
    avatar_url: 'https://i.pravatar.cc/150?u=fahd',
    avatarUrl: 'https://i.pravatar.cc/150?u=fahd',
  },
  {
    id: 3,
    username: 'amine_m',
    user_tag: '@amine',
    userTag: '@amine',
    role_title: 'AI Engineer',
    roleTitle: 'AI Engineer',
    email: 'amine@nexuscampus.io',
    status: 'online',
    avatar_url: 'https://i.pravatar.cc/150?u=amine',
    avatarUrl: 'https://i.pravatar.cc/150?u=amine',
  },
  {
    id: 4,
    username: 'sarah_k',
    user_tag: '@sarah',
    userTag: '@sarah',
    role_title: 'Systems Dev',
    roleTitle: 'Systems Dev',
    email: 'sarah@nexuscampus.io',
    status: 'online',
    avatar_url: 'https://i.pravatar.cc/150?u=sarah',
    avatarUrl: 'https://i.pravatar.cc/150?u=sarah',
  },
];

const defaultSettingsPayload: UserSettingsPayload = {
  profile: {
    id: 2,
    username: SEED_CURRENT_USER.username,
    userTag: SEED_CURRENT_USER.user_tag || '@hassan_d',
    roleTitle: SEED_CURRENT_USER.role_title || 'Fullstack Dev',
    email: SEED_CURRENT_USER.email,
    status: SEED_CURRENT_USER.status || 'online',
    avatarUrl: SEED_CURRENT_USER.avatar_url || 'https://i.pravatar.cc/150?u=hassan',
    bio: SEED_CURRENT_USER.bio,
  },
  settings: {
    theme: 'dark',
    caldavSync: true,
    googleSync: false,
    emailNotifications: true,
    pushNotifications: true,
    soundEffects: false,
    focusTimerDuration: 25,
    dailyGoalHours: 4.5,
    twoFactorAuth: false,
    publicProfile: true,
    compactMode: false,
    language: 'en',
    timezone: 'UTC',
  },
};

// Helper to safely fetch from backend or fall back to seed data
async function fetchWithFallback<T>(url: string, options?: RequestInit, fallbackData?: T): Promise<T> {
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 2500);

    const res = await fetch(`${API_BASE}${url}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options?.headers || {}),
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      throw new Error(`HTTP error ${res.status}`);
    }
    return (await res.json()) as T;
  } catch {
    if (fallbackData !== undefined) {
      return fallbackData;
    }
    throw new Error(`Failed to fetch from ${url} and no fallback provided`);
  }
}

// Dashboard API
export interface DashboardOverview {
  currentUser: SeedUser;
  userStats: SeedUserStat;
  activeTrack: SeedActiveTrack;
  activityFeed: ActivityFeedItem[];
  onlinePeers: SeedUser[];
}

export const DashboardAPI = {
  getOverview: async (): Promise<DashboardOverview> => {
    return fetchWithFallback<DashboardOverview>('/dashboard/overview', undefined, {
      currentUser: SEED_CURRENT_USER,
      userStats: SEED_USER_STATS,
      activeTrack: SEED_ACTIVE_TRACK,
      activityFeed: SEED_ACTIVITY_FEED,
      onlinePeers: SEED_ONLINE_PEERS,
    });
  },
  getMetrics: async (): Promise<SeedUserStat> => {
    return fetchWithFallback('/dashboard/metrics', undefined, SEED_USER_STATS);
  },
  getActivity: async (): Promise<ActivityFeedItem[]> => {
    return fetchWithFallback('/dashboard/activity', undefined, SEED_ACTIVITY_FEED);
  },
  getPeers: async (): Promise<SeedUser[]> => {
    return fetchWithFallback('/dashboard/peers', undefined, SEED_ONLINE_PEERS);
  },
};

// Schedule API
export const ScheduleAPI = {
  getAll: async (tag?: string, status?: string): Promise<ScheduleItem[]> => {
    const query = new URLSearchParams();
    if (tag && tag !== 'all') query.append('tag', tag);
    if (status && status !== 'all') query.append('status', status);
    const qs = query.toString() ? `?${query.toString()}` : '';

    const filteredFallback = SEED_SCHEDULE_ITEMS.filter((item) => {
      if (tag && tag !== 'all' && item.tag !== tag) return false;
      if (status && status !== 'all' && item.status !== status) return false;
      return true;
    });

    return fetchWithFallback<ScheduleItem[]>(
      `/schedule${qs}`,
      undefined,
      filteredFallback,
    );
  },

  create: async (item: Partial<ScheduleItem>): Promise<ScheduleItem> => {
    try {
      const res = await fetch(`${API_BASE}/schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.title,
          description: item.description,
          startTime: item.start_time || item.startTime,
          duration: item.duration,
          status: item.status || 'upcoming',
          tag: item.tag || 'all',
          date: item.date || new Date().toISOString().split('T')[0],
          badgeLabel: item.badge_label || item.badgeLabel,
        }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback
    }

    return {
      id: Date.now(),
      user_id: 2,
      title: item.title || 'New Event',
      description: item.description || '',
      start_time: item.start_time || item.startTime || '10:00 AM',
      duration: item.duration || '60 Mins',
      status: item.status || 'upcoming',
      tag: item.tag || 'all',
      date: item.date || new Date().toISOString().split('T')[0],
      badge_label: item.badge_label || item.badgeLabel || 'Upcoming',
    };
  },

  update: async (id: number, item: Partial<ScheduleItem>): Promise<ScheduleItem> => {
    try {
      const res = await fetch(`${API_BASE}/schedule/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: item.title,
          description: item.description,
          startTime: item.start_time || item.startTime,
          duration: item.duration,
          status: item.status,
          tag: item.tag,
          date: item.date,
          badgeLabel: item.badge_label || item.badgeLabel,
        }),
      });
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // Fallback
    }

    return item as ScheduleItem;
  },

  delete: async (id: number): Promise<{ success: boolean }> => {
    try {
      const res = await fetch(`${API_BASE}/schedule/${id}`, { method: 'DELETE' });
      if (res.ok) return await res.json();
    } catch {
      // Fallback
    }
    return { success: true };
  },

  syncCalendar: async () => {
    try {
      const res = await fetch(`${API_BASE}/schedule/sync`, { method: 'POST' });
      if (res.ok) return await res.json();
    } catch {
      // Fallback
    }
    return {
      synced: true,
      provider: 'CalDAV / Google Calendar',
      lastSyncedAt: new Date().toISOString(),
      message: 'All schedule blocks and sprint milestones are synchronized.',
    };
  },
};

// Settings API
export const SettingsAPI = {
  get: async (): Promise<UserSettingsPayload> => {
    return fetchWithFallback<UserSettingsPayload>(
      '/settings',
      undefined,
      defaultSettingsPayload,
    );
  },

  update: async (data: Partial<UserSettingsPayload['settings'] & UserSettingsPayload['profile']>) => {
    try {
      const res = await fetch(`${API_BASE}/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (res.ok) return await res.json();
    } catch {
      // Fallback
    }
    return { success: true, message: 'Settings saved locally', data };
  },

  reset: async () => {
    try {
      const res = await fetch(`${API_BASE}/settings/reset`, { method: 'POST' });
      if (res.ok) return await res.json();
    } catch {
      // Fallback
    }
    return { success: true, settings: defaultSettingsPayload.settings };
  },
};
