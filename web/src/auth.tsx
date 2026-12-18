import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, setToken } from './api';

export interface ProfileUser {
  id: string;
  email: string;
  name: string;
  title?: string;
  phone?: string;
  status?: string;
  employeeId?: string | null;
  tenant_name?: string;
  tenant_code?: string;
  roles?: Array<{ code: string; name: string; data_scope?: string }>;
  permissions: string[];
  dataScope?: string;
}

interface AuthState {
  user: ProfileUser | null;
  loading: boolean;
  unread: number;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshUnread: () => Promise<void>;
  setUnread: (n: number) => void;
  can: (perm: string) => boolean;
  isAdmin: boolean;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ProfileUser | null>(null);
  const [unread, setUnread] = useState(0);
  const [loading, setLoading] = useState(true);

  const refreshProfile = useCallback(async () => {
    if (!getToken()) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const r = await api('/api/auth/me');
      setUser(r.user);
      setUnread(r.unread_notifications || 0);
    } catch {
      setToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshProfile();
    const onUnauthorized = () => {
      setToken(null);
      setUser(null);
    };
    window.addEventListener('beichen:unauthorized', onUnauthorized);
    return () => window.removeEventListener('beichen:unauthorized', onUnauthorized);
  }, [refreshProfile]);

  const login = useCallback(async (email: string, password: string) => {
    const r = await api('/api/auth/login', { method: 'POST', body: { email, password } });
    setToken(r.token);
    setUser(r.user);
    setUnread(r.user?.unread_notifications || 0);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST' });
    } catch {}
    setToken(null);
    setUser(null);
    setUnread(0);
  }, []);

  const refreshUnread = useCallback(async () => {
    try {
      const r = await api('/api/notifications?unread=1');
      setUnread(r.unread ?? (r.items?.length || 0));
    } catch {}
  }, []);

  const value = useMemo<AuthState>(() => {
    const perms = user?.permissions || [];
    const isSuper = perms.includes('*') || (user?.roles || []).some((r) => r.code === 'super_admin');
    return {
      user,
      loading,
      unread,
      login,
      logout,
      refreshProfile,
      refreshUnread,
      setUnread,
      can: (perm: string) => isSuper || perms.includes(perm),
      isAdmin: isSuper,
    };
  }, [user, loading, unread, login, logout, refreshProfile, refreshUnread]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
