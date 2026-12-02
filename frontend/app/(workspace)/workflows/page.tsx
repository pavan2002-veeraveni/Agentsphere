'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  addEdge,
  Background,
  Connection,
  Controls,
  Edge,
  Node,
  ReactFlow,
  useEdgesState,
  useNodesState,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

type NodeKind = 'TRIGGER' | 'LLM' | 'TOOL' | 'KNOWLEDGE_RETRIEVAL' | 'CONDITIONAL' | 'HUMAN_APPROVAL' | 'OUTPUT';

interface WorkflowRecord {
  id: string;
  name: string;
  status: string;
  versions: Array<{
    id: string;
    versionNumber: number;
    nodes: Array<{ nodeKey: string; nodeType: NodeKind; label: string; positionX: number; positionY: number }>;
    edges: Array<{ edgeKey: string; sourceNodeKey: string; targetNodeKey: string; label?: string }>;
  }>;
}

const STARTER_NODES: Node[] = [
  { id: 'trigger-1', position: { x: 40, y: 120 }, data: { label: 'TRIGGER: Incoming Event', rawLabel: 'Incoming Event', nodeType: 'TRIGGER' } },
  { id: 'rag-1', position: { x: 260, y: 120 }, data: { label: 'KNOWLEDGE_RETRIEVAL: Context', rawLabel: 'Context', nodeType: 'KNOWLEDGE_RETRIEVAL' } },
  { id: 'llm-1', position: { x: 480, y: 120 }, data: { label: 'LLM: Analyze Request', rawLabel: 'Analyze Request', nodeType: 'LLM' } },
  { id: 'approval-1', position: { x: 700, y: 120 }, data: { label: 'HUMAN_APPROVAL: Gate', rawLabel: 'Gate', nodeType: 'HUMAN_APPROVAL' } },
  { id: 'output-1', position: { x: 920, y: 120 }, data: { label: 'OUTPUT: Response', rawLabel: 'Response', nodeType: 'OUTPUT' } },
];

const STARTER_EDGES: Edge[] = [
  { id: 'e1', source: 'trigger-1', target: 'rag-1' },
  { id: 'e2', source: 'rag-1', target: 'llm-1' },
  { id: 'e3', source: 'llm-1', target: 'approval-1' },
  { id: 'e4', source: 'approval-1', target: 'output-1' },
];

function serializeGraph(nodes: Node[], edges: Edge[]) {
  return {
    nodes: nodes.map((n) => {
      const nodeType = (n.data.nodeType as NodeKind) || 'LLM';
      const raw = String(n.data.rawLabel || n.data.label || n.id).replace(new RegExp(`^${nodeType}:\\s*`), '');
      return {
        nodeKey: n.id,
        nodeType,
        label: raw,
        positionX: n.position.x,
        positionY: n.position.y,
      };
    }),
    edges: edges.map((e) => ({
      edgeKey: e.id,
      sourceNodeKey: e.source,
      targetNodeKey: e.target,
    })),
  };
}

export default function WorkflowsPage() {
  const qc = useQueryClient();
  const [selectedId, setSelectedId] = useState<string>('');
  const [newName, setNewName] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: workflows, isLoading, error } = useQuery({
    queryKey: ['workflows'],
    queryFn: () => apiRequest<WorkflowRecord[]>('/workflows'),
  });

  useEffect(() => {
    if (workflows?.length && !selectedId) {
      setSelectedId(workflows[0].id);
    }
  }, [workflows, selectedId]);

  useEffect(() => {
    const active = workflows?.find((w) => w.id === selectedId);
    const ver = active?.versions?.[0];
    if (ver && ver.nodes.length > 0) {
      setNodes(
        ver.nodes.map((n) => ({
          id: n.nodeKey,
          position: { x: n.positionX, y: n.positionY },
          data: { label: `${n.nodeType}: ${n.label}`, rawLabel: n.label, nodeType: n.nodeType },
        }))
      );
      setEdges(
        ver.edges.map((e) => ({
          id: e.edgeKey,
          source: e.sourceNodeKey,
          target: e.targetNodeKey,
          label: e.label,
        }))
      );
    }
  }, [selectedId, workflows, setNodes, setEdges]);

  const onConnect = useCallback(
    (params: Connection) => setEdges((eds) => addEdge(params, eds)),
    [setEdges]
  );

  const addNode = (kind: NodeKind) => {
    const id = `${kind.toLowerCase()}-${Date.now().toString(36).slice(-4)}`;
    setNodes((nds) => [
      ...nds,
      {
        id,
        position: { x: 120 + nds.length * 40, y: 220 },
        data: { label: `${kind}: New Step`, rawLabel: 'New Step', nodeType: kind },
      },
    ]);
  };

  const createWorkflow = useMutation({
    mutationFn: () => {
      const initial = nodes.length > 0 ? serializeGraph(nodes, edges) : serializeGraph(STARTER_NODES, STARTER_EDGES);
      return apiRequest<WorkflowRecord>('/workflows', {
        method: 'POST',
        body: JSON.stringify({ name: newName, ...initial }),
      });
    },
    onSuccess: (wf) => {
      setActionError(null);
      setNewName('');
      setSelectedId(wf.id);
      setStatusMsg('Workflow created.');
      void qc.invalidateQueries({ queryKey: ['workflows'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to create workflow'),
  });

  const saveGraph = useMutation({
    mutationFn: () =>
      apiRequest(`/workflows/${selectedId}/graph`, {
        method: 'PUT',
        body: JSON.stringify(serializeGraph(nodes, edges)),
      }),
    onSuccess: () => {
      setActionError(null);
      setStatusMsg('Workflow graph saved as new draft version.');
      void qc.invalidateQueries({ queryKey: ['workflows'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Failed to save workflow graph'),
  });

  const publishWorkflow = useMutation({
    mutationFn: () => apiRequest(`/workflows/${selectedId}/publish`, { method: 'POST' }),
    onSuccess: () => {
      setActionError(null);
      setStatusMsg('Workflow published!');
      void qc.invalidateQueries({ queryKey: ['workflows'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Workflow validation/publish failed'),
  });

  const executeWorkflow = useMutation({
    mutationFn: () =>
      apiRequest<{ id: string; status: string }>(`/workflows/${selectedId}/execute`, {
        method: 'POST',
        body: JSON.stringify({ input: { triggeredFrom: 'visual-builder' } }),
      }),
    onSuccess: (res) => {
      setActionError(null);
      setStatusMsg(`Execution ${res.id.slice(0, 8)} status: ${res.status}`);
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Workflow execution failed'),
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Visual Workflow Builder</h1>
          <p className="text-sm text-muted-foreground">Design node graphs with Trigger, RAG, LLM, Conditional, Tool, Human Approval, and Output nodes</p>
        </div>
        <div className="flex items-center gap-2">
          <Input
            className="w-48"
            placeholder="New workflow name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
          <Button onClick={() => createWorkflow.mutate()} disabled={!newName || createWorkflow.isPending}>
            Create New
          </Button>
        </div>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null}>
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <select
                className="rounded-md border border-border bg-background px-3 py-1.5 text-sm"
                value={selectedId}
                onChange={(e) => setSelectedId(e.target.value)}
              >
                {!(workflows || []).length && <option value="">No workflows saved yet</option>}
                {(workflows || []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} ({w.status})
                  </option>
                ))}
              </select>
              {statusMsg && <Badge tone="info">{statusMsg}</Badge>}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setNodes(STARTER_NODES);
                  setEdges(STARTER_EDGES);
                }}
              >
                Load Starter Template
              </Button>
              <Button size="sm" variant="outline" onClick={() => saveGraph.mutate()} disabled={!selectedId}>
                Save Graph
              </Button>
              <Button size="sm" variant="secondary" onClick={() => publishWorkflow.mutate()} disabled={!selectedId}>
                Validate & Publish
              </Button>
              <Button size="sm" onClick={() => executeWorkflow.mutate()} disabled={!selectedId}>
                Run Workflow
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(['TRIGGER', 'KNOWLEDGE_RETRIEVAL', 'LLM', 'TOOL', 'CONDITIONAL', 'HUMAN_APPROVAL', 'OUTPUT'] as NodeKind[]).map(
              (kind) => (
                <Button key={kind} size="sm" variant="outline" onClick={() => addNode(kind)}>
                  + {kind}
                </Button>
              )
            )}
          </div>

          <div className="h-[440px] w-full rounded-lg border border-border bg-background">
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              fitView
            >
              <Background />
              <Controls />
            </ReactFlow>
          </div>
        </Card>
      </StatePanel>
    </div>
  );
}
