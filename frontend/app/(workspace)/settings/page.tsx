'use client';

import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/providers/AppProviders';
import { apiRequest, apiRequestWithMeta } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

export default function SettingsPage() {
  const qc = useQueryClient();
  const { hasPermission, refreshMe } = useAuth();
  const canWriteOrg = hasPermission('organization:write');
  const canReadMembers = hasPermission('members:read');
  const canManageMembers = hasPermission('members:manage');
  const canManageApiKeys = hasPermission('apikeys:manage');
  const canReadAudit = hasPermission('audit:read');

  const [orgName, setOrgName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('AI_BUILDER');
  const [keyName, setKeyName] = useState('');
  const [newPlainKey, setNewPlainKey] = useState<string | null>(null);
  const [auditPage, setAuditPage] = useState(1);
  const [auditActionFilter, setAuditActionFilter] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: org } = useQuery({
    queryKey: ['org-current'],
    queryFn: () => apiRequest<{ id: string; name: string; slug: string; status: string }>('/organizations/current'),
  });

  useEffect(() => {
    if (org?.name) setOrgName(org.name);
  }, [org?.name]);

  const { data: membersData, isLoading: membersLoading } = useQuery({
    queryKey: ['org-members'],
    queryFn: () =>
      apiRequest<{
        members: Array<{ id: string; user: { id: string; email: string; fullName: string }; role: { name: string; slug: string } }>;
        invitations: Array<{ id: string; email: string; status: string; role?: { slug: string } }>;
      }>('/members'),
    enabled: canReadMembers,
  });

  const { data: apiKeys } = useQuery({
    queryKey: ['org-apikeys'],
    queryFn: () =>
      apiRequest<Array<{ id: string; name: string; keyPrefix: string; scopes: string[]; revokedAt: string | null }>>(
        '/organizations/api-keys'
      ),
    enabled: canManageApiKeys,
  });

  const { data: auditRes } = useQuery({
    queryKey: ['org-audit', auditPage, auditActionFilter],
    queryFn: () =>
      apiRequestWithMeta<
        Array<{ id: string; action: string; resourceType: string; status: string; createdAt: string; actor?: { email: string } | null }>
      >(`/audit?page=${auditPage}&limit=15${auditActionFilter ? `&action=${encodeURIComponent(auditActionFilter)}` : ''}`),
    enabled: canReadAudit,
  });

  const updateOrg = useMutation({
    mutationFn: () =>
      apiRequest('/organizations/current', {
        method: 'PATCH',
        body: JSON.stringify({ name: orgName }),
      }),
    onSuccess: async () => {
      setActionError(null);
      await qc.invalidateQueries({ queryKey: ['org-current'] });
      await refreshMe();
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to update organization'),
  });

  const inviteMember = useMutation({
    mutationFn: () =>
      apiRequest('/members/invitations', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, roleSlug: inviteRole }),
      }),
    onSuccess: () => {
      setActionError(null);
      setInviteEmail('');
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to invite member'),
  });

  const changeRole = useMutation({
    mutationFn: ({ memberId, roleSlug }: { memberId: string; roleSlug: string }) =>
      apiRequest(`/members/${memberId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ roleSlug }),
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to update role'),
  });

  const removeMember = useMutation({
    mutationFn: (memberId: string) => apiRequest(`/members/${memberId}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to remove member'),
  });

  const createApiKey = useMutation({
    mutationFn: () =>
      apiRequest<{ plaintextKey: string }>('/organizations/api-keys', {
        method: 'POST',
        body: JSON.stringify({
          name: keyName,
          scopes: ['agents:read', 'executions:run', 'executions:read', 'knowledge:read'],
        }),
      }),
    onSuccess: (res) => {
      setActionError(null);
      setKeyName('');
      setNewPlainKey(res.plaintextKey);
      void qc.invalidateQueries({ queryKey: ['org-apikeys'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to create API key'),
  });

  const revokeKey = useMutation({
    mutationFn: (id: string) => apiRequest(`/organizations/api-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['org-apikeys'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to revoke API key'),
  });

  const auditLogs = auditRes?.data || [];
  const auditTotal = auditRes?.meta?.total ?? auditLogs.length;
  const auditPages = Math.max(1, Math.ceil(auditTotal / 15));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Organization Settings</h1>
        <p className="text-sm text-muted-foreground">
          {org ? `${org.name} (${org.slug}) · Status: ${org.status}` : 'Manage members, roles, scoped API keys, and audit logs'}
        </p>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      {canWriteOrg && (
        <Card className="p-5 space-y-3">
          <h2 className="font-semibold text-sm">Organization Profile</h2>
          <div className="flex flex-wrap gap-2">
            <Input className="w-72" value={orgName} onChange={(e) => setOrgName(e.target.value)} placeholder="Organization Name" />
            <Button size="sm" onClick={() => updateOrg.mutate()} disabled={!orgName || updateOrg.isPending}>
              Save Organization Name
            </Button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {canReadMembers && (
          <Card className="p-5 space-y-4">
            <h2 className="font-semibold text-sm">Members & Invitations</h2>
            {canManageMembers && (
              <div className="flex flex-wrap gap-2">
                <Input
                  className="flex-1 min-w-[160px]"
                  placeholder="colleague@company.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                />
                <select
                  className="rounded-md border border-border bg-background px-2 text-xs"
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                >
                  {['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR'].map((r) => (
                    <option key={r} value={r}>{r}</option>
                  ))}
                </select>
                <Button size="sm" onClick={() => inviteMember.mutate()} disabled={!inviteEmail}>
                  Invite
                </Button>
              </div>
            )}

            <StatePanel loading={membersLoading}>
              <div className="space-y-2 text-xs">
                {(membersData?.members || []).map((m) => (
                  <div key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border/50 pb-2">
                    <div>
                      <p className="font-medium">{m.user.fullName}</p>
                      <p className="text-muted-foreground">{m.user.email}</p>
                    </div>
                    <div className="flex items-center gap-2">
                      {canManageMembers ? (
                        <>
                          <select
                            className="rounded border border-border bg-background px-1.5 py-1 text-[11px]"
                            value={m.role.slug}
                            onChange={(e) => changeRole.mutate({ memberId: m.id, roleSlug: e.target.value })}
                          >
                            {['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR'].map((r) => (
                              <option key={r} value={r}>{r}</option>
                            ))}
                          </select>
                          <Button size="sm" variant="destructive" onClick={() => removeMember.mutate(m.id)}>
                            Remove
                          </Button>
                        </>
                      ) : (
                        <Badge tone="info">{m.role.slug}</Badge>
                      )}
                    </div>
                  </div>
                ))}
                {(membersData?.invitations || []).length > 0 && (
                  <div className="pt-2 space-y-1">
                    <p className="font-semibold text-muted-foreground">Pending Invitations</p>
                    {membersData!.invitations.map((inv) => (
                      <div key={inv.id} className="flex justify-between text-muted-foreground">
                        <span>{inv.email}</span>
                        <Badge tone="warning">{inv.status}</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </StatePanel>
          </Card>
        )}

        {canManageApiKeys && (
          <Card className="p-5 space-y-4">
            <h2 className="font-semibold text-sm">Scoped API Keys</h2>
            <div className="flex gap-2">
              <Input value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="CI Pipeline Key" />
              <Button size="sm" onClick={() => createApiKey.mutate()} disabled={!keyName}>
                Generate Key
              </Button>
            </div>
            {newPlainKey && (
              <div className="rounded bg-emerald-500/15 p-2.5 text-xs text-emerald-500 break-all">
                Copy key now (shown once): <code>{newPlainKey}</code>
              </div>
            )}
            <div className="space-y-2 text-xs">
              {(apiKeys || []).map((k) => (
                <div key={k.id} className="flex items-center justify-between border-b border-border/50 pb-2">
                  <div>
                    <p className="font-medium">{k.name} ({k.keyPrefix}...)</p>
                    <p className="text-muted-foreground">Scopes: {k.scopes.join(', ')}</p>
                  </div>
                  {k.revokedAt ? (
                    <Badge tone="danger">REVOKED</Badge>
                  ) : (
                    <Button size="sm" variant="destructive" onClick={() => revokeKey.mutate(k.id)}>
                      Revoke
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>

      {canReadAudit && (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-sm">Security & Activity Audit Logs</h2>
            <div className="flex items-center gap-2 text-xs">
              <Input
                className="w-48 h-8 text-xs"
                placeholder="Filter by action..."
                value={auditActionFilter}
                onChange={(e) => {
                  setAuditActionFilter(e.target.value);
                  setAuditPage(1);
                }}
              />
              <Button size="sm" variant="outline" disabled={auditPage <= 1} onClick={() => setAuditPage((p) => p - 1)}>
                Prev
              </Button>
              <span>{auditPage}/{auditPages}</span>
              <Button size="sm" variant="outline" disabled={auditPage >= auditPages} onClick={() => setAuditPage((p) => p + 1)}>
                Next
              </Button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="py-2">Action</th>
                  <th className="py-2">Resource</th>
                  <th className="py-2">Actor</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Time</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => (
                  <tr key={log.id} className="border-b border-border/40 last:border-0">
                    <td className="py-2 font-mono">{log.action}</td>
                    <td className="py-2">{log.resourceType}</td>
                    <td className="py-2">{log.actor?.email || 'System'}</td>
                    <td className="py-2">
                      <Badge tone={log.status === 'SUCCESS' ? 'success' : 'danger'}>{log.status}</Badge>
                    </td>
                    <td className="py-2 text-muted-foreground">{new Date(log.createdAt).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
