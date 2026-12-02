'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

export default function SettingsPage() {
  const qc = useQueryClient();
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('AI_BUILDER');
  const [keyName, setKeyName] = useState('');
  const [newPlainKey, setNewPlainKey] = useState<string | null>(null);

  const { data: org } = useQuery({
    queryKey: ['org-current'],
    queryFn: () => apiRequest<{ id: string; name: string; slug: string; status: string }>('/organizations/current'),
  });

  const { data: membersData, isLoading } = useQuery({
    queryKey: ['org-members'],
    queryFn: () =>
      apiRequest<{
        members: Array<{ id: string; user: { email: string; fullName: string }; role: { name: string; slug: string } }>;
        invitations: Array<{ id: string; email: string; status: string }>;
      }>('/members'),
  });

  const { data: apiKeys } = useQuery({
    queryKey: ['org-apikeys'],
    queryFn: () =>
      apiRequest<Array<{ id: string; name: string; keyPrefix: string; scopes: string[]; revokedAt: string | null }>>(
        '/organizations/api-keys'
      ),
  });

  const { data: auditLogs } = useQuery({
    queryKey: ['org-audit'],
    queryFn: () =>
      apiRequest<Array<{ id: string; action: string; resourceType: string; status: string; createdAt: string; actor?: { email: string } | null }>>(
        '/audit'
      ),
  });

  const inviteMember = useMutation({
    mutationFn: () =>
      apiRequest('/members/invitations', {
        method: 'POST',
        body: JSON.stringify({ email: inviteEmail, roleSlug: inviteRole }),
      }),
    onSuccess: () => {
      setInviteEmail('');
      void qc.invalidateQueries({ queryKey: ['org-members'] });
    },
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
      setKeyName('');
      setNewPlainKey(res.plaintextKey);
      void qc.invalidateQueries({ queryKey: ['org-apikeys'] });
    },
  });

  const revokeKey = useMutation({
    mutationFn: (id: string) => apiRequest(`/organizations/api-keys/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['org-apikeys'] }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Organization Settings</h1>
        <p className="text-sm text-muted-foreground">
          {org ? `${org.name} (${org.slug}) · Status: ${org.status}` : 'Manage members, roles, scoped API keys, and audit logs'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-4">
          <h2 className="font-semibold text-sm">Members & Invitations</h2>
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

          <StatePanel loading={isLoading}>
            <div className="space-y-2 text-xs">
              {(membersData?.members || []).map((m) => (
                <div key={m.id} className="flex items-center justify-between border-b border-border/50 pb-2">
                  <div>
                    <p className="font-medium">{m.user.fullName}</p>
                    <p className="text-muted-foreground">{m.user.email}</p>
                  </div>
                  <Badge tone="info">{m.role.slug}</Badge>
                </div>
              ))}
            </div>
          </StatePanel>
        </Card>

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
      </div>

      <Card className="p-5 space-y-3">
        <h2 className="font-semibold text-sm">Security & Activity Audit Logs</h2>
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
              {(auditLogs || []).map((log) => (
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
    </div>
  );
}
