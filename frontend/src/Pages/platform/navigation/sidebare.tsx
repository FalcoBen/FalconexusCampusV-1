import { useState } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../context/auth/AuthContext";

interface NavItemProps {
    icon: string;
    label: string;
    path?: string;
    end?: boolean;
    isCollapsed?: boolean;
    onClick?: () => void;
}

const NavItem = ({ icon, label, path = '/', end = false, isCollapsed = false, onClick }: NavItemProps) => {
    const baseClasses = isCollapsed
        ? "flex items-center justify-center p-2 rounded-lg transition-colors group relative"
        : "flex items-center gap-space-sm px-space-sm py-2 rounded-lg transition-colors";

    return (
        <NavLink
            onClick={onClick}
            className={({ isActive }) => `${baseClasses} 
            ${isActive
                    ? "bg-primary-container text-on-primary-container font-semibold"
                    : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"}`}
            data-path={path}
            to={path}
            end={end}
            title={label}
        >
            <span className="material-symbols-outlined text-headline-sm shrink-0">{icon}</span>
            {!isCollapsed && <span className="font-body-md text-body-md truncate">{label}</span>}
        </NavLink>
    );
};

interface MySidebareProps {
    isCollapsed?: boolean;
    onToggleCollapse?: () => void;
    isMobileOpen?: boolean;
    onCloseMobile?: () => void;
}

export function MySidebare({
    isCollapsed: controlledCollapsed,
    onToggleCollapse,
    isMobileOpen = false,
    onCloseMobile,
}: MySidebareProps = {}) {
    const [internalCollapsed, setInternalCollapsed] = useState(true);
    const isCollapsed = controlledCollapsed !== undefined ? controlledCollapsed : internalCollapsed;
    const { t } = useTranslation();
    const { user } = useAuth();
    const canViewAdminStatus = user?.role === 'ADMIN';

    const handleToggle = () => {
        if (onToggleCollapse) {
            onToggleCollapse();
        } else {
            setInternalCollapsed((prev) => !prev);
        }
    };

    return (
        <aside
            className={`fixed start-0 top-topbar-height bottom-0 bg-bg-surface/95 backdrop-blur-md z-40 flex flex-col justify-between py-space-md overflow-y-auto transition-all duration-300 ease-in-out border-e border-outline
                ${isMobileOpen ? "translate-x-0 border border-outline" : "-translate-x-full rtl:translate-x-full lg:translate-x-0 rtl:lg:translate-x-0"}
                ${isCollapsed ? "lg:w-[72px] lg:px-2 w-sidebar-width px-space-sm" : "w-sidebar-width px-space-sm"}
            `}
        >
            <div className="space-y-space-md">
                <div className={`flex items-center ${isCollapsed ? "justify-center" : "justify-between px-space-sm"}`}>
                    {!isCollapsed && (
                        <span className="font-label-sm text-label-sm text-text-muted uppercase tracking-wider truncate">
                            {t("nav.navigation", "Navigation")}
                        </span>
                    )}
                    <button
                        aria-label={isCollapsed ? "Expand Sidebar" : "Collapse Sidebar"}
                        className="hidden lg:flex p-1 rounded text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors cursor-pointer items-center justify-center"
                        title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
                        type="button"
                        onClick={handleToggle}
                    >
                        <span className="material-symbols-outlined text-label-md">
                            {isCollapsed ? "dock_to_left" : "dock_to_right"}
                        </span>
                    </button>
                    
                    <button
                        aria-label="Close Sidebar"
                        className="lg:hidden p-1 rounded text-text-muted hover:text-text-main hover:bg-surface-container-high transition-colors cursor-pointer flex items-center justify-center"
                        type="button"
                        onClick={onCloseMobile}
                    >
                        <span className="material-symbols-outlined text-label-md">close</span>
                    </button>
                </div>

                <nav className="flex flex-col gap-1" data-active-classes="bg-primary-container text-on-primary-container font-semibold rounded-lg">
                    <NavItem icon="grid_view" label={t("nav.dashboard", "Dashboard")} path="/" end isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    <NavItem icon="route" label={t("nav.roadmap", "AI Roadmap & Tracks")} path="/ai-roadmap" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    <NavItem icon="edit_note" label={t("nav.notes", "Notes & AI Studio")} path="/notes" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    <NavItem icon="groups" label={t("nav.studyRooms", "Live Study Rooms")} path="/Live-Study-Rooms" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    <NavItem icon="calendar_today" label={t("nav.schedule", "Schedule")} path="/schedule" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    {canViewAdminStatus && (
                        <NavItem icon="monitor_heart" label="Admin / Status" path="/admin/status" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    )}
                </nav>
            </div>

            <div className="space-y-space-xs pt-space-md">
                <div className="flex flex-col gap-1">
                    <NavItem icon="settings" label={t("nav.settings", "Settings")} path="/settings" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    <NavItem icon="privacy_tip" label={t("nav.privacyData", "Privacy & Data")} path="/privacy-and-data" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                    <NavItem icon="help" label={t("nav.help", "Help & Docs")} path="/help-and-documentation" isCollapsed={isCollapsed} onClick={onCloseMobile} />
                </div>
            </div>
        </aside>
    );
}
