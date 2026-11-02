import { Link } from 'react-router-dom';
import { SEED_CURRENT_USER, type SeedUser } from '../../../api/platform/api';
import { useAuth } from '../../../context/auth/AuthContext';

const SearchBar = () => (
    <div className="flex-1 max-w-2xl px-space-md">
        <div className="relative flex items-center w-full">
            <span className="material-symbols-outlined absolute left-3 text-text-muted pointer-events-none text-headline-sm">
                search
            </span>
            <input
                className="w-full h-10 pl-10 pr-12 rounded-lg bg-bg-input text-on-surface placeholder:text-text-muted font-body-md text-body-md outline-none ring-1 ring-white/10 focus:ring-2 focus:ring-primary-container transition-all"
                placeholder="Search roadmaps, rooms, security logs... ⌘K"
                type="text"
            />
            <span className="absolute right-3 font-code-sm text-code-sm text-text-muted bg-surface-container-high px-1.5 py-0.5 rounded">
                ⌘K
            </span>
        </div>
    </div>
);

const UserProfile = ({ userProf }: { userProf: SeedUser }) => (
    <div className="flex items-center gap-space-sm pl-space-xs">
        <div className="relative">
            <img
                alt="Profile"
                className="w-8 h-8 rounded-full object-cover"
                src={userProf.avatar_url || userProf.avatarUrl}
            />
            <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full bg-secondary ring-2 ring-bg-surface"></span>
        </div>
        <div className="hidden md:flex flex-col">
            <span className="font-label-md text-label-md text-text-main leading-tight">{userProf.username}</span>
            <span className="font-label-sm text-label-sm text-text-muted">{userProf.role_title || userProf.roleTitle || 'Learner'}</span>
        </div>
    </div>
);

export function MyNavbar({ onToggleSidebar }: { onToggleSidebar?: () => void } = {}) {
    // addig the signin user just for testing
    const { user, logout } = useAuth();
    const userProf: SeedUser = user
        ? {
            id: 0,
            username: user.username,
            userTag: user.userTagId,
            roleTitle: user.role,
            email: user.email,
            status: 'online',
            avatarUrl: user.avatarUrl ?? undefined,
        }
        : SEED_CURRENT_USER;

    return (
        <header className="fixed top-0 left-0 right-0 h-topbar-height bg-bg-surface/80 backdrop-blur-md z-40 px-gutter-desktop flex items-center justify-between shadow-[0_1px_8px_rgba(0,0,0,0.04)]">
            <div className="flex items-center gap-space-lg w-sidebar-width shrink-0">
                <button
                    aria-label="Toggle Navigation Sidebar"
                    className="p-1.5 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors focus:ring-2 focus:ring-primary-container shrink-0 flex items-center justify-center cursor-pointer"
                    type="button"
                    onClick={onToggleSidebar}
                >
                    <span className="material-symbols-outlined text-headline-sm">menu_open</span>
                </button>
                <Link className="flex items-center gap-space-sm" to="/">
                    <img
                        alt="NexusCampus Logo"
                        className="h-8 w-auto object-contain"
                        src="/logo.png"
                    />
                    <span className="font-headline-sm text-headline-sm text-text-main tracking-tight">
                        NexusCampus
                    </span>
                </Link>
            </div>

            <SearchBar />

            <div className="flex items-center gap-space-md shrink-0">
                <div className="hidden xl:flex items-center gap-space-xs px-space-sm py-1 rounded-full bg-secondary/10">
                    <span className="relative flex h-2 w-2">
                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-secondary opacity-75"></span>
                        <span className="relative inline-flex rounded-full h-2 w-2 bg-secondary"></span>
                    </span>
                    <span className="font-label-sm text-label-sm text-secondary">All Systems Operational</span>
                </div>

                <button
                    className="flex items-center gap-space-xs px-space-sm py-1.5 rounded-lg bg-primary-container text-on-primary-container hover:bg-primary hover:text-on-primary transition-colors"
                    type="button"
                >
                    <span className="material-symbols-outlined text-headline-sm">auto_awesome</span>
                    <span className="font-label-md text-label-md">Copilot</span>
                </button>

                <button
                    className="relative p-2 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors"
                    type="button"
                >
                    <span className="material-symbols-outlined text-headline-sm">notifications</span>
                    <span className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-tertiary-container"></span>
                </button>

                <UserProfile userProf={userProf} />
                {/* adding a signout button  */}
                <button
                    aria-label="Sign out"
                    className="flex items-center gap-space-xs px-space-sm py-1.5 rounded-lg text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors"
                    onClick={() => { void logout(); }}
                    type="button"
                >
                    <span className="material-symbols-outlined text-headline-sm">logout</span>
                    <span className="hidden md:inline font-label-md text-label-md">Sign out</span>
                </button>
            </div>
        </header>
    );
}