import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { axiosInstance } from '../../api/auth/axiosInstance';
import type { AuthUser } from '../../types/auth/auth';

// importing the setter setUserTag to bypass the authentication at the liveStudyRoomsPage
import { setUserTag } from '../../Pages/chat/liveStudyRoomsPage/api/chatApi';

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  refresh: () => Promise<AuthUser | null>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const { data } = await axiosInstance.get('/api/auth/session');
      setUser(data.user);
      if (data.user?.userTagId)
        setUserTag(data.user.userTagId);
      return data.user as AuthUser;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const logout = useCallback(async () => {
    try {
      await axiosInstance.post('/api/auth/signout');
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      setUser(null);
      setUserTag(null);
      navigate('/auth', { replace: true });
    }
  }, [navigate]);

  const value = useMemo(
    () => ({ user, loading, refresh, logout }),
    [user, loading, refresh, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
