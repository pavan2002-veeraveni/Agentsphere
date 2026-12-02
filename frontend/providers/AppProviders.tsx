'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  apiRequest,
  clearStoredTokens,
  getStoredTokens,
  setActiveOrgStorage,
  setStoredTokens,
} from '@/services/api-client';
import { AuthUser, OrganizationSummary, RoleSlug } from '@/types/api';

interface AuthContextValue {
  user: AuthUser | null;
  organizations: OrganizationSummary[];
  activeOrgId: string | null;
  roleSlug: RoleSlug | null;
  permissions: string[];
  loading: boolean;
  refreshMe: () => Promise<void>;
  switchOrganization: (orgId: string) => Promise<void>;
  logout: () => Promise<void>;
  hasPermission: (perm: string) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);
const ThemeContext = createContext<{ theme: 'light' | 'dark'; toggleTheme: () => void }>({
  theme: 'dark',
  toggleTheme: () => {},
});

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<'light' | 'dark'>('dark');
  const [user, setUser] = useState<AuthUser | null>(null);
  const [organizations, setOrganizations] = useState<OrganizationSummary[]>([]);
  const [activeOrgId, setActiveOrgId] = useState<string | null>(null);
  const [roleSlug, setRoleSlug] = useState<RoleSlug | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const savedTheme = (localStorage.getItem('agentsphere_theme') as 'light' | 'dark') || 'dark';
    setTheme(savedTheme);
    document.documentElement.classList.toggle('dark', savedTheme === 'dark');
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      localStorage.setItem('agentsphere_theme', next);
      document.documentElement.classList.toggle('dark', next === 'dark');
      return next;
    });
  }, []);

  const refreshMe = useCallback(async () => {
    const { accessToken } = getStoredTokens();
    if (!accessToken) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const me = await apiRequest<{
        user: AuthUser;
        activeOrganizationId: string;
        roleSlug: RoleSlug;
        permissions: string[];
        organizations: OrganizationSummary[];
      }>('/auth/me');
      setUser(me.user);
      setActiveOrgId(me.activeOrganizationId);
      setActiveOrgStorage(me.activeOrganizationId);
      setRoleSlug(me.roleSlug);
      setPermissions(me.permissions);
      setOrganizations(me.organizations);
    } catch {
      clearStoredTokens();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const switchOrganization = useCallback(
    async (orgId: string) => {
      setActiveOrgStorage(orgId);
      await refreshMe();
      await queryClient.invalidateQueries();
    },
    [refreshMe]
  );

  const logout = useCallback(async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiRequest('/auth/logout', { method: 'POST', body: JSON.stringify({ refreshToken }) });
    } catch {
      // ignore
    }
    clearStoredTokens();
    setUser(null);
    setOrganizations([]);
    setActiveOrgId(null);
    setRoleSlug(null);
    setPermissions([]);
    queryClient.clear();
  }, []);

  const hasPermission = useCallback(
    (perm: string) => {
      if (user?.isPlatformAdmin || roleSlug === 'PLATFORM_ADMIN') return true;
      return permissions.includes(perm);
    },
    [permissions, roleSlug, user?.isPlatformAdmin]
  );

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme }}>
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider
          value={{
            user,
            organizations,
            activeOrgId,
            roleSlug,
            permissions,
            loading,
            refreshMe,
            switchOrganization,
            logout,
            hasPermission,
          }}
        >
          {children}
        </AuthContext.Provider>
      </QueryClientProvider>
    </ThemeContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AppProviders');
  return ctx;
}

export function useTheme() {
  return useContext(ThemeContext);
}

export { setStoredTokens };
