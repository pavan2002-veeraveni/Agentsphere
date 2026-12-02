'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { formatCurrency, formatNumber } from '@/lib/utils';
import { apiRequest } from '@/services/api-client';
import { Badge, Card, StatePanel } from '@/components/ui/primitives';

interface AdminOverview {
  platformStats: {
    organizationCount: number;
    userCount: number;
    totalExecutions: number;
    totalTokens: number;
    totalCostUsd: number;
  };
  systemHealth: {
    database: string;
    aiService: { status: string; detail?: string };
  };
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    status: string;
    _count: { members: number; agents: number; executions: number; documents: number };
  }>;
  users: Array<{ id: string; email: string; fullName: string; isPlatformAdmin: boolean; isActive: boolean }>;
}

export default function AdminPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['admin-overview'],
    queryFn: () => apiRequest<AdminOverview>('/admin/overview'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Platform Administration</h1>
        <p className="text-sm text-muted-foreground">Cross-tenant operational monitoring, system health, and global user governance</p>
      </div>

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null}>
        {data && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <Card className="p-4">
                <p className="text-xs text-muted-foreground">Organizations</p>
                <p className="text-2xl font-bold">{data.platformStats.organizationCount}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted-foreground">Total Users</p>
                <p className="text-2xl font-bold">{data.platformStats.userCount}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted-foreground">Total Executions</p>
                <p className="text-2xl font-bold">{data.platformStats.totalExecutions}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted-foreground">Platform Tokens</p>
                <p className="text-2xl font-bold">{formatNumber(data.platformStats.totalTokens)}</p>
              </Card>
              <Card className="p-4">
                <p className="text-xs text-muted-foreground">Est. Spend</p>
                <p className="text-2xl font-bold">{formatCurrency(data.platformStats.totalCostUsd)}</p>
              </Card>
            </div>

            <Card className="p-5 flex flex-wrap gap-6 items-center">
              <div className="flex items-center gap-2 text-sm">
                <span>PostgreSQL System of Record:</span>
                <Badge tone="success">{data.systemHealth.database}</Badge>
              </div>
              <div className="flex items-center gap-2 text-sm">
                <span>Python AI Service:</span>
                <Badge tone={data.systemHealth.aiService.status === 'HEALTHY' ? 'success' : 'warning'}>
                  {data.systemHealth.aiService.status}
                </Badge>
              </div>
            </Card>

            <Card className="p-5 space-y-3 overflow-x-auto">
              <h2 className="font-semibold text-sm">Organizations Overview</h2>
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-border text-left text-muted-foreground">
                    <th className="py-2">Organization</th>
                    <th className="py-2">Slug</th>
                    <th className="py-2">Members</th>
                    <th className="py-2">Agents</th>
                    <th className="py-2">Documents</th>
                    <th className="py-2">Executions</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.organizations.map((o) => (
                    <tr key={o.id} className="border-b border-border/40 last:border-0">
                      <td className="py-2 font-medium">{o.name}</td>
                      <td className="py-2 font-mono">{o.slug}</td>
                      <td className="py-2">{o._count.members}</td>
                      <td className="py-2">{o._count.agents}</td>
                      <td className="py-2">{o._count.documents}</td>
                      <td className="py-2">{o._count.executions}</td>
                      <td className="py-2"><Badge tone="success">{o.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </div>
        )}
      </StatePanel>
    </div>
  );
}
