'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel, Textarea } from '@/components/ui/primitives';

interface ToolItem {
  id: string;
  name: string;
  slug: string;
  description: string;
  endpointUrl?: string;
  httpMethod: string;
  riskLevel: string;
  approvalPolicy: string;
  allowedDomains: string[];
  isEnabled: boolean;
  credentials: Array<{ id: string; label: string; keyVersion: number }>;
}

export default function ToolsPage() {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [endpointUrl, setEndpointUrl] = useState('https://httpbin.org/post');
  const [allowedDomains, setAllowedDomains] = useState('httpbin.org');
  const [riskLevel, setRiskLevel] = useState('LOW');
  const [approvalPolicy, setApprovalPolicy] = useState('ON_HIGH_RISK');
  const [inputSchemaStr, setInputSchemaStr] = useState('{"type":"object","properties":{"query":{"type":"string"}}}');
  const [testOutput, setTestOutput] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [credInputs, setCredInputs] = useState<Record<string, { label: string; value: string }>>({});

  const { data: tools, isLoading, error } = useQuery({
    queryKey: ['tools'],
    queryFn: () => apiRequest<ToolItem[]>('/tools'),
  });

  const registerTool = useMutation({
    mutationFn: async () => {
      let parsedSchema: Record<string, unknown>;
      try {
        parsedSchema = JSON.parse(inputSchemaStr) as Record<string, unknown>;
      } catch {
        throw new Error('Input JSON Schema is not valid JSON');
      }
      return apiRequest('/tools', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          endpointUrl: endpointUrl || undefined,
          allowedDomains: allowedDomains.split(',').map((s) => s.trim()).filter(Boolean),
          riskLevel,
          approvalPolicy,
          inputSchema: parsedSchema,
        }),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setName('');
      setDescription('');
      void qc.invalidateQueries({ queryKey: ['tools'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to register tool'),
  });

  const toggleTool = useMutation({
    mutationFn: ({ id, isEnabled }: { id: string; isEnabled: boolean }) =>
      apiRequest(`/tools/${id}`, { method: 'PATCH', body: JSON.stringify({ isEnabled }) }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['tools'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to toggle tool'),
  });

  const saveCredential = useMutation({
    mutationFn: ({ toolId, label, secretValue }: { toolId: string; label: string; secretValue: string }) =>
      apiRequest(`/tools/${toolId}/credentials`, {
        method: 'POST',
        body: JSON.stringify({ label, secretValue }),
      }),
    onSuccess: (_res, vars) => {
      setActionError(null);
      setCredInputs((p) => ({ ...p, [vars.toolId]: { label: vars.label, value: '' } }));
      void qc.invalidateQueries({ queryKey: ['tools'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to store credential'),
  });

  const testTool = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/tools/${id}/test`, { method: 'POST', body: JSON.stringify({ payload: { query: 'ping' } }) }),
    onSuccess: (res) => {
      setActionError(null);
      setTestOutput(JSON.stringify(res, null, 2));
    },
    onError: (err) => setTestOutput(err instanceof Error ? err.message : 'Test failed'),
  });

  const deleteTool = useMutation({
    mutationFn: (id: string) => apiRequest(`/tools/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['tools'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to delete tool'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Tool Registry</h1>
        <p className="text-sm text-muted-foreground">SSRF-hardened external HTTP tools, schemas, encrypted credentials, and approval policies</p>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      <Card className="p-5 space-y-3">
        <h2 className="font-semibold text-sm">Register External Tool</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Tool Name" />
          <Input value={endpointUrl} onChange={(e) => setEndpointUrl(e.target.value)} placeholder="https://httpbin.org/post" />
          <Input value={allowedDomains} onChange={(e) => setAllowedDomains(e.target.value)} placeholder="Allowed domains (comma separated)" />
          <div className="grid grid-cols-2 gap-2">
            <select
              className="rounded-md border border-border bg-background px-2 text-xs"
              value={riskLevel}
              onChange={(e) => setRiskLevel(e.target.value)}
            >
              {['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].map((r) => (
                <option key={r} value={r}>Risk: {r}</option>
              ))}
            </select>
            <select
              className="rounded-md border border-border bg-background px-2 text-xs"
              value={approvalPolicy}
              onChange={(e) => setApprovalPolicy(e.target.value)}
            >
              {['NEVER', 'ON_HIGH_RISK', 'ALWAYS'].map((p) => (
                <option key={p} value={p}>Approval: {p}</option>
              ))}
            </select>
          </div>
          <Input className="md:col-span-2" value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Tool description" />
          <Textarea className="md:col-span-2 font-mono text-xs" value={inputSchemaStr} onChange={(e) => setInputSchemaStr(e.target.value)} />
        </div>
        <Button onClick={() => registerTool.mutate()} disabled={!name || !description || registerTool.isPending}>
          {registerTool.isPending ? 'Registering...' : 'Register Tool'}
        </Button>
      </Card>

      {testOutput && (
        <Card className="p-4 space-y-2">
          <p className="text-xs font-semibold">Tool Test Output</p>
          <pre className="text-xs bg-muted p-3 rounded overflow-x-auto">{testOutput}</pre>
        </Card>
      )}

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!tools?.length}>
        <div className="space-y-4">
          {(tools || []).map((tool) => {
            const cred = credInputs[tool.id] || { label: 'Authorization', value: '' };
            return (
              <Card key={tool.id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold">
                      {tool.name} <span className="text-xs font-mono text-muted-foreground">({tool.slug})</span>
                    </h3>
                    <p className="text-xs text-muted-foreground">{tool.description}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={tool.riskLevel === 'HIGH' || tool.riskLevel === 'CRITICAL' ? 'danger' : 'info'}>
                      {tool.riskLevel}
                    </Badge>
                    <Badge tone="neutral">{tool.approvalPolicy}</Badge>
                    <Badge tone={tool.isEnabled ? 'success' : 'warning'}>
                      {tool.isEnabled ? 'ENABLED' : 'DISABLED'}
                    </Badge>
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  Endpoint: {tool.httpMethod} {tool.endpointUrl || 'Internal'} · Allowlist: {tool.allowedDomains.join(', ') || 'Default'}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => toggleTool.mutate({ id: tool.id, isEnabled: !tool.isEnabled })}>
                    {tool.isEnabled ? 'Disable' : 'Enable'}
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => testTool.mutate(tool.id)}>
                    Test Adapter
                  </Button>
                  <Input
                    className="w-36 h-8 text-xs"
                    placeholder="Header label"
                    value={cred.label}
                    onChange={(e) => setCredInputs((p) => ({ ...p, [tool.id]: { ...cred, label: e.target.value } }))}
                  />
                  <Input
                    className="w-48 h-8 text-xs"
                    type="password"
                    placeholder="Encrypted secret value"
                    value={cred.value}
                    onChange={(e) => setCredInputs((p) => ({ ...p, [tool.id]: { ...cred, value: e.target.value } }))}
                  />
                  <Button
                    size="sm"
                    disabled={!cred.value}
                    onClick={() => saveCredential.mutate({ toolId: tool.id, label: cred.label, secretValue: cred.value })}
                  >
                    Store Encrypted Key
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => deleteTool.mutate(tool.id)}>
                    Delete
                  </Button>
                </div>
                {tool.credentials.length > 0 && (
                  <p className="text-[11px] text-muted-foreground">
                    Stored encrypted credentials: {tool.credentials.map((c) => `${c.label} (v${c.keyVersion})`).join(', ')}
                  </p>
                )}
              </Card>
            );
          })}
        </div>
      </StatePanel>
    </div>
  );
}
