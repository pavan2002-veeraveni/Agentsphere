'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency, formatNumber } from '@/lib/utils';
import { useAuth } from '@/providers/AppProviders';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

interface BillingData {
  subscription: { status: string; plan: { code: string; name: string; monthlyPriceUsd: number; monthlyTokenQuota: number } } | null;
  limits: { monthlyTokenLimit: number; monthlySpendCapUsd: number; alertThresholdPct: number } | null;
  usage: { usedTokens: number; estimatedCostUsd: number; utilizationPct: number; limitWarning: boolean };
  events: Array<{ id: string; eventType: string; amountUsd: number; description: string; createdAt: string }>;
}

export default function BillingPage() {
  const qc = useQueryClient();
  const { hasPermission } = useAuth();
  const canManageBilling = hasPermission('billing:manage');
  const [tokenCap, setTokenCap] = useState('');
  const [spendCap, setSpendCap] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: billing, isLoading, error } = useQuery({
    queryKey: ['billing-subscription'],
    queryFn: () => apiRequest<BillingData>('/billing/subscription'),
  });
  const { data: plans } = useQuery({
    queryKey: ['billing-plans'],
    queryFn: () => apiRequest<Array<{ id: string; code: string; name: string; monthlyPriceUsd: number; monthlyTokenQuota: number }>>('/billing/plans'),
  });

  const subscribe = useMutation({
    mutationFn: (planCode: string) =>
      apiRequest('/billing/subscribe', { method: 'POST', body: JSON.stringify({ planCode }) }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['billing-subscription'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Subscription change failed'),
  });

  const updateLimits = useMutation({
    mutationFn: () =>
      apiRequest('/billing/limits', {
        method: 'PATCH',
        body: JSON.stringify({
          ...(tokenCap ? { monthlyTokenLimit: Number(tokenCap) } : {}),
          ...(spendCap ? { monthlySpendCapUsd: Number(spendCap) } : {}),
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      setTokenCap('');
      setSpendCap('');
      void qc.invalidateQueries({ queryKey: ['billing-subscription'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to update limits'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Usage & Billing</h1>
        <p className="text-sm text-muted-foreground">Manage simulated subscription plans, token quotas, spend caps, and billing events</p>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null}>
        {billing && (
          <div className="space-y-6">
            {billing.usage.limitWarning && (
              <Card className="p-4 border-amber-500/40 bg-amber-500/10 text-amber-500 text-sm">
                Warning: Organization token usage is at {billing.usage.utilizationPct}% of the monthly quota.
              </Card>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Card className="p-4 space-y-1">
                <p className="text-xs text-muted-foreground">Active Subscription</p>
                <p className="text-xl font-bold">{billing.subscription?.plan.name || 'Free Tier'}</p>
                <p className="text-xs text-muted-foreground">
                  ${billing.subscription?.plan.monthlyPriceUsd ?? 0}/mo
                </p>
              </Card>
              <Card className="p-4 space-y-1">
                <p className="text-xs text-muted-foreground">Monthly Token Quota</p>
                <p className="text-xl font-bold">
                  {formatNumber(billing.usage.usedTokens)} / {formatNumber(billing.limits?.monthlyTokenLimit || 0)}
                </p>
                <p className="text-xs text-muted-foreground">{billing.usage.utilizationPct}% utilized</p>
              </Card>
              <Card className="p-4 space-y-1">
                <p className="text-xs text-muted-foreground">Estimated Spend / Cap</p>
                <p className="text-xl font-bold">
                  {formatCurrency(billing.usage.estimatedCostUsd)} / ${billing.limits?.monthlySpendCapUsd ?? 100}
                </p>
              </Card>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {(plans || []).map((plan) => (
                <Card key={plan.id} className="p-5 flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">{plan.name}</h3>
                    <p className="text-xs text-muted-foreground">
                      ${plan.monthlyPriceUsd}/mo · {formatNumber(plan.monthlyTokenQuota)} tokens
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={billing.subscription?.plan.code === plan.code ? 'secondary' : 'primary'}
                    disabled={!canManageBilling || billing.subscription?.plan.code === plan.code || subscribe.isPending}
                    onClick={() => subscribe.mutate(plan.code)}
                  >
                    {billing.subscription?.plan.code === plan.code ? 'Current Plan' : 'Switch Plan'}
                  </Button>
                </Card>
              ))}
            </div>

            {canManageBilling && (
              <Card className="p-5 space-y-3">
                <h2 className="font-semibold text-sm">Configure Usage Limits</h2>
                <div className="flex flex-wrap gap-3">
                  <Input
                    className="w-48"
                    type="number"
                    placeholder="Monthly token limit"
                    value={tokenCap}
                    onChange={(e) => setTokenCap(e.target.value)}
                  />
                  <Input
                    className="w-48"
                    type="number"
                    placeholder="Monthly spend cap USD"
                    value={spendCap}
                    onChange={(e) => setSpendCap(e.target.value)}
                  />
                  <Button onClick={() => updateLimits.mutate()} disabled={updateLimits.isPending || (!tokenCap && !spendCap)}>
                    Save Limits
                  </Button>
                </div>
              </Card>
            )}

            <Card className="p-5 space-y-3">
              <h2 className="font-semibold text-sm">Billing Events</h2>
              <div className="space-y-2 text-xs">
                {billing.events.length === 0 ? (
                  <p className="text-muted-foreground">No billing events recorded yet.</p>
                ) : (
                  billing.events.map((ev) => (
                    <div key={ev.id} className="flex justify-between border-b border-border/50 pb-2 last:border-0">
                      <span>
                        <Badge tone="info" className="mr-2">{ev.eventType}</Badge>
                        {ev.description}
                      </span>
                      <span className="font-semibold">${ev.amountUsd}</span>
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        )}
      </StatePanel>
    </div>
  );
}
