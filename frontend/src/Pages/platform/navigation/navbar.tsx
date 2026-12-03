import { useState, useEffect, useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { SettingsAPI, DashboardAPI, SEED_CURRENT_USER, type ScheduleItem } from '../../../api/platform/api';
import { useAuth } from '../../../context/auth/AuthContext';
import { applyDynamicStatus } from '../schedulePage/schedule/scheduleUtils';
import { applyTheme, getStoredTheme } from '../../../theme';
import { ThemeToggle } from '../../../theme/ThemeToggle';

interface SearchItem {
    title: string;
    path: string;
    icon: string;
    category: string;
}

const SEARCH_TARGETS: SearchItem[] = [
    { title: 'Dashboard Overview', path: '/', icon: 'dashboard', category: 'Navigation' },
    { title: 'Schedule & Tasks', path: '/schedule', icon: 'calendar_month', category: 'Planner' },
    { title: 'Notes & AI Studio', path: '/notes', icon: 'edit_note', category: 'Workspace' },
    { title: 'Live Study Rooms', path: '/live-study-rooms', icon: 'meeting_room', category: 'Social' },
    { title: 'AI Learning Roadmap', path: '/ai-roadmap', icon: 'alt_route', category: 'Learning' },
    { title: 'Account Settings', path: '/settings', icon: 'settings', category: 'Preferences' },
    { title: 'Privacy & Data', path: '/privacy-and-data', icon: 'privacy_tip', category: 'Preferences' },
    { title: 'Help & Documentation', path: '/help-and-documentation', icon: 'help', category: 'Support' },
];

function SearchBar() {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [query, setQuery] = useState('');
    const [isOpen, setIsOpen] = useState(false);
    const searchRef = useRef<HTMLDivElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (searchRef.current && !searchRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const filtered = query.trim()
        ? SEARCH_TARGETS.filter((item) =>
            item.title.toLowerCase().includes(query.toLowerCase()) ||
            item.category.toLowerCase().includes(query.toLowerCase())
        )
        : SEARCH_TARGETS;

    const handleSelect = (path: string) => {
        setIsOpen(false);
        setQuery('');
        navigate(path);
    };

    return (
        <div ref={searchRef} className="relative flex-1 max-w-2xl px-2 sm:px-space-md hidden md:block">
            <div className="relative flex items-center w-full">
                <span className="material-symbols-outlined absolute left-3 text-text-muted pointer-events-none text-headline-sm">
                    search
                </span>
                <input
                    ref={inputRef}
                    value={query}
                    onChange={(e) => {
                        setQuery(e.target.value);
                        setIsOpen(true);
                    }}
                    onFocus={() => setIsOpen(true)}
                    className="w-full h-10 pl-10 pr-3 rounded-lg border border-outline bg-bg-input text-on-surface placeholder:text-text-muted font-body-md text-body-md outline-none focus:border-primary focus:ring-2 focus:ring-primary-container transition-all"
                    placeholder={t('nav.searchPlaceholder', 'Search notes, classes, tasks...')}
                    type="text"
                />
            </div>

            {isOpen && (
                <div className="absolute top-12 left-space-md right-space-md bg-surface-container/95 backdrop-blur-xl border border-outline rounded-xl p-space-xs z-50 animate-fadeIn max-h-80 overflow-y-auto">
                    <div className="p-2 border-b border-outline flex items-center justify-between text-xs text-text-muted">
                        <span>Quick Navigation</span>
                        <span>{filtered.length} results</span>
                    </div>
                    {filtered.length === 0 ? (
                        <div className="p-4 text-center text-text-muted text-sm">
                            No matching pages found for "{query}"
                        </div>
                    ) : (
                        <div className="py-1">
                            {filtered.map((item) => (
                                <button
                                    key={item.path}
                                    onClick={() => handleSelect(item.path)}
                                    className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-surface-container-high text-left transition-colors cursor-pointer group"
                                    type="button"
                                >
                                    <div className="flex items-center gap-2.5">
                                        <span className="material-symbols-outlined text-primary text-xl group-hover:scale-110 transition-transform">
                                            {item.icon}
                                        </span>
                                        <span className="font-label-md text-label-md text-text-main group-hover:text-primary transition-colors">
                                            {item.title}
                                        </span>
                                    </div>
                                    <span className="font-code-sm text-code-sm text-text-muted bg-surface-container-lowest px-2 py-0.5 rounded">
                                        {item.category}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

type NotificationText = (t: ReturnType<typeof useTranslation>['t']) => string;

interface NotificationItem {
    id: string;
    title: NotificationText;
    desc: NotificationText;
    time: NotificationText;
    icon: string;
    read: boolean;
    urgent?: boolean;
    link?: string;
    timestamp?: number;
}

function NotificationDropdown() {
    const { t } = useTranslation();
    const { user } = useAuth();
    const navigate = useNavigate();
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const [notifications, setNotifications] = useState<NotificationItem[]>([]);
    const readIdsRef = useRef<Set<string>>(new Set());

    const userTagId = user?.userTagId;

    useEffect(() => {
        try {
            const saved = localStorage.getItem('nexus_read_notifications');
            if (saved) {
                readIdsRef.current = new Set(JSON.parse(saved));
            }
        } catch {
        }
    }, []);

    const rawDataRef = useRef<{ schedules: ScheduleItem[]; notes: any[]; friendRequests: any[]; roomsCount: number } | null>(null);

    const computeNotificationItems = (data: { schedules: ScheduleItem[]; notes: any[]; friendRequests: any[]; roomsCount: number }) => {
        const { schedules, notes, friendRequests, roomsCount } = data;
        const now = new Date();
        const items: NotificationItem[] = [];

        schedules.forEach((task) => {
            const dynamic = applyDynamicStatus(task, now);
            const taskTitle: NotificationText = (t) => task.title || task.name || t('notification.untitledTask');
            const startTime = task.startTime || task.start_time;

            if (dynamic.status === 'now') {
                const id = `task-now-${task.id}`;
                const isRead = readIdsRef.current.has(id);
                const notif: NotificationItem = {
                    id,
                    title: taskTitle,
                    desc: (t) => t('notification.taskNowDesc', {
                        title: taskTitle(t),
                        time: startTime || t('notification.now'),
                        duration: task.duration || t('notification.defaultDuration'),
                    }),
                    time: (t) => t('notification.happeningNow'),
                    icon: 'alarm',
                    read: isRead,
                    urgent: true,
                    link: '/schedule',
                    timestamp: Date.now(),
                };
                items.push(notif);
            }
        });

        schedules
            .filter((s) => s.status === 'finished')
            .slice(-3)
            .forEach((s) => {
                const id = `act-completed-${s.id}`;
                items.push({
                    id,
                    title: (t) => t('notification.taskCompleted'),
                    desc: (t) => t('notification.taskCompletedDesc', { title: s.title || s.name || t('notification.untitledTask') }),
                    time: (t) => s.startTime || s.start_time || t('notification.recent'),
                    icon: 'task_alt',
                    read: readIdsRef.current.has(id),
                    link: '/schedule',
                    timestamp: Date.now() - 3600000,
                });
            });

        schedules
            .filter((s) => s.status === 'upcoming')
            .slice(0, 4)
            .forEach((s) => {
                const id = `act-sched-${s.id}`;
                items.push({
                    id,
                    title: (t) => t('notification.taskScheduled'),
                    desc: (t) => t('notification.taskScheduledDesc', {
                        title: s.title || s.name || t('notification.untitledTask'),
                        time: s.startTime || s.start_time || t('notification.unspecifiedTime'),
                        date: s.date || t('notification.today'),
                    }),
                    time: (t) => s.startTime || s.start_time || t('notification.scheduled'),
                    icon: 'calendar_month',
                    read: readIdsRef.current.has(id),
                    link: '/schedule',
                    timestamp: Date.now() - 1800000,
                });
            });

        const realNotes = notes.filter((n: any) => n.type === 'note' || !n.type);
        const totalNotes = realNotes.length;
        realNotes.forEach((n: any, idx: number) => {
            const id = `act-note-${n.id || n.name || idx}`;
            const dateVal = n.updatedAt || n.createdAt;
            const parsedTime = dateVal ? new Date(dateVal).getTime() : NaN;
            const reverseRank = (totalNotes - 1) - idx;
            const noteTimestamp = Number.isFinite(parsedTime)
                ? parsedTime
                : Date.now() - reverseRank * 1000;

            items.push({
                id,
                title: (t) => t('notification.noteCreated'),
                desc: (t) => t('notification.noteCreatedDesc', { title: n.name || t('notification.untitledNote') }),
                time: (t) => reverseRank === 0 ? t('notification.justNow') : t('notification.recent'),
                icon: 'menu_book',
                read: readIdsRef.current.has(id),
                link: '/notes',
                timestamp: noteTimestamp,
            });
        });
        const totalfriendreq = friendRequests.length;

        friendRequests.forEach((elem, idx: number) => {
            const id = `act-friend-${elem.requestId || elem.id || idx}`;
            const isRead = readIdsRef.current.has(id);
            const reverseRank = (totalfriendreq - 1) - idx;
            const dateVal = elem.createdAt;
            const parsedTime = dateVal ? new Date(dateVal).getTime() : NaN;
            const reqTimestamp = Number.isFinite(parsedTime)
                ? parsedTime
                : Date.now() - reverseRank * 1000;

            const notif: NotificationItem = {
                id,
                title: (t) => t('notification.friendreq'),
                desc: (t) => t('notification.friendReqDesc', { title: elem.fromUsername || t('notification.untitledFriendReq') }),
                time: (t) => reverseRank === 0 ? t('notification.justNow') : t('notification.recent'),
                icon: 'person_add',
                read: isRead,
                link: '/live-study-rooms',
                timestamp: reqTimestamp,
            };
            items.push(notif);
        });

        if (roomsCount > 0) {
            const id = `act-rooms-${roomsCount}`;
            items.push({
                id,
                title: (t) => t('notification.liveRooms'),
                desc: (t) => t('notification.liveRoomsDesc', { count: roomsCount }),
                time: (t) => t('chat.connection.live'),
                icon: 'meeting_room',
                read: readIdsRef.current.has(id),
                link: '/live-study-rooms',
                timestamp: Date.now() - 10000000,
            });
        }

        items.sort((a, b) => {
            if (a.urgent && !b.urgent) return -1;
            if (!a.urgent && b.urgent) return 1;
            if (!a.read && b.read) return -1;
            if (a.read && !b.read) return 1;
            return (b.timestamp || 0) - (a.timestamp || 0);
        });

        setNotifications(items);
    };

    const syncNotifications = async (fresh = true) => {
        if (!userTagId) return;

        try {
            const dashboard = await DashboardAPI.get(userTagId, fresh);
            if (!dashboard) return;
            const data = {
                schedules: Array.isArray(dashboard.schedules) ? dashboard.schedules : [],
                notes: Array.isArray(dashboard.notes) ? dashboard.notes : [],
                friendRequests: Array.isArray(dashboard.friendRequests) ? dashboard.friendRequests : [],
                roomsCount: dashboard.metrics?.roomsCount ?? 0,
            };
            rawDataRef.current = data;
            computeNotificationItems(data);
        } catch {}
    };

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    useEffect(() => {
        if (!userTagId) return;

        syncNotifications();

        const interval = setInterval(() => {
            if (!document.hidden) {
                syncNotifications();
            }
        }, 3000);

        const handleActivityEvent = () => {
            syncNotifications();
        };

        const handleFocus = () => {
            syncNotifications();
        };

        window.addEventListener('nexus:schedule-updated', handleActivityEvent);
        window.addEventListener('nexus:activity-updated', handleActivityEvent);
        window.addEventListener('focus', handleFocus);

        return () => {
            clearInterval(interval);
            window.removeEventListener('nexus:schedule-updated', handleActivityEvent);
            window.removeEventListener('nexus:activity-updated', handleActivityEvent);
            window.removeEventListener('focus', handleFocus);
        };
    }, [userTagId]);

    const markAsRead = (id: string) => {
        setNotifications((prev) =>
            prev.map((n) => (n.id === id ? { ...n, read: true } : n))
        );
        readIdsRef.current.add(id);
        try {
            localStorage.setItem(
                'nexus_read_notifications',
                JSON.stringify(Array.from(readIdsRef.current))
            );
        } catch {
        }
    };

    const markAllRead = () => {
        setNotifications((prev) =>
            prev.map((n) => {
                readIdsRef.current.add(n.id);
                return { ...n, read: true };
            })
        );
        try {
            localStorage.setItem(
                'nexus_read_notifications',
                JSON.stringify(Array.from(readIdsRef.current))
            );
        } catch {
        }
    };

    const handleNotificationClick = (item: NotificationItem) => {
        markAsRead(item.id);
        if (item.link) {
            navigate(item.link);
            setIsOpen(false);
        }
    };

    const unreadCount = notifications.filter((n) => !n.read).length;
    const hasUrgent = notifications.some((n) => n.urgent && !n.read);

    return (
        <div ref={dropdownRef} className="relative">
            <button
                onClick={() => setIsOpen(!isOpen)}
                className="relative p-2 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors cursor-pointer"
                title={t('nav.notifications', 'Notifications')}
                type="button"
            >
                <span className="material-symbols-outlined text-headline-sm">
                    {hasUrgent ? 'notifications_active' : 'notifications'}
                </span>
                {unreadCount > 0 && (
                    <span className="absolute top-1.5 right-1.5 inline-flex h-2.5 w-2.5 rounded-full bg-secondary" />
                )}
            </button>

                {isOpen && (
                    <div className="absolute right-0 rtl:right-auto rtl:left-0 top-12 w-80 sm:w-96 bg-surface-container/95 backdrop-blur-xl border border-outline rounded-xl p-space-sm z-50 animate-fadeIn">
                        <div className="flex items-center justify-between pb-2 border-b border-outline">
                            <div className="flex items-center gap-1.5">
                                <h3 className="font-headline-sm text-headline-sm text-text-main">{t('nav.notifications', 'Notifications')}</h3>
                                {unreadCount > 0 && (
                                    <span className="px-2 py-0.5 rounded-full bg-secondary/15 text-secondary font-code-sm text-code-sm">
                                        {t('notification.unreadCount', { count: unreadCount })}
                                    </span>
                                )}
                            </div>
                            {unreadCount > 0 && (
                                <button
                                    onClick={markAllRead}
                                    className="font-label-sm text-label-sm text-primary hover:underline cursor-pointer"
                                    type="button"
                                >
                                    {t('nav.markAllRead', 'Mark all as read')}
                                </button>
                            )}
                        </div>

                        <div className="py-2 flex flex-col gap-1.5 max-h-80 overflow-y-auto">
                            {notifications.length === 0 ? (
                                <div className="py-6 text-center text-text-muted">
                                    <span className="material-symbols-outlined text-3xl opacity-40 block mb-1">
                                        notifications_none
                                    </span>
                                    <p className="font-body-sm text-xs">{t('nav.noNotifications', 'No notifications right now')}</p>
                                </div>
                            ) : (
                                notifications.map((item) => (
                                    <div
                                        key={item.id}
                                        onClick={() => handleNotificationClick(item)}
                                        className={`p-2.5 rounded-lg flex items-start gap-3 transition-colors cursor-pointer hover:bg-surface-container-highest/80 ${item.urgent
                                                ? 'bg-secondary/15 border-l-4 border-secondary'
                                                : item.read
                                                    ? 'bg-surface-container-lowest/40 opacity-70'
                                                    : 'bg-surface-container-high/60 border-l-2 border-primary'
                                            }`}
                                    >
                                        <div
                                            className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${item.urgent
                                                    ? 'bg-secondary/20 text-secondary animate-pulse'
                                                    : 'bg-surface-container-highest text-primary'
                                                }`}
                                        >
                                            <span className="material-symbols-outlined text-xl">
                                                {item.icon}
                                            </span>
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center justify-between gap-1">
                                                <p className="font-label-md text-label-md text-text-main truncate font-medium flex items-center gap-1.5">
                                                    {item.id.startsWith('task-now-')
                                                        ? t('notification.taskNowTitle', { title: item.title(t) })
                                                        : item.title(t)}
                                                    {item.urgent && (
                                                        <span className="h-1.5 w-1.5 rounded-full bg-secondary"></span>
                                                    )}
                                                </p>
                                                <span className="font-code-sm text-code-sm text-text-muted shrink-0 text-[10px]">
                                                    {item.time(t)}
                                                </span>
                                            </div>
                                            <p className="font-body-sm text-body-sm text-text-muted text-xs line-clamp-2 mt-0.5">
                                                {item.desc(t)}
                                            </p>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                )}
            </div>
    );
}

const UserProfile = ({ userProf }: { userProf: { username: string; email: string; avatarUrl?: string | null; role?: string } }) => (
    <div className="flex items-center gap-space-sm pl-space-xs">
        <div className="relative">
            {userProf.avatarUrl ? (
                <img alt="Profile" className="w-8 h-8 rounded-full object-cover ring-1 ring-white/10" src={userProf.avatarUrl} />
            ) : (
                <span aria-label={userProf.username} className="w-8 h-8 rounded-full bg-primary-container text-on-primary-container flex items-center justify-center font-semibold text-sm">
                    {userProf.username ? userProf.username.slice(0, 1).toUpperCase() : 'U'}
                </span>
            )}
        </div>
        <div className="hidden md:flex flex-col">
            <span className="font-label-md text-label-md text-text-main leading-tight">{(userProf.username ?? '').slice(0, 10)}{(userProf.username ?? '').length > 10 ? '...' : ''}</span>
            <span className="font-label-sm text-label-sm text-text-muted">{userProf.email}</span>
        </div>
    </div>
);

function LanguageSelectorDropdown({ userTagId }: { userTagId?: string }) {
    const { i18n } = useTranslation();
    const [isOpen, setIsOpen] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);

    const languages = [
        { code: 'en', label: 'English', flag: '' },
        { code: 'fr', label: 'Français', flag: '' },
        { code: 'ar', label: 'العربية', flag: '' },
    ];

    const currentLang = languages.find(
        (l) => l.code === i18n.language || i18n.language?.startsWith(l.code)
    ) || languages[0];

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setIsOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleSelect = (code: string) => {
        void i18n.changeLanguage(code).catch(() => {});
        setIsOpen(false);

        if (userTagId) {
            void SettingsAPI.update({ language: code }, userTagId).catch(() => {});
        }
    };

    return (
        <div ref={dropdownRef} className="relative">
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                aria-label="Change language"
                className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors cursor-pointer"
                title={`Language: ${currentLang.label}`}
            >
                <span className="text-base shrink-0">{currentLang.flag}</span>
                <span className="hidden xl:inline font-label-md text-label-md">{currentLang.code.toUpperCase()}</span>
                <span className="material-symbols-outlined text-sm opacity-70">expand_more</span>
            </button>

            {isOpen && (
                <div className="absolute right-0 rtl:right-auto rtl:left-0 mt-2 w-36 rounded-xl bg-surface-container/95 backdrop-blur-xl border border-outline py-1 z-50 animate-fadeIn">
                    {languages.map((l) => {
                        const isSelected = currentLang.code === l.code;
                        return (
                            <button
                                key={l.code}
                                type="button"
                                onClick={() => handleSelect(l.code)}
                                className={`w-full flex items-center gap-2.5 px-3 py-2 text-left rtl:text-right text-xs transition-colors cursor-pointer ${isSelected
                                        ? 'bg-primary-container text-on-primary-container font-semibold'
                                        : 'text-text-muted hover:bg-surface-container-high hover:text-text-main'
                                    }`}
                            >
                                <span className="text-base">{l.flag}</span>
                                <span className="truncate">{l.label}</span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export function MyNavbar({
    onToggleSidebar,
    onToggleCopilot,
    isCopilotOpen = false,
    copilotControlsId = 'floating-copilot',
}: {
    onToggleSidebar?: () => void;
    onToggleCopilot?: () => void;
    isCopilotOpen?: boolean;
    copilotControlsId?: string;
} = {}) {
    const { t, i18n } = useTranslation();
    const { user, logout } = useAuth();
    const [profile, setProfile] = useState<{
        username: string;
        email: string;
        avatarUrl?: string | null;
    }>({
        username: user?.username || SEED_CURRENT_USER.username,
        email: user?.email || SEED_CURRENT_USER.email,
        avatarUrl: user?.avatarUrl || null,
    });

    useEffect(() => {
        let isMounted = true;
        const activeTag = user?.userTagId;
        DashboardAPI.get(activeTag)
            .then((res) => {
                if (!isMounted || !res?.profile) return;
                setProfile({
                    username: res.profile.username || user?.username || SEED_CURRENT_USER.username,
                    email: res.profile.email || user?.email || SEED_CURRENT_USER.email,
                    avatarUrl: res.profile.avatarUrl || user?.avatarUrl || null,
                });
            })
            .catch(() => { });
        SettingsAPI.get(activeTag)
            .then((res) => {
                if (!isMounted) return;
                if (res.settings?.theme && !getStoredTheme()) {
                    applyTheme(res.settings.theme);
                }
                if (res.settings?.language) {
                    void i18n.changeLanguage(res.settings.language).catch(() => {});
                }
            })
            .catch(() => {});
        return () => {
            isMounted = false;
        };
    }, [user]);

    useEffect(() => {
        const handleProfileUpdate = (event: Event) => {
            const customEvent = event as CustomEvent;
            if (customEvent.detail) {
                setProfile((prev) => ({
                    ...prev,
                    username: customEvent.detail.username || prev.username,
                    email: customEvent.detail.email !== undefined ? customEvent.detail.email : prev.email,
                    avatarUrl: customEvent.detail.avatarUrl !== undefined ? (customEvent.detail.avatarUrl || null) : prev.avatarUrl,
                }));
            }
        };

        window.addEventListener('nexus:profile-updated', handleProfileUpdate);
        return () => {
            window.removeEventListener('nexus:profile-updated', handleProfileUpdate);
        };
    }, []);

    const userProf = {
        username: profile.username,
        email: profile.email,
        avatarUrl: profile.avatarUrl,
    };

    return (
        <header className="fixed top-0 left-0 right-0 h-topbar-height bg-bg-surface/80 backdrop-blur-md z-30 px-3 sm:px-6 lg:px-gutter-desktop flex items-center justify-between border-b border-outline">
            <div className="flex items-center gap-space-sm sm:gap-space-md lg:gap-space-lg lg:w-sidebar-width shrink-0">
                <button
                    aria-label="Toggle Navigation Sidebar"
                    className="p-1.5 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors focus:ring-2 focus:ring-primary-container shrink-0 flex items-center justify-center cursor-pointer lg:hidden"
                    type="button"
                    onClick={onToggleSidebar}
                >
                    <span className="material-symbols-outlined text-headline-sm">menu_open</span>
                </button>
                <Link className="flex items-center gap-space-xs sm:gap-space-sm" to="/">
                    <img
                        alt="NexusCampus Logo"
                        className="h-8 w-auto object-contain"
                        src="/logoNexus.png"
                    />
                    <span className="hidden xs:inline sm:inline font-headline-sm text-headline-sm text-text-main tracking-tight">
                        NexusCampus
                    </span>
                </Link>
            </div>

            <SearchBar />

            <div className="flex items-center gap-1.5 sm:gap-space-sm lg:gap-space-md shrink-0">
                <LanguageSelectorDropdown userTagId={user?.userTagId} />
                <ThemeToggle />

                <button
                    aria-controls={copilotControlsId}
                    aria-expanded={isCopilotOpen}
                    aria-label={isCopilotOpen ? 'Close Copilot' : 'Open Copilot'}
                    className="flex items-center gap-space-xs px-2.5 sm:px-space-sm py-1.5 rounded-lg bg-primary-container text-on-primary-container hover:bg-primary hover:text-on-primary transition-colors cursor-pointer"
                    onClick={onToggleCopilot}
                    type="button"
                >
                    <span className="hidden sm:inline font-label-md text-label-md">{t('nav.copilot', 'Copilot')}</span>
                </button>

                <NotificationDropdown />

                <UserProfile userProf={userProf} />
                <button
                    aria-label="Sign out"
                    className="flex items-center gap-space-xs p-1.5 sm:px-space-sm sm:py-1.5 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors cursor-pointer"
                    onClick={() => { void logout(); }}
                    type="button"
                >
                    <span className="material-symbols-outlined text-headline-sm">logout</span>
                    <span className="hidden md:inline font-label-md text-label-md">{t('nav.logout', 'Sign out')}</span>
                </button>
            </div>
        </header>
    );
}
