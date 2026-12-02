'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatCurrency } from '@/lib/utils';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, StatePanel, Textarea } from '@/components/ui/primitives';

interface ExecutionListItem {
  id: string;
  status: string;
  totalTokens: number;
  estimatedCostUsd: number;
  durationMs?: number;
  createdAt: string;
  agent?: { id: string; name: string } | null;
}

interface ExecutionDetail extends ExecutionListItem {
  inputPayload: unknown;
  outputPayload: unknown;
  errorMessage?: string;
  steps: Array<{ id: string; stepIndex: number; stepName: string; stepType: string; status: string; durationMs?: number }>;
  traces: Array<{ id: string; spanName: string; level: string; message: string; timestamp: string }>;
  toolCalls: Array<{ id: string; status: string; requestPayload: unknown; responsePayload: unknown; tool: { name: string } }>;
}

export default function ExecutionsPage() {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>('');
  const [agentId, setAgentId] = useState<string>('');
  const [prompt, setPrompt] = useState('Summarize our P1 incident response SLA.');

  const { data: executions, isLoading, error } = useQuery({
    queryKey: ['executions'],
    queryFn: () => apiRequest<ExecutionListItem[]>('/executions'),
    refetchInterval: 5000,
  });

  const { data: agents } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/agents'),
  });

  const { data: detail } = useQuery({
    queryKey: ['execution-detail', selectedId],
    queryFn: () => apiRequest<ExecutionDetail>(`/executions/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const triggerMutation = useMutation({
    mutationFn: () =>
      apiRequest<ExecutionDetail>('/executions', {
        method: 'POST',
        body: JSON.stringify({ agentId: agentId || agents?.[0]?.id, prompt }),
      }),
    onSuccess: (created) => {
      setSelectedId(created.id);
      void qc.invalidateQueries({ queryKey: ['executions'] });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/executions/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['executions'] });
      void qc.invalidateQueries({ queryKey: ['execution-detail', selectedId] });
    },
  });

  const retryMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/executions/${id}/retry`, { method: 'POST' }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['executions'] });
      void qc.invalidateQueries({ queryKey: ['execution-detail', selectedId] });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Execution Monitoring</h1>
        <p className="text-sm text-muted-foreground">Launch bounded agent runs and inspect step traces, tool calls, tokens, and state</p>
      </div>

      <Card className="p-5 space-y-3">
        <h2 className="font-semibold text-sm">Trigger Agent Execution</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <select
            className="rounded-md border border-border bg-background px-3 py-2 text-sm"
            value={agentId || agents?.[0]?.id || ''}
            onChange={(e) => setAgentId(e.target.value)}
          >
            {(agents || []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="md:col-span-2">
            <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} />
          </div>
        </div>
        <Button onClick={() => triggerMutation.mutate()} disabled={triggerMutation.isPending || !(agentId || agents?.[0]?.id)}>
          {triggerMutation.isPending ? 'Running state machine...' : 'Run Agent'}
        </Button>
      </Card>

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!executions?.length}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="p-4 space-y-2">
            <h2 className="font-semibold text-sm">Execution History</h2>
            <div className="space-y-2 max-h-[480px] overflow-y-auto">
              {(executions || []).map((ex) => (
                <button
                  key={ex.id}
                  onClick={() => setSelectedId(ex.id)}
                  className={`w-full text-left rounded-lg border p-3 transition ${
                    selectedId === ex.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-accent/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-sm">{ex.agent?.name || 'Workflow Execution'}</span>
                    <Badge
                      tone={
                        ex.status === 'COMPLETED'
                          ? 'success'
                          : ex.status === 'WAITING_FOR_APPROVAL'
                            ? 'warning'
                            : 'danger'
                      }
                    >
                      {ex.status}
                    </Badge>
                  </div>
                  <div className="text-xs text-muted-foreground mt-1 flex justify-between">
                    <span>{ex.totalTokens} tokens · {formatCurrency(ex.estimatedCostUsd)}</span>
                    <span>{ex.durationMs ?? '—'} ms</span>
                  </div>
                </button>
              ))}
            </div>
          </Card>

          <Card className="p-4 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-sm">Trace & Step Details</h2>
              {detail && (
                <div className="flex gap-2">
                  {['RUNNING', 'WAITING_FOR_APPROVAL', 'QUEUED'].includes(detail.status) && (
                    <Button size="sm" variant="destructive" onClick={() => cancelMutation.mutate(detail.id)}>
                      Cancel
                    </Button>
                  )}
                  {['FAILED', 'CANCELLED'].includes(detail.status) && (
                    <Button size="sm" variant="outline" onClick={() => retryMutation.mutate(detail.id)}>
                      Retry
                    </Button>
                  )}
                </div>
              )}
            </div>

            {!detail ? (
              <p className="text-xs text-muted-foreground">Select an execution on the left to inspect traces.</p>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <p className="font-semibold mb-1">Output / State</p>
                  <pre className="rounded bg-muted p-2.5 overflow-x-auto max-h-40">
                    {JSON.stringify(detail.outputPayload || { error: detail.errorMessage, status: detail.status }, null, 2)}
                  </pre>
                </div>
                <div>
                  <p className="font-semibold mb-1">Steps ({detail.steps.length})</p>
                  <div className="space-y-1">
                    {detail.steps.map((s) => (
                      <div key={s.id} className="flex items-center justify-between rounded border border-border px-2.5 py-1.5">
                        <span>
                          #{s.stepIndex} {s.stepName} ({s.stepType})
                        </span>
                        <Badge tone={s.status === 'COMPLETED' ? 'success' : 'warning'}>{s.status}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <p className="font-semibold mb-1">Redacted Execution Traces ({detail.traces.length})</p>
                  <div className="space-y-1 max-h-40 overflow-y-auto">
                    {detail.traces.map((t) => (
                      <div key={t.id} className="rounded bg-muted/60 px-2.5 py-1.5">
                        <span className="font-mono font-semibold">[{t.spanName}]</span> {t.message}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      </StatePanel>
    </div>
  );
}
