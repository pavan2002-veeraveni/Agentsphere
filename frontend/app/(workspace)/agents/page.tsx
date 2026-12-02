'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { apiRequest, apiRequestWithMeta } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel, Textarea } from '@/components/ui/primitives';

const agentSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters'),
  description: z.string().optional(),
  providerConfigId: z.string().optional(),
  promptId: z.string().optional(),
  modelName: z.string().min(1, 'Model name is required'),
  systemInstructions: z.string().min(5, 'System instructions are required'),
  temperature: z.coerce.number().min(0).max(2),
  maxTokens: z.coerce.number().int().min(64).max(32768),
});

type AgentForm = z.infer<typeof agentSchema>;

interface AgentItem {
  id: string;
  name: string;
  description?: string;
  status: string;
  providerConfigId?: string | null;
  promptId?: string | null;
  modelName: string;
  systemInstructions: string;
  temperature: number;
  maxTokens: number;
  allowedToolIds: string[];
  knowledgeSourceIds: string[];
}

interface AgentDetail extends AgentItem {
  versions: Array<{ id: string; versionNumber: number; status: string; changelog?: string; createdAt: string }>;
}

export default function AgentsPage() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [selectedTools, setSelectedTools] = useState<string[]>([]);
  const [selectedSources, setSelectedSources] = useState<string[]>([]);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: agentsPage, isLoading, error } = useQuery({
    queryKey: ['agents', page, search],
    queryFn: () =>
      apiRequestWithMeta<AgentItem[]>(
        `/agents?page=${page}&limit=10${search ? `&search=${encodeURIComponent(search)}` : ''}`
      ),
  });
  const { data: tools } = useQuery({
    queryKey: ['tools'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/tools'),
  });
  const { data: sources } = useQuery({
    queryKey: ['knowledge-sources'],
    queryFn: () => apiRequest<Array<{ id: string; name: string }>>('/knowledge/sources'),
  });
  const { data: providers } = useQuery({
    queryKey: ['providers'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; defaultModel: string }>>('/providers'),
  });
  const { data: prompts } = useQuery({
    queryKey: ['prompts'],
    queryFn: () => apiRequest<Array<{ id: string; name: string; status: string }>>('/prompts'),
  });
  const { data: inspectedAgent } = useQuery({
    queryKey: ['agent-detail', inspectId],
    queryFn: () => apiRequest<AgentDetail>(`/agents/${inspectId}`),
    enabled: Boolean(inspectId),
  });

  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<AgentForm>({
    resolver: zodResolver(agentSchema),
    defaultValues: {
      modelName: 'mock-gpt-4o-mini',
      systemInstructions: 'You are a compliant enterprise AI assistant.',
      temperature: 0.2,
      maxTokens: 1024,
      providerConfigId: '',
      promptId: '',
    },
  });

  const saveMutation = useMutation({
    mutationFn: (values: AgentForm) => {
      const payload = {
        ...values,
        providerConfigId: values.providerConfigId || null,
        promptId: values.promptId || null,
        allowedToolIds: selectedTools,
        knowledgeSourceIds: selectedSources,
      };
      if (editingId) {
        return apiRequest(`/agents/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
      }
      return apiRequest('/agents', { method: 'POST', body: JSON.stringify(payload) });
    },
    onSuccess: () => {
      setActionError(null);
      setFeedback(editingId ? 'Agent updated and new draft version recorded.' : 'Agent created as DRAFT.');
      setEditingId(null);
      reset();
      setSelectedTools([]);
      setSelectedSources([]);
      void qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to save agent'),
  });

  const publishMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/agents/${id}/publish`, { method: 'POST' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Publish failed'),
  });

  const deactivateMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/agents/${id}/deactivate`, { method: 'POST' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Deactivate failed'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/agents/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      if (inspectId) setInspectId(null);
      void qc.invalidateQueries({ queryKey: ['agents'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Delete failed'),
  });

  const startEdit = (agent: AgentItem) => {
    setEditingId(agent.id);
    setValue('name', agent.name);
    setValue('description', agent.description || '');
    setValue('providerConfigId', agent.providerConfigId || '');
    setValue('promptId', agent.promptId || '');
    setValue('modelName', agent.modelName);
    setValue('systemInstructions', agent.systemInstructions);
    setValue('temperature', agent.temperature);
    setValue('maxTokens', agent.maxTokens);
    setSelectedTools(agent.allowedToolIds);
    setSelectedSources(agent.knowledgeSourceIds);
  };

  const agents = agentsPage?.data || [];
  const total = agentsPage?.meta?.total ?? agents.length;
  const totalPages = Math.max(1, Math.ceil(total / 10));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Agent Management</h1>
        <p className="text-sm text-muted-foreground">Configure tenant-scoped AI agents, prompts, providers, tools, and knowledge sources</p>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-sm">{editingId ? 'Edit Agent Configuration' : 'Create New Agent'}</h2>
          {editingId && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setEditingId(null);
                reset();
                setSelectedTools([]);
                setSelectedSources([]);
              }}
            >
              Cancel Edit
            </Button>
          )}
        </div>
        {feedback && <p className="text-xs text-emerald-500">{feedback}</p>}
        <form onSubmit={handleSubmit((v) => saveMutation.mutate(v))} className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-medium">Agent Name</label>
            <Input {...register('name')} placeholder="Compliance Analyst" />
            {errors.name && <p className="text-xs text-destructive">{errors.name.message}</p>}
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Model</label>
            <Input {...register('modelName')} />
            {errors.modelName && <p className="text-xs text-destructive">{errors.modelName.message}</p>}
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Provider Gateway</label>
            <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" {...register('providerConfigId')}>
              <option value="">Organization Default Provider</option>
              {(providers || []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.defaultModel})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium">Linked Prompt Template</label>
            <select className="flex h-9 w-full rounded-md border border-input bg-background px-3 text-sm" {...register('promptId')}>
              <option value="">Use inline system instructions</option>
              {(prompts || []).map((pr) => (
                <option key={pr.id} value={pr.id}>
                  {pr.name} ({pr.status})
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-xs font-medium">System Instructions</label>
            <Textarea {...register('systemInstructions')} />
            {errors.systemInstructions && <p className="text-xs text-destructive">{errors.systemInstructions.message}</p>}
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
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? 'Saving...' : editingId ? 'Save Changes' : 'Create Agent'}
            </Button>
          </div>
        </form>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Input
          className="w-64"
          placeholder="Search agents by name..."
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span>
            Page {page} of {totalPages} ({total} total)
          </span>
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
            Prev
          </Button>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>

      {inspectedAgent && (
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Version History — {inspectedAgent.name}</h3>
            <Button size="sm" variant="ghost" onClick={() => setInspectId(null)}>
              Close
            </Button>
          </div>
          <div className="space-y-1 text-xs">
            {inspectedAgent.versions.map((v) => (
              <div key={v.id} className="flex items-center justify-between border-b border-border/40 py-1 last:border-0">
                <span>
                  v{v.versionNumber} · {v.changelog || 'Snapshot'}
                </span>
                <Badge tone={v.status === 'PUBLISHED' ? 'success' : 'neutral'}>{v.status}</Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!agents.length}>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {agents.map((agent) => (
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
              <div className="flex flex-wrap gap-2">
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
                <Button size="sm" variant="secondary" onClick={() => startEdit(agent)}>
                  Edit
                </Button>
                <Button size="sm" variant="outline" onClick={() => setInspectId(agent.id)}>
                  Versions
                </Button>
                <Button size="sm" variant="destructive" onClick={() => deleteMutation.mutate(agent.id)}>
                  Archive
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </StatePanel>
    </div>
  );
}
