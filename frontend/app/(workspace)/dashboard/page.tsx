'use client';

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Bot, CheckCircle2, Coins, Cpu, ShieldAlert, XCircle } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency, formatNumber } from '@/lib/utils';
import { apiRequest } from '@/services/api-client';
import { Badge, Card, StatePanel } from '@/components/ui/primitives';

interface UsageSummary {
  kpis: {
    totalAgents: number;
    activeAgents: number;
    totalExecutions: number;
    successfulExecutions: number;
    failedExecutions: number;
    waitingApprovals: number;
    totalTokens: number;
    estimatedCostUsd: number;
  };
  trends: Array<{ date: string; tokens: number; costUsd: number; runs: number }>;
  recentActivity: Array<{
    id: string;
    status: string;
    totalTokens: number;
    createdAt: string;
    agent?: { name: string } | null;
  }>;
  providerStatus: Array<{
    id: string;
    name: string;
    providerType: string;
    defaultModel: string;
    latestHealth: string;
  }>;
}

export default function DashboardPage() {
  const { data, isLoading, error } = useQuery({
    queryKey: ['usage-summary'],
    queryFn: () => apiRequest<UsageSummary>('/usage/summary'),
  });

  const kpis = data?.kpis;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Operations Dashboard</h1>
        <p className="text-sm text-muted-foreground">
          Tenant-scoped AI agent metrics, token consumption, and provider health
        </p>
      </div>

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null}>
        {kpis && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Card className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Agents (Active / Total)</span>
                  <Bot className="h-4 w-4 text-primary" />
                </div>
                <p className="text-2xl font-bold">
                  {kpis.activeAgents} / {kpis.totalAgents}
                </p>
              </Card>

              <Card className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Executions (Success / Failed)</span>
                  <Activity className="h-4 w-4 text-emerald-500" />
                </div>
                <p className="text-2xl font-bold flex items-center gap-2">
                  <span>{kpis.totalExecutions}</span>
                  <span className="text-xs font-normal text-emerald-500 inline-flex items-center gap-0.5">
                    <CheckCircle2 className="h-3.5 w-3.5" /> {kpis.successfulExecutions}
                  </span>
                  <span className="text-xs font-normal text-red-500 inline-flex items-center gap-0.5">
                    <XCircle className="h-3.5 w-3.5" /> {kpis.failedExecutions}
                  </span>
                </p>
              </Card>

              <Card className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Token Consumption</span>
                  <Coins className="h-4 w-4 text-amber-500" />
                </div>
                <p className="text-2xl font-bold">{formatNumber(kpis.totalTokens)}</p>
                <p className="text-xs text-muted-foreground">Est. Cost: {formatCurrency(kpis.estimatedCostUsd)}</p>
              </Card>

              <Card className="p-4 space-y-1">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Pending Human Approvals</span>
                  <ShieldAlert className="h-4 w-4 text-amber-500" />
                </div>
                <p className="text-2xl font-bold">{kpis.waitingApprovals}</p>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <Card className="lg:col-span-2 p-5 space-y-4">
                <h2 className="font-semibold text-sm">Token Usage Trends</h2>
                <div className="h-64 w-full">
                  {data.trends.length === 0 ? (
                    <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
                      Execute an agent to populate usage trend charts.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data.trends}>
                        <CartesianGrid strokeDasharray="3 3" opacity={0.15} />
                        <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Area type="monotone" dataKey="tokens" stroke="#3b82f6" fill="#3b82f6" fillOpacity={0.2} />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </div>
              </Card>

              <Card className="p-5 space-y-4">
                <h2 className="font-semibold text-sm flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-primary" /> Provider Status
                </h2>
                <div className="space-y-3">
                  {data.providerStatus.map((p) => (
                    <div key={p.id} className="flex items-center justify-between border-b border-border pb-2 last:border-0">
                      <div>
                        <p className="text-sm font-medium">{p.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {p.providerType} · {p.defaultModel}
                        </p>
                      </div>
                      <Badge tone={p.latestHealth === 'HEALTHY' ? 'success' : 'warning'}>
                        {p.latestHealth}
                      </Badge>
                    </div>
                  ))}
                </div>
              </Card>
            </div>

            <Card className="p-5 space-y-3">
              <h2 className="font-semibold text-sm">Recent Activity</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs text-muted-foreground">
                      <th className="py-2">Execution</th>
                      <th className="py-2">Agent</th>
                      <th className="py-2">Status</th>
                      <th className="py-2">Tokens</th>
                      <th className="py-2">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.recentActivity.map((item) => (
                      <tr key={item.id} className="border-b border-border/50 last:border-0">
                        <td className="py-2 font-mono text-xs">{item.id.slice(0, 8)}...</td>
                        <td className="py-2">{item.agent?.name || 'Workflow Run'}</td>
                        <td className="py-2">
                          <Badge
                            tone={
                              item.status === 'COMPLETED'
                                ? 'success'
                                : item.status === 'WAITING_FOR_APPROVAL'
                                  ? 'warning'
                                  : 'danger'
                            }
                          >
                            {item.status}
                          </Badge>
                        </td>
                        <td className="py-2">{formatNumber(item.totalTokens)}</td>
                        <td className="py-2 text-xs text-muted-foreground">
                          {new Date(item.createdAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          </>
        )}
      </StatePanel>
    </div>
  );
}
