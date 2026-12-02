'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

interface ProviderItem {
  id: string;
  name: string;
  providerType: string;
  defaultModel: string;
  baseUrl?: string | null;
  timeoutMs: number;
  maxRetries: number;
  fallbackProviderId?: string | null;
  isDefault: boolean;
  healthChecks: Array<{ status: string; latencyMs?: number; errorMessage?: string; checkedAt: string }>;
}

export default function ProvidersPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [providerType, setProviderType] = useState('OPENAI');
  const [defaultModel, setDefaultModel] = useState('gpt-4o-mini');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(30000);
  const [maxRetries, setMaxRetries] = useState(2);
  const [fallbackProviderId, setFallbackProviderId] = useState('');
  const [isDefault, setIsDefault] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: providers, isLoading, error } = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiRequest<ProviderItem[]>('/providers'),
  });

  const createProvider = useMutation({
    mutationFn: () =>
      apiRequest('/providers', {
        method: 'POST',
        body: JSON.stringify({
          name,
          providerType,
          defaultModel,
          baseUrl: baseUrl || null,
          apiKey: apiKey || undefined,
          timeoutMs: Number(timeoutMs),
          maxRetries: Number(maxRetries),
          fallbackProviderId: fallbackProviderId || null,
          isDefault,
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      setName('');
      setApiKey('');
      setBaseUrl('');
      setIsDefault(false);
      void qc.invalidateQueries({ queryKey: ['providers'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to save provider'),
  });

  const checkHealth = useMutation({
    mutationFn: (id: string) => apiRequest(`/providers/${id}/health`, { method: 'POST' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['providers'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Health check failed'),
  });

  const deleteProvider = useMutation({
    mutationFn: (id: string) => apiRequest(`/providers/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['providers'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to delete provider'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Provider Gateway</h1>
        <p className="text-sm text-muted-foreground">Configure model providers, encrypted API keys, timeouts, retries, fallbacks, and health checks</p>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      <Card className="p-5 space-y-3">
        <h2 className="font-semibold text-sm">Add Provider Configuration</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Provider Name" />
          <select
            className="rounded-md border border-border bg-background px-3 text-sm"
            value={providerType}
            onChange={(e) => setProviderType(e.target.value)}
          >
            {['MOCK', 'OPENAI', 'OPENAI_COMPATIBLE', 'ANTHROPIC', 'GEMINI'].map((t) => (
              <option key={t} value={t}>{t}</option>
            ))}
          </select>
          <Input value={defaultModel} onChange={(e) => setDefaultModel(e.target.value)} placeholder="Default model" />
          <Input value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="Optional Base URL (https://...)" />
          <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Provider API key (stored encrypted)" />
          <select
            className="rounded-md border border-border bg-background px-3 text-sm"
            value={fallbackProviderId}
            onChange={(e) => setFallbackProviderId(e.target.value)}
          >
            <option value="">No fallback provider</option>
            {(providers || []).map((p) => (
              <option key={p.id} value={p.id}>
                Fallback: {p.name}
              </option>
            ))}
          </select>
          <Input type="number" value={timeoutMs} onChange={(e) => setTimeoutMs(Number(e.target.value))} placeholder="Timeout ms" />
          <Input type="number" value={maxRetries} onChange={(e) => setMaxRetries(Number(e.target.value))} placeholder="Max retries" />
          <label className="inline-flex items-center gap-2 text-xs">
            <input type="checkbox" checked={isDefault} onChange={(e) => setIsDefault(e.target.checked)} />
            Set as organization default
          </label>
        </div>
        <Button onClick={() => createProvider.mutate()} disabled={!name || createProvider.isPending}>
          {createProvider.isPending ? 'Saving...' : 'Save Provider'}
        </Button>
      </Card>

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!providers?.length}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(providers || []).map((p) => {
            const latest = p.healthChecks?.[0];
            return (
              <Card key={p.id} className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold">{p.name}</h3>
                    <p className="text-xs text-muted-foreground">
                      {p.providerType} · {p.defaultModel}
                    </p>
                  </div>
                  <Badge tone={latest?.status === 'HEALTHY' ? 'success' : 'warning'}>
                    {latest?.status || 'UNCHECKED'}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  Timeout: {p.timeoutMs} ms · Max Retries: {p.maxRetries} {p.isDefault ? '· Default' : ''}
                </p>
                {latest?.errorMessage && <p className="text-xs text-amber-500">{latest.errorMessage}</p>}
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => checkHealth.mutate(p.id)}>
                    Run Health Check
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => deleteProvider.mutate(p.id)}>
                    Remove
                  </Button>
                </div>
              </Card>
            );
          })}
        </div>
      </StatePanel>
    </div>
  );
}
