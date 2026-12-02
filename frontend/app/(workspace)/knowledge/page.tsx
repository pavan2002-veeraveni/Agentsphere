'use client';

import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/services/api-client';
import { Badge, Button, Card, Input, StatePanel } from '@/components/ui/primitives';

interface DocItem {
  id: string;
  filename: string;
  mimeType: string;
  fileSizeBytes: number;
  status: string;
  chunkCount: number;
  knowledgeSource?: { name: string };
}

interface SearchMatch {
  chunk_id: string;
  filename: string;
  similarity: number;
  content: string;
}

export default function KnowledgePage() {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<SearchMatch[] | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const { data: docs, isLoading, error } = useQuery({
    queryKey: ['knowledge-documents'],
    queryFn: () => apiRequest<DocItem[]>('/knowledge/documents'),
  });

  const uploadDoc = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error('Select a file first');
      const form = new FormData();
      form.append('file', file);
      return apiRequest('/knowledge/documents', { method: 'POST', body: form });
    },
    onSuccess: () => {
      setFile(null);
      setUploadError(null);
      void qc.invalidateQueries({ queryKey: ['knowledge-documents'] });
    },
    onError: (err) => setUploadError(err instanceof Error ? err.message : 'Upload failed'),
  });

  const reindexDoc = useMutation({
    mutationFn: (id: string) => apiRequest(`/knowledge/documents/${id}/reindex`, { method: 'POST' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['knowledge-documents'] }),
  });

  const deleteDoc = useMutation({
    mutationFn: (id: string) => apiRequest(`/knowledge/documents/${id}`, { method: 'DELETE' }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['knowledge-documents'] }),
  });

  const searchKnowledge = useMutation({
    mutationFn: () =>
      apiRequest<{ matches: SearchMatch[] }>('/knowledge/search', {
        method: 'POST',
        body: JSON.stringify({ query: searchQuery, topK: 5 }),
      }),
    onSuccess: (res) => setSearchResults(res.matches),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Knowledge Management</h1>
        <p className="text-sm text-muted-foreground">Upload PDF, DOCX, TXT, Markdown, or CSV documents for tenant-isolated RAG indexing</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 space-y-3">
          <h2 className="font-semibold text-sm">Upload Document</h2>
          {uploadError && <p className="text-xs text-destructive">{uploadError}</p>}
          <input
            type="file"
            accept=".pdf,.docx,.txt,.md,.csv"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
            className="block w-full text-xs"
          />
          <Button onClick={() => uploadDoc.mutate()} disabled={!file || uploadDoc.isPending}>
            {uploadDoc.isPending ? 'Ingesting & Embedding...' : 'Upload & Index'}
          </Button>
        </Card>

        <Card className="p-5 space-y-3">
          <h2 className="font-semibold text-sm">Tenant Semantic Search</h2>
          <div className="flex gap-2">
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search SLA policy, escalation rules..."
            />
            <Button onClick={() => searchKnowledge.mutate()} disabled={!searchQuery || searchKnowledge.isPending}>
              Search
            </Button>
          </div>
          {searchResults && (
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {searchResults.length === 0 ? (
                <p className="text-xs text-muted-foreground">No matching chunks found in your organization.</p>
              ) : (
                searchResults.map((m) => (
                  <div key={m.chunk_id} className="rounded border border-border p-2.5 text-xs space-y-1">
                    <div className="flex justify-between font-medium">
                      <span>{m.filename}</span>
                      <Badge tone="info">Score: {m.similarity}</Badge>
                    </div>
                    <p className="text-muted-foreground">{m.content}</p>
                  </div>
                ))
              )}
            </div>
          )}
        </Card>
      </div>

      <StatePanel loading={isLoading} error={error instanceof Error ? error.message : null} empty={!docs?.length}>
        <Card className="p-5 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="py-2">Filename</th>
                <th className="py-2">Source</th>
                <th className="py-2">Status</th>
                <th className="py-2">Chunks</th>
                <th className="py-2">Size</th>
                <th className="py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(docs || []).map((doc) => (
                <tr key={doc.id} className="border-b border-border/50 last:border-0">
                  <td className="py-2 font-medium">{doc.filename}</td>
                  <td className="py-2 text-xs text-muted-foreground">{doc.knowledgeSource?.name || 'Default'}</td>
                  <td className="py-2">
                    <Badge tone={doc.status === 'INDEXED' ? 'success' : doc.status === 'FAILED' ? 'danger' : 'warning'}>
                      {doc.status}
                    </Badge>
                  </td>
                  <td className="py-2">{doc.chunkCount}</td>
                  <td className="py-2 text-xs">{doc.fileSizeBytes} B</td>
                  <td className="py-2 flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => reindexDoc.mutate(doc.id)}>
                      Re-index
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => deleteDoc.mutate(doc.id)}>
                      Delete
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </StatePanel>
    </div>
  );
}
