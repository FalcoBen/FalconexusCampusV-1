import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { axiosInstance } from '../../api/auth/axiosInstance';
import type { AuthUser } from '../../types/auth/auth';

// importing the setter setUserTag to bypass the authentication at the liveStudyRoomsPage
import { setUserTag } from '../../Pages/chat/liveStudyRoomsPage/api/chatApi';

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  // Absolute session deadline in epoch ms, or null when signed out. The expiry
  // dialog counts down to this value.
  expiresAt: number | null;
  refresh: () => Promise<AuthUser | null>;
  // Rotate the session so it lives for a fresh TTL. Resolves to the new
  // deadline, or null if the session was already gone.
  extendSession: () => Promise<number | null>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { data } = await axiosInstance.get('/api/auth/session');
      setUser(data.user);
      setExpiresAt(data.user?.userTagId ? (data.expiresAt ?? null) : null);
      if (data.user?.userTagId) setUserTag(data.user.userTagId);
      return data.user as AuthUser;
    } catch {
      setUser(null);
      setExpiresAt(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const extendSession = useCallback(async () => {
    try {
      const { data } = await axiosInstance.post('/api/auth/session/refresh');
      const next = (data?.expiresAt as number) ?? null;
      setExpiresAt(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await axiosInstance.post('/api/auth/signout');
    } catch {
      // The local session is cleared either way; a failed sign-out request must
      // not leave a stale user or write an avoidable console error.
    } finally {
      setUser(null);
      setExpiresAt(null);
      setUserTag(null);
      navigate('/auth', { replace: true });
    }
  }, [navigate]);

  // Any protected API call that comes back 401 means the server no longer
  // accepts the cookie (expired, revoked, or the timer and the server
  // disagreed). Bounce to sign-in immediately. The interceptor excludes the
  // auth endpoints, so a wrong password is not treated as an expired session.
  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setExpiresAt(null);
      setUserTag(null);
      navigate('/auth', { replace: true });
    };
    window.addEventListener('auth:unauthorized', onUnauthorized);
    return () => window.removeEventListener('auth:unauthorized', onUnauthorized);
  }, [navigate]);

  const value = useMemo(
    () => ({ user, loading, expiresAt, refresh, extendSession, logout }),
    [user, loading, expiresAt, refresh, extendSession, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
