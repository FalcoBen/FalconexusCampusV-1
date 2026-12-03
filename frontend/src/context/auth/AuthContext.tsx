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

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  expiresAt: number | null;
  refresh: () => Promise<AuthUser | null>;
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
    } finally {
      setUser(null);
      setExpiresAt(null);
      navigate('/auth', { replace: true });
    }
  }, [navigate]);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setExpiresAt(null);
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

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
