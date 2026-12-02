'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

interface ApprovalItem {
  id: string;
  requestedAction: string;
  riskLevel: string;
  reason: string;
  status: string;
  reviewerComment?: string;
  expiresAt: string;
  actionPayload: unknown;
  execution: { id: string; status: string; agent?: { name: string } | null };
}

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const [comments, setComments] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);

  const { data: approvals, isLoading, error } = useQuery({
    queryKey: ['approvals'],
    queryFn: () => apiRequest<ApprovalItem[]>('/approvals'),
  });

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      apiRequest(`/approvals/${id}/${decision}`, {
        method: 'POST',
        body: JSON.stringify({ comment: comments[id] || '' }),
      }),
    onSuccess: () => {
      setActionError(null);
      void qc.invalidateQueries({ queryKey: ['approvals'] });
      void qc.invalidateQueries({ queryKey: ['executions'] });
    },
    onError: (err) => setActionError(err instanceof Error ? err.message : 'Decision failed'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Human Approval Queue</h1>
        <p className="text-sm text-muted-foreground">Review and approve or reject high-risk agent tool calls and workflow gates</p>
      </div>

      {actionError && <Card className="p-3 bg-destructive/15 text-destructive text-xs">{actionError}</Card>}

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!approvals?.length}>
        <div className="space-y-4">
          {(approvals || []).map((item) => (
            <Card key={item.id} className="p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold">{item.requestedAction}</h3>
                  <p className="text-xs text-muted-foreground">
                    Agent: {item.execution.agent?.name || 'Workflow'} · Execution: {item.execution.id.slice(0, 8)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Badge tone={item.riskLevel === 'HIGH' || item.riskLevel === 'CRITICAL' ? 'danger' : 'warning'}>
                    Risk: {item.riskLevel}
                  </Badge>
                  <Badge
                    tone={
                      item.status === 'APPROVED'
                        ? 'success'
                        : item.status === 'PENDING'
                          ? 'warning'
                          : 'danger'
                    }
                  >
                    {item.status}
                  </Badge>
                </div>
              </div>
              <p className="text-xs">{item.reason}</p>
              <pre className="rounded bg-muted p-2.5 text-xs overflow-x-auto">
                {JSON.stringify(item.actionPayload, null, 2)}
              </pre>
              {item.status === 'PENDING' ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="flex-1 min-w-[200px]"
                    placeholder="Reviewer comment..."
                    value={comments[item.id] || ''}
                    onChange={(e) => setComments((p) => ({ ...p, [item.id]: e.target.value }))}
                  />
                  <Button size="sm" onClick={() => decide.mutate({ id: item.id, decision: 'approve' })}>
                    Approve & Resume
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => decide.mutate({ id: item.id, decision: 'reject' })}>
                    Reject
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  Reviewer Comment: {item.reviewerComment || 'None'}
                </p>
              )}
            </Card>
          ))}
        </div>
      </StatePanel>
    </div>
  );
}
