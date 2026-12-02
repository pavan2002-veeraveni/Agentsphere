import { ApiEnvelope } from '@/types/api';

const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

const TOKEN_KEYS = {
  access: 'agentsphere_access_token',
  refresh: 'agentsphere_refresh_token',
  orgId: 'agentsphere_active_org_id',
};

export function getStoredTokens() {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null, orgId: null };
  return {
    accessToken: localStorage.getItem(TOKEN_KEYS.access),
    refreshToken: localStorage.getItem(TOKEN_KEYS.refresh),
    orgId: localStorage.getItem(TOKEN_KEYS.orgId),
  };
}

export function setStoredTokens(accessToken: string, refreshToken?: string, orgId?: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_KEYS.access, accessToken);
  if (refreshToken) localStorage.setItem(TOKEN_KEYS.refresh, refreshToken);
  if (orgId) localStorage.setItem(TOKEN_KEYS.orgId, orgId);
}

export function setActiveOrgStorage(orgId: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem(TOKEN_KEYS.orgId, orgId);
}

export function clearStoredTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEYS.access);
  localStorage.removeItem(TOKEN_KEYS.refresh);
  localStorage.removeItem(TOKEN_KEYS.orgId);
}

async function tryRefresh(): Promise<string | null> {
  const { refreshToken } = getStoredTokens();
  if (!refreshToken) return null;
  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });
  if (!res.ok) {
    clearStoredTokens();
    return null;
  }
  const body = (await res.json()) as ApiEnvelope<{ accessToken: string; refreshToken: string }>;
  setStoredTokens(body.data.accessToken, body.data.refreshToken);
  return body.data.accessToken;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const { accessToken, orgId } = getStoredTokens();
  const headers = new Headers(options.headers);
  if (!(options.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!options.skipAuth && accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }
  if (!options.skipAuth && orgId) {
    headers.set('X-Organization-Id', orgId);
  }

  let res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  if (res.status === 401 && !options.skipAuth) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      headers.set('Authorization', `Bearer ${refreshed}`);
      res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    }
  }

  const json = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!res.ok || json.success === false) {
    throw new Error(json.error?.message || `Request failed with status ${res.status}`);
  }
  return json.data;
}
