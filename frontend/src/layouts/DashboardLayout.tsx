import { useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MyNavbar } from '../Pages/platform/navigation/navbar';
import { MySidebare } from '../Pages/platform/navigation/sidebare';
import { AiCopilot } from '../Pages/study/notesPage/components/AiCopilot';
import type { FileNode } from '../Pages/study/notesPage/components/NoteBrowser';
import { getNotes } from '../api/study/NotesApi';
import { SettingsAPI } from '../api/platform/api';
import { useAuth } from '../context/auth/AuthContext';
import { useSessionExpiry } from '../components/session/useSessionExpiry';
import { SessionExpiryModal } from '../components/session/SessionExpiryModal';
import { applyTheme, getStoredTheme } from '../theme';
import LegalFooter from '../components/legal/LegalFooter';

export function DashboardLayout() {
  const { t } = useTranslation();
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(true);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [isCopilotOpen, setIsCopilotOpen] = useState(false);
  const { user } = useAuth();
  const { isWarning, secondsLeft, staySignedIn } = useSessionExpiry();
  const [userNotes, setUserNotes] = useState<FileNode[]>([]);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const pathname = useLocation().pathname;
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  const isNotesPage = normalizedPath === '/notes';
  const isLiveRoomsPage = ['/Live-Study-Rooms', '/live-study-rooms'].includes(normalizedPath);
  const [isNotesCopilotOpen, setIsNotesCopilotOpen] = useState(true);
  const isFixedCanvas = ['/ai-roadmap', '/notes', '/Live-Study-Rooms', '/live-study-rooms'].includes(normalizedPath);

  useEffect(() => {
    setIsMobileSidebarOpen(false);
  }, [normalizedPath]);

  useEffect(() => {
    if (!isLiveRoomsPage || getStoredTheme()) return;

    let active = true;
    void SettingsAPI.get(user?.userTagId)
      .then(({ settings }) => {
        if (active && settings?.theme) applyTheme(settings.theme);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [isLiveRoomsPage, user?.userTagId]);

  useEffect(() => {
    if (!user?.userTagId) {
      setUserNotes([]);
      setNotesError(null);
      setNotesLoading(false);
      return;
    }

    let active = true;
    setNotesLoading(true);
    setNotesError(null);
    void getNotes(user.userTagId)
      .then((notes) => {
        if (active) setUserNotes(notes);
      })
      .catch((error: unknown) => {
        if (active) {
          setNotesError(error instanceof Error ? error.message : 'Failed to load notes');
        }
      })
      .finally(() => {
        if (active) setNotesLoading(false);
      });

    return () => {
      active = false;
    };
  }, [user?.userTagId]);

  return (
    <>
      <MyNavbar
        copilotControlsId={isNotesPage ? 'notes-copilot' : 'floating-copilot'}
        isCopilotOpen={isNotesPage ? isNotesCopilotOpen : isCopilotOpen}
        onToggleCopilot={() => {
          if (isNotesPage) {
            setIsNotesCopilotOpen((prev) => !prev);
          } else {
            setIsCopilotOpen((prev) => !prev);
          }
        }}
        onToggleSidebar={() => {
          if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            setIsMobileSidebarOpen((prev) => !prev);
          } else {
            setIsSidebarCollapsed((prev) => !prev);
          }
        }}
      />
      <MySidebare
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed((prev) => !prev)}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={() => setIsMobileSidebarOpen(false)}
      />
\
      {isMobileSidebarOpen && (
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-30 lg:hidden transition-opacity duration-300 cursor-pointer"
          onClick={() => setIsMobileSidebarOpen(false)}
        />
      )}
      <main
        className={`relative w-full bg-bg-main pb-4 ${isFixedCanvas
            ? 'h-dvh overflow-hidden pt-topbar-height flex flex-col'
            : 'min-h-dvh px-4 sm:px-6 lg:px-gutter-desktop pt-topbar-height'
          }`}
      >
        <div className={`flex w-full flex-col ${isFixedCanvas ? 'flex-1 min-h-0' : ''}`}>
          <div
            className={`transition-all duration-300 ease-in-out pl-0 rtl:pr-0 ${isSidebarCollapsed
                ? 'lg:pl-[72px] rtl:lg:pl-0 rtl:lg:pr-[72px]'
                : 'lg:pl-sidebar-width rtl:lg:pl-0 rtl:lg:pr-sidebar-width'
              } ${isFixedCanvas ? 'flex flex-col flex-1 min-h-0' : ''}`}
          >
            <div className={isFixedCanvas ? 'flex-1 min-h-0 overflow-hidden' : ''}>
              <Outlet
                context={{
                  isNotesCopilotOpen,
                  onToggleNotesCopilot: () => setIsNotesCopilotOpen((prev) => !prev),
                  onCloseNotesCopilot: () => setIsNotesCopilotOpen(false),
                }}
              />
            </div>
          </div>
        </div>
      </main>
      <LegalFooter />
      {!isNotesPage && isCopilotOpen && (
        <section
          aria-label={t('notes.copilot.chatAria', 'Copilot chat')}
          className="fixed bottom-4 right-4 rtl:right-auto rtl:left-4 z-50 h-[min(500px,calc(100dvh-6rem))] w-[min(360px,calc(100vw-2rem))] overflow-hidden border border-outline"
          id="floating-copilot"
          role="dialog"
        >
          <AiCopilot
            userTagId={user?.userTagId}
            notes={userNotes.filter((note) => note.type === 'note')}
            notesLoading={notesLoading}
            notesError={notesError}
            profileAvatarUrl={user?.avatarUrl}
            profileName={user?.username}
            selectedModel="Gemini"
            onClose={() => setIsCopilotOpen(false)}
          />
        </section>
      )}

      <SessionExpiryModal
        isOpen={isWarning}
        secondsLeft={secondsLeft}
        onStaySignedIn={staySignedIn}
      />
    </>
  );
}
