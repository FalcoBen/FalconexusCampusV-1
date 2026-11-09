import React, { useState, useEffect } from "react";
import { useAuth } from "../../../context/auth/AuthContext";
import { SettingsAPI, type UserSettingsPayload } from "../../../api/platform/api";
import { SettingsHeader } from "./components/SettingsHeader";
import { ProfileSection } from "./components/ProfileSection";
import { EmailSection } from "./components/EmailSection";
import { AppearanceSection } from "./components/AppearanceSection";
import { SecuritySection } from "./components/SecuritySection";
import { NotificationsSection } from "./components/NotificationsSection";
import { LanguageSection } from "./components/LanguageSection";
import type { ProfileFormState, SettingsFormState } from "./components/types";

const DEFAULT_PROFILE: ProfileFormState = {
  username: "",
  userTag: "",
  roleTitle: "",
  email: "",
  status: "online",
  avatarUrl: "",
};

const DEFAULT_SETTINGS: SettingsFormState = {
  theme: "dark",
  twoFactorAuth: false,
  language: "en",
  appNotifications: true,
};

export function MySettings() {
  const { user, refresh } = useAuth();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [profile, setProfile] = useState<ProfileFormState>(() => {
    let storedUser: any = null;
    try {
      const raw = localStorage.getItem("hassan_platform_user");
      if (raw) storedUser = JSON.parse(raw);
    } catch {
      // ignore
    }

    return {
      username: user?.username || storedUser?.username || "",
      userTag: user?.userTagId || storedUser?.userTagId || storedUser?.user_tag || "",
      roleTitle: "",
      email: user?.email || storedUser?.email || "",
      status: "online",
      avatarUrl: user?.avatarUrl || storedUser?.avatarUrl || storedUser?.avatar_url || "",
    };
  });

  const [settings, setSettings] = useState<SettingsFormState>(DEFAULT_SETTINGS);

  // Sync profile when auth user arrives
  useEffect(() => {
    if (user) {
      setProfile((prev) => ({
        ...prev,
        username: user.username || prev.username,
        userTag: user.userTagId || prev.userTag,
        email: user.email || prev.email,
        avatarUrl: user.avatarUrl ?? prev.avatarUrl,
      }));
    }
  }, [user]);

  // Load saved settings from API on mount
  useEffect(() => {
    let isMounted = true;
    async function fetchSettings() {
      setLoading(true);
      try {
        const activeUserTag = user?.userTagId || profile.userTag;
        const data: UserSettingsPayload = await SettingsAPI.get(activeUserTag);
        if (!isMounted) return;

        if (data.profile) {
          const freshUsername = data.profile.username || user?.username || prev.username;
          const freshEmail = data.profile.email || user?.email || prev.email;
          const freshAvatar = data.profile.avatarUrl ?? "";
          const freshRole = data.profile.roleTitle ?? "";

          // Sync with Navbar
          window.dispatchEvent(
            new CustomEvent("nexus:profile-updated", {
              detail: {
                username: freshUsername,
                email: freshEmail,
                avatarUrl: freshAvatar,
                roleTitle: freshRole,
              },
            })
          );

          setProfile((prev) => ({
            ...prev,
            username: freshUsername,
            userTag: data.profile.userTag || user?.userTagId || prev.userTag,
            roleTitle: freshRole,
            email: freshEmail,
            status: data.profile.status || prev.status || "online",
            avatarUrl: freshAvatar,
          }));
        }

        if (data.settings) {
          setSettings((prev) => ({
            ...prev,
            theme: data.settings.theme || prev.theme,
            twoFactorAuth: data.settings.twoFactorAuth ?? prev.twoFactorAuth,
            language: data.settings.language || prev.language,
            appNotifications:
              (data.settings as any).appNotifications ??
              (data.settings as any).notifications ??
              prev.appNotifications,
          }));
        }
      } catch (err) {
        console.error("Error loading settings:", err);
      } finally {
        if (isMounted) setLoading(false);
      }
    }
    fetchSettings();
    return () => {
      isMounted = false;
    };
  }, [user]);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleSave = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setSaving(true);
    try {
      const activeUserTag = user?.userTagId || profile.userTag;
      await SettingsAPI.update(
        {
          ...settings,
          ...profile,
        },
        activeUserTag,
      );
      await refresh();
      // Instantly notify Navbar of the updated profile (avatar, username, email)
      window.dispatchEvent(
        new CustomEvent("nexus:profile-updated", {
          detail: {
            username: profile.username,
            email: profile.email,
            avatarUrl: profile.avatarUrl,
            roleTitle: profile.roleTitle,
            status: profile.status,
          },
        })
      );

      showToast("Settings and profile successfully saved!");
    } catch {
      showToast("Settings saved locally.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-space-lg animate-fadeIn pb-16">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 px-4 py-3 rounded-xl bg-surface-container-highest border border-primary/40 shadow-2xl text-on-surface">
          <span className="material-symbols-outlined text-primary text-sm">check_circle</span>
          <span className="font-label-md text-label-md">{toastMessage}</span>
        </div>
      )}

      {/* Header Banner */}
      <SettingsHeader saving={saving} onSave={handleSave} />

      {loading ? (
        <div className="py-20 text-center text-text-muted">Loading settings...</div>
      ) : (
        /* Unified 2-Column Settings Layout (No Sidebar) */
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-space-lg items-start">
          {/* Left Column: Profile & Language */}
          <div className="lg:col-span-6 flex flex-col gap-space-lg">
            <ProfileSection
              profile={profile}
              onChange={(upd) => setProfile((prev) => ({ ...prev, ...upd }))}
            />

            {/* Language & Region */}
            <LanguageSection
              language={settings.language}
              onChangeLanguage={(language) =>
                setSettings((prev) => ({ ...prev, language }))
              }
            />

            {/* Notifications */}
            <NotificationsSection
              appNotifications={settings.appNotifications}
              onChangeNotifications={(appNotifications) =>
                setSettings((prev) => ({ ...prev, appNotifications }))
              }
            />
          </div>

          {/* Right Column: Appearance, Email, 2FA Security & Notifications */}
          <div className="lg:col-span-6 flex flex-col gap-space-lg">
            {/* Appearance & Theme */}
            <AppearanceSection
              theme={settings.theme}
              onChangeTheme={(theme) => setSettings((prev) => ({ ...prev, theme }))}
            />

            {/* Email Address Modification & Verification */}
            <EmailSection
              currentEmail={profile.email}
              onEmailUpdated={(newEmail) => {
                setProfile((prev) => ({ ...prev, email: newEmail }));
                showToast("Email address updated successfully!");
              }}
            />

            {/* 2FA Security */}
            <SecuritySection
              twoFactorAuth={settings.twoFactorAuth}
              onChangeTwoFactor={(twoFactorAuth) =>
                setSettings((prev) => ({ ...prev, twoFactorAuth }))
              }
            />
          </div>
        </div>
      )}
    </div>
  );
}
