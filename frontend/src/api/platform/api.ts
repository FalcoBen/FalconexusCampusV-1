const SCHEDULE_API_URL = '/api/schedule';

const API_BASE = '/api/settings';
export interface PlatformUser {
  id: string;
  userTagId: string;
  username: string;
  email: string;
  role: string;
  avatarUrl: string | null;
}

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
  id: string | number;
  user_id?: string | number;
  userId?: string;
  name?: string;
  title: string;
  description: string;
  start_time: string;
  startTime?: string;
  duration: number;
  status: string;
  date?: string;
  badge_label?: string;
  badgeLabel?: string;
}

export interface ScheduleImportRowError {
  row: number;
  field: string;
  message: string;
}

export interface ScheduleImportResult {
  dryRun: boolean;
  total: number;
  valid?: number;
  created?: number;
  duplicates: number;
  errors: ScheduleImportRowError[];
  preview?: Array<{
    name: string;
    date: string;
    startTime: string;
    duration: string;
    tag?: string;
  }>;
}

export interface ProfileData {
  id: number;
  username: string;
  userTag: string;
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

export const SEED_CURRENT_USER: SeedUser = {
  id: 0,
  username: '',
  user_tag: '',
  userTag: '',
  role_title: '',
  roleTitle: '',
  email: '',
  status: 'online',
  avatar_url: '',
  avatarUrl: '',
  provider: 'local',
  bio: '',
  created_at: '',
};

export interface DashboardPayload {
  profile: {
    username: string;
    email: string;
    avatarUrl: string;
    currentActivity: string;
    status: string;
  };
  schedules: ScheduleItem[];
  notes: any[];
  peers: any[];
  friendRequests: any[];
  metrics: {
    totalTasks: number;
    completedTasks: number;
    upcomingTasks: number;
    totalNotes: number;
    peersCount: number;
    roomsCount?: number;
  };
  cached?: boolean;
}

export const DashboardAPI = {
  get: async (userTagId?: string, fresh = false): Promise<DashboardPayload | null> => {
    const activeTag = userTagId || '';
    const url = fresh ? `/api/dashboard?fresh=true&_t=${Date.now()}` : '/api/dashboard';
    const res = await fetch(url, {
      headers: activeTag ? { 'x-user-tag': activeTag } : {},
      cache: fresh ? 'no-store' : 'default',
    });

    if (!res.ok) {
      throw new Error(`Dashboard API error: ${res.status}`);
    }

    return (await res.json()) as DashboardPayload;
  },
  invalidate: async (userTagId?: string): Promise<void> => {
    const activeTag = userTagId || '';
    try {
      await fetch('/api/dashboard/cache/invalidate', {
        method: 'POST',
        headers: activeTag ? { 'x-user-tag': activeTag } : {},
      });
    } catch {
    }
  },
};

export const ScheduleAPI = {
  getAll: async (userTagId?: string): Promise<ScheduleItem[]> => {
    const res = await fetch(SCHEDULE_API_URL, {
      headers: userTagId ? { 'x-user-tag': userTagId } : {},
    });

    if (!res.ok) {
      throw new Error(`Could not load schedule (${res.status})`);
    }

    return await res.json();
  },

  create: async (
    item: Partial<ScheduleItem> & { userTagId?: string },
    userTagIdParam?: string,
  ): Promise<ScheduleItem> => {
    const userTagId = userTagIdParam || item.userTagId || '';

    const rawTime = (item.start_time || item.startTime || '10:00').trim();
    const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})$/);
    const cleanStartTime = timeMatch
      ? `${String(parseInt(timeMatch[1], 10)).padStart(2, '0')}:${timeMatch[2]}`
      : rawTime;

    const cleanDuration = Number(item.duration) > 0 ? Math.round(Number(item.duration)) : 60;

    const rawDate = item.date?.trim();
    let cleanDate = new Date().toISOString().split('T')[0];
    if (rawDate && !/^0+[\/\-]0+[\/\-]0+$/.test(rawDate)) {
      const parsed = new Date(rawDate);
      if (Number.isFinite(parsed.getTime()) && parsed.getFullYear() >= 1970 && parsed.getFullYear() <= 2100) {
        cleanDate = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
      }
    }

    const res = await fetch(SCHEDULE_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-user-tag': userTagId,
      },
      body: JSON.stringify({
        title: item.title || item.name || 'New Task',
        description: item.description || '',
        date: cleanDate,
        startTime: cleanStartTime,
        duration: cleanDuration,
        status: item.status || 'upcoming',
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const rawMessage = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
      throw new Error(rawMessage || `Failed to save task: ${res.statusText}`);
    }

    return await res.json();
  },

  update: async (
    id: string | number,
    item: Partial<ScheduleItem>,
    userTagId?: string,
  ): Promise<ScheduleItem> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (userTagId) {
      headers['x-user-tag'] = userTagId;
    }

    const rawTime = (item.start_time || item.startTime)?.trim();
    let cleanStartTime = rawTime;
    if (rawTime) {
      const timeMatch = rawTime.match(/^(\d{1,2}):(\d{2})$/);
      if (timeMatch) {
        cleanStartTime = `${String(parseInt(timeMatch[1], 10)).padStart(2, '0')}:${timeMatch[2]}`;
      }
    }

    const cleanDuration =
      item.duration !== undefined && Number(item.duration) > 0
        ? Math.round(Number(item.duration))
        : undefined;

    let cleanDate = item.date;
    if (item.date !== undefined) {
      const rawDate = item.date.trim();
      if (!rawDate || /^0+[\/\-]0+[\/\-]0+$/.test(rawDate)) {
        cleanDate = new Date().toISOString().split('T')[0];
      } else {
        const parsed = new Date(rawDate);
        if (Number.isFinite(parsed.getTime()) && parsed.getFullYear() >= 1970 && parsed.getFullYear() <= 2100) {
          cleanDate = rawDate.includes('T') ? rawDate.split('T')[0] : rawDate;
        } else {
          cleanDate = new Date().toISOString().split('T')[0];
        }
      }
    }

    const res = await fetch(`${SCHEDULE_API_URL}/${id}`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({
        title: item.title || item.name,
        description: item.description,
        date: cleanDate,
        startTime: cleanStartTime,
        ...(cleanDuration !== undefined ? { duration: cleanDuration } : {}),
        status: item.status,
      }),
    });

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const rawMessage = Array.isArray(body?.message) ? body.message.join(', ') : body?.message;
      throw new Error(rawMessage || `Failed to update task: ${res.statusText}`);
    }

    return await res.json();
  },

  delete: async (
    id: string | number,
    userTagId?: string,
  ): Promise<{ success: boolean }> => {
    const headers: Record<string, string> = {};
    if (userTagId) {
      headers['x-user-tag'] = userTagId;
    }

    const res = await fetch(`${SCHEDULE_API_URL}/${id}`, {
      method: 'DELETE',
      headers,
    });

    if (!res.ok) {
      throw new Error(`Failed to delete task: ${res.statusText}`);
    }

    return await res.json();
  },

  exportSchedules: async (
    format: 'json' | 'csv',
    userTagId?: string,
  ): Promise<ScheduleItem[] | string> => {
    const headers: Record<string, string> = {};
    if (userTagId) headers['x-user-tag'] = userTagId;
    const res = await fetch(`${SCHEDULE_API_URL}/export?format=${format}`, { headers });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    if (format === 'csv') {
      const text = await res.text();
      downloadBlob(text, 'schedules.csv', 'text/csv;charset=utf-8');
      return text;
    }
    const rows = (await res.json()) as ScheduleItem[];
    downloadBlob(JSON.stringify(rows, null, 2), 'schedules.json', 'application/json');
    return rows;
  },

  importSchedules: async (
    payload: { format: 'json' | 'csv'; data: unknown; dryRun?: boolean },
    userTagId?: string,
  ): Promise<ScheduleImportResult> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (userTagId) headers['x-user-tag'] = userTagId;
    const res = await fetch(`${SCHEDULE_API_URL}/import`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const message =
        typeof body?.message === 'string' ? body.message : `Import failed (${res.status})`;
      throw new Error(message);
    }
    return body as ScheduleImportResult;
  },

  bulkDelete: async (
    ids: Array<string | number>,
    userTagId?: string,
  ): Promise<{ requested: number; deleted: number }> => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (userTagId) headers['x-user-tag'] = userTagId;
    const res = await fetch(`${SCHEDULE_API_URL}/bulk`, {
      method: 'DELETE',
      headers,
      body: JSON.stringify({ ids: ids.map(String) }),
    });
    if (!res.ok) throw new Error(`Bulk delete failed (${res.status})`);
    return res.json();
  },
};

function downloadBlob(content: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export const SettingsAPI = {
  get: async (userTagId?: string): Promise<UserSettingsPayload> => {
    const res = await fetch(API_BASE, {
      headers: userTagId ? { 'x-user-tag': userTagId } : {},
    });
    if (!res.ok) {
      throw new Error(`Could not load settings (${res.status})`);
    }
    return (await res.json()) as UserSettingsPayload;
  },

  update: async (
    data: Partial<UserSettingsPayload['settings'] & UserSettingsPayload['profile']>,
    userTagId?: string,
  ) => {
    const activeTag = userTagId || (data as any)?.userTag || (data as any)?.userTagId || '';
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (activeTag) {
      headers['x-user-tag'] = activeTag;
    }

    const res = await fetch(API_BASE, {
      method: 'PUT',
      headers,
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        message?: string | string[];
      };
      const message =
        typeof body.message === 'string'
          ? body.message
          : Array.isArray(body.message)
            ? body.message.join(', ')
            : `Could not save settings (${res.status})`;
      throw new Error(message);
    }
    return await res.json();
  },
};
