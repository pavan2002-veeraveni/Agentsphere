'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel, Textarea } from '@/components/ui/primitives';

const agentSchema = z.object({
  name: z.string().min(2),
  description: z.string().optional(),
  modelName: z.string().min(1),
  systemInstructions: z.string().min(5),
  temperature: z.coerce.number().min(0).max(2),
  maxTokens: z.coerce.number().int().min(64).max(32768),
});

type AgentForm = z.infer<typeof agentSchema>;

interface AgentItem {
  id: string;
  name: string;
  description?: string;
  status: string;
  modelName: string;
  systemInstructions: string;
  temperature: number;
  maxTokens: number;
  allowedToolIds: string[];
  knowledgeSourceIds: string[];
}

export default function AgentsPage() {
  const qc = useQueryClient();
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);

  const { data: agents, isLoading, error } = useQuery({
    queryKey: ['agents'],
    queryFn: () => apiRequest<AgentItem[]>('/agents'),
  });
  const { data: tools } = useQuery({
    queryKey: ['tools'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/tools'),
  });
  const { data: sources } = useQuery({
    queryKey: ['knowledge-sources'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/knowledge/sources'),
  });

  const { register, handleSubmit, reset, formState: { errors } } = useForm<AgentForm>({
    resolver: zodResolver(agentSchema),
    defaultValues: {
      modelName: 'mock-gpt-4o-mini',
      systemInstructions: 'You are a compliant enterprise AI assistant.',
      temperature: 0.2,
      maxTokens: 1024,
    },
  });

  const createMutation = useMutation({
    mutationFn: (values: AgentForm) =>
      apiRequest('/agents', {
        method: 'POST',
        body: JSON.stringify({ ...values, allowedToolIds: selectedTools, knowledgeSourceIds: selectedSources }),
      }),
    onSuccess: () => {
      setFeedback('Agent created as DRAFT.');
      reset();
      setSelectedTools([]);
      setSelectedSources([]);
      void qc.invalidateQueries({ queryKey: ['agents'] });
    },
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/agents/${id}/publish`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['agents'] }),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/agents/${id}/deactivate`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['agents'] }),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Agent Management</h1>
        <p className="text-sm text-muted-foreground">Configure tenant-scoped AI agents, tools, and knowledge sources</p>
      </div>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold text-sm">Create New Agent</h2>
        {feedback && <p className="text-xs text-emerald-500">{feedback}</p>}
        <form onSubmit={handleSubmit((v) => createMutation.mutate(v))} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-medium">Agent Name</label>
            <Input {...register('name')} placeholder="Compliance Analyst" />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Model</label>
            <Input {...register('modelName')} />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-xs font-medium">System Instructions</label>
            <Textarea {...register('systemInstructions')} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Temperature</label>
            <Input type="number" step="0.1" {...register('temperature')} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Max Tokens</label>
            <Input type="number" {...register('maxTokens')} />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Allowed Tools</label>
            <div className="flex flex-wrap gap-2">
              {(tools || []).map((t) => (
                <label key={t.id} className="inline-flex items-center gap-1.5 text-xs border border-border rounded px-2 py-1">
                  <input
                    type="checkbox"
                    checked={selectedTools.includes(t.id)}
                    onChange={(e) =>
                      setSelectedTools((prev) => (e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id)))
                    }
                  />
                  {t.name}
                </label>
              ))}
            </div>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Knowledge Sources</label>
            <div className="flex flex-wrap gap-2">
              {(sources || []).map((s) => (
                <label key={s.id} className="inline-flex items-center gap-1.5 text-xs border border-border rounded px-2 py-1">
                  <input
                    type="checkbox"
                    checked={selectedSources.includes(s.id)}
                    onChange={(e) =>
                      setSelectedSources((prev) => (e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)))
                    }
                  />
                  {s.name}
                </label>
              ))}
            </div>
          </div>
          <div className="md:col-span-2">
            <Button type="submit" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Saving...' : 'Create Agent'}
            </Button>
          </div>
        </form>
      </Card>

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!agents?.length}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(agents || []).map((agent) => (
            <Card key={agent.id} className="p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{agent.name}</h3>
                  <p className="text-xs text-muted-foreground">{agent.modelName}</p>
                </div>
                <Badge tone={agent.status === 'PUBLISHED' ? 'success' : agent.status === 'DRAFT' ? 'info' : 'warning'}>
                  {agent.status}
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground line-clamp-2">{agent.systemInstructions}</p>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>Tools: {agent.allowedToolIds.length}</span>
                <span>·</span>
                <span>Knowledge Sources: {agent.knowledgeSourceIds.length}</span>
              </div>
              <div className="flex gap-2">
                {agent.status !== 'PUBLISHED' && (
                  <Button size="sm" onClick={() => publishMutation.mutate(agent.id)}>
                    Publish
                  </Button>
                )}
                {agent.status === 'PUBLISHED' && (
                  <Button size="sm" variant="outline" onClick={() => deactivateMutation.mutate(agent.id)}>
                    Deactivate
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      </StatePanel>
    </div>
  );
}
