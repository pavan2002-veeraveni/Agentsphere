'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel, Textarea } from '@/components/ui/primitives';

interface PromptVersion {
  id: string;
  versionNumber: number;
  content: string;
  variables: string[];
  changelog?: string;
  status: string;
}

interface PromptItem {
  id: string;
  name: string;
  status: string;
  currentVersionId?: string;
  versions: PromptVersion[];
}

interface EvaluationDatasetItem {
  id: string;
  name: string;
  description?: string;
  cases: Array<{ case_id: string; prompt: string; expected_keywords: string[] }>;
  results: Array<{ id: string; score: number; passedCases: number; totalCases: number; createdAt: string }>;
}

export default function PromptsPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [content, setContent] = useState('You are an AI specialist for {{department}}.');
  const [variables, setVariables] = useState('department');
  const [compareIds, setCompareIds] = useState<[string, string]>(['', '']);
  const [draftVersions, setDraftVersions] = useState<Record<string, { content: string; changelog: string }>>({});
  const [evalName, setEvalName] = useState('');
  const [evalPrompt, setEvalPrompt] = useState('Summarize our enterprise SLA policy.');
  const [evalKeywords, setEvalKeywords] = useState('Processed, policy');

  const { data: prompts, isLoading, error } = useQuery({
    queryKey: ['prompts'],
    queryFn: () => apiRequest<PromptItem[]>('/prompts'),
  });

  const { data: evalDatasets } = useQuery({
    queryKey: ['evaluation-datasets'],
    queryFn: () => apiRequest<EvaluationDatasetItem[]>('/usage/evaluations'),
  });

  const createPrompt = useMutation({
    mutationFn: () =>
      apiRequest('/prompts', {
        method: 'POST',
        body: JSON.stringify({
          name,
          content,
          variables: variables.split(',').map((s) => s.trim()).filter(Boolean),
        }),
      }),
    onSuccess: () => {
      setName('');
      void qc.invalidateQueries({ queryKey: ['prompts'] });
    },
  });

  const createVersion = useMutation({
    mutationFn: ({ promptId, bodyContent, changelog }: { promptId: string; bodyContent: string; changelog: string }) =>
      apiRequest(`/prompts/${promptId}/versions`, {
        method: 'POST',
        body: JSON.stringify({ content: bodyContent, changelog }),
      }),
    onSuccess: (_res, vars) => {
      setDraftVersions((p) => {
        const next = { ...p };
        delete next[vars.promptId];
        return next;
      });
      void qc.invalidateQueries({ queryKey: ['prompts'] });
    },
  });

  const publishVersion = useMutation({
    mutationFn: ({ promptId, versionId }: { promptId: string; versionId: string }) =>
      apiRequest(`/prompts/${promptId}/versions/${versionId}/publish`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['prompts'] }),
  });

  const rollbackVersion = useMutation({
    mutationFn: ({ promptId, versionId }: { promptId: string; versionId: string }) =>
      apiRequest(`/prompts/${promptId}/rollback`, {
        method: 'POST',
        body: JSON.stringify({ versionId }),
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['prompts'] }),
  });

  const createEvalDataset = useMutation({
    mutationFn: () =>
      apiRequest('/usage/evaluations', {
        method: 'POST',
        body: JSON.stringify({
          name: evalName,
          cases: [
            {
              case_id: 'case-1',
              prompt: evalPrompt,
              expected_keywords: evalKeywords.split(',').map((s) => s.trim()).filter(Boolean),
            },
          ],
        }),
      }),
    onSuccess: () => {
      setEvalName('');
      void qc.invalidateQueries({ queryKey: ['evaluation-datasets'] });
    },
  });

  const runEvalDataset = useMutation({
    mutationFn: (id: string) => apiRequest(`/usage/evaluations/${id}/run`, { method: 'POST', body: '{}' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['evaluation-datasets'] }),
  });

  const allVersions = (prompts || []).flatMap((p) => p.versions.map((v) => ({ ...v, promptName: p.name })));
  const leftVer = allVersions.find((v) => v.id === compareIds[0]);
  const rightVer = allVersions.find((v) => v.id === compareIds[1]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Prompt Management & Evaluations</h1>
        <p className="text-sm text-muted-foreground">
          Author versioned system prompts, variables, comparisons, rollbacks, and regression evaluation suites
        </p>
      </div>

      <Card className="p-5 space-y-3">
        <h2 className="font-semibold text-sm">Create Prompt Template</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Prompt Name" />
          <Input value={variables} onChange={(e) => setVariables(e.target.value)} placeholder="Variables (comma separated)" />
        </div>
        <Textarea value={content} onChange={(e) => setContent(e.target.value)} />
        <Button onClick={() => createPrompt.mutate()} disabled={!name || createPrompt.isPending}>
          Create Prompt
        </Button>
      </Card>

      {allVersions.length >= 2 && (
        <Card className="p-5 space-y-3">
          <h2 className="font-semibold text-sm">Version Comparison</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <select
              className="rounded-md border border-border bg-background p-2 text-xs"
              value={compareIds[0]}
              onChange={(e) => setCompareIds([e.target.value, compareIds[1]])}
            >
              <option value="">Select baseline version...</option>
              {allVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.promptName} v{v.versionNumber} ({v.status})
                </option>
              ))}
            </select>
            <select
              className="rounded-md border border-border bg-background p-2 text-xs"
              value={compareIds[1]}
              onChange={(e) => setCompareIds([compareIds[0], e.target.value])}
            >
              <option value="">Select candidate version...</option>
              {allVersions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.promptName} v{v.versionNumber} ({v.status})
                </option>
              ))}
            </select>
          </div>
          {(leftVer || rightVer) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <pre className="rounded bg-muted p-3 whitespace-pre-wrap">{leftVer?.content || '—'}</pre>
              <pre className="rounded bg-muted p-3 whitespace-pre-wrap">{rightVer?.content || '—'}</pre>
            </div>
          )}
        </Card>
      )}

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!prompts?.length}>
        <div className="space-y-4">
          {(prompts || []).map((prompt) => {
            const draft = draftVersions[prompt.id] || {
              content: prompt.versions[0]?.content || '',
              changelog: '',
            };
            return (
              <Card key={prompt.id} className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-semibold">{prompt.name}</h3>
                  <Badge tone={prompt.status === 'PUBLISHED' ? 'success' : 'info'}>{prompt.status}</Badge>
                </div>
                <div className="space-y-2">
                  {prompt.versions.map((v) => (
                    <div key={v.id} className="rounded-lg border border-border p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold">
                          v{v.versionNumber} · {v.changelog || 'Revision'}
                        </span>
                        <div className="flex items-center gap-2">
                          <Badge tone={v.status === 'PUBLISHED' ? 'success' : 'neutral'}>{v.status}</Badge>
                          {v.status !== 'PUBLISHED' && (
                            <Button
                              size="sm"
                              onClick={() => publishVersion.mutate({ promptId: prompt.id, versionId: v.id })}
                            >
                              Publish
                            </Button>
                          )}
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => rollbackVersion.mutate({ promptId: prompt.id, versionId: v.id })}
                          >
                            Rollback to this
                          </Button>
                        </div>
                      </div>
                      <p className="text-xs text-muted-foreground font-mono">{v.content}</p>
                    </div>
                  ))}
                </div>
                <div className="border-t border-border pt-3 space-y-2">
                  <p className="text-xs font-semibold">Author New Draft Version</p>
                  <Textarea
                    className="text-xs"
                    value={draft.content}
                    onChange={(e) =>
                      setDraftVersions((p) => ({
                        ...p,
                        [prompt.id]: { ...draft, content: e.target.value },
                      }))
                    }
                  />
                  <div className="flex gap-2">
                    <Input
                      className="text-xs"
                      placeholder="Changelog note"
                      value={draft.changelog}
                      onChange={(e) =>
                        setDraftVersions((p) => ({
                          ...p,
                          [prompt.id]: { ...draft, changelog: e.target.value },
                        }))
                      }
                    />
                    <Button
                      size="sm"
                      disabled={!draft.content || createVersion.isPending}
                      onClick={() =>
                        createVersion.mutate({
                          promptId: prompt.id,
                          bodyContent: draft.content,
                          changelog: draft.changelog || 'Draft update',
                        })
                      }
                    >
                      Save New Draft
                    </Button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      </StatePanel>

      <Card className="p-5 space-y-4">
        <h2 className="font-semibold text-sm">Prompt Regression Evaluation Datasets</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <Input value={evalName} onChange={(e) => setEvalName(e.target.value)} placeholder="Dataset Name" />
          <Input value={evalPrompt} onChange={(e) => setEvalPrompt(e.target.value)} placeholder="Test prompt" />
          <Input
            value={evalKeywords}
            onChange={(e) => setEvalKeywords(e.target.value)}
            placeholder="Expected keywords (comma separated)"
          />
        </div>
        <Button size="sm" onClick={() => createEvalDataset.mutate()} disabled={!evalName}>
          Create Evaluation Suite
        </Button>

        {(evalDatasets || []).length > 0 && (
          <div className="space-y-2 pt-2">
            {(evalDatasets || []).map((ds) => {
              const latest = ds.results?.[0];
              return (
                <div key={ds.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-3 text-xs">
                  <div>
                    <p className="font-semibold">{ds.name}</p>
                    <p className="text-muted-foreground">
                      Cases: {ds.cases.length}
                      {latest ? ` · Latest Score: ${Math.round(latest.score * 100)}% (${latest.passedCases}/${latest.totalCases})` : ''}
                    </p>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => runEvalDataset.mutate(ds.id)}>
                    Run Evaluation
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
