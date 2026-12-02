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
  baseUrl?: string;
  timeoutMs: number;
  maxRetries: number;
  isDefault: boolean;
  healthChecks: Array<{ status: string; latencyMs?: number; errorMessage?: string; checkedAt: string }>;
}

export default function ProvidersPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [providerType, setProviderType] = useState('OPENAI');
  const [defaultModel, setDefaultModel] = useState('gpt-4o-mini');
  const [apiKey, setApiKey] = useState('');
  const [timeoutMs, setTimeoutMs] = useState(30000);
  const [maxRetries, setMaxRetries] = useState(2);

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
          apiKey: apiKey || undefined,
          timeoutMs: Number(timeoutMs),
          maxRetries: Number(maxRetries),
        }),
      }),
    onSuccess: () => {
      setName('');
      setApiKey('');
      void qc.invalidateQueries({ queryKey: ['providers'] });
    },
  });

  const checkHealth = useMutation({
    mutationFn: (id: string) => apiRequest(`/providers/${id}/health`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['providers'] }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">AI Provider Gateway</h1>
        <p className="text-sm text-muted-foreground">Configure model providers, encrypted API keys, timeouts, retries, and health checks</p>
      </div>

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
          <Input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="Provider API key (stored encrypted)" />
          <Input type="number" value={timeoutMs} onChange={(e) => setTimeoutMs(Number(e.target.value))} placeholder="Timeout ms" />
          <Input type="number" value={maxRetries} onChange={(e) => setMaxRetries(Number(e.target.value))} placeholder="Max retries" />
        </div>
        <Button onClick={() => createProvider.mutate()} disabled={!name}>
          Save Provider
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
                <Button size="sm" variant="outline" onClick={() => checkHealth.mutate(p.id)}>
                  Run Health Check
                </Button>
              </Card>
            );
          })}
        </div>
      </StatePanel>
    </div>
  );
}
