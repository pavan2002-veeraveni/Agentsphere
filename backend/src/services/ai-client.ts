import { env } from '../config/env';
import { AppError } from '../utils/response';

export interface IngestDocumentInput {
  organization_id: string;
  knowledge_source_id: string;
  document_id: string;
  filename: string;
  mime_type: string;
  content_base64: string;
  chunk_size?: number;
  chunk_overlap?: number;
  embedding_model?: string;
  metadata?: Record<string, unknown>;
}

export interface IngestDocumentOutput {
  organization_id: string;
  document_id: string;
  sha256_hash: string;
  extracted_text_length: number;
  chunk_count: number;
  embedding_model: string;
  embedding_dimensions: number;
  chunks: Array<{
    chunk_index: number;
    content: string;
    token_count: number;
    vector: number[];
    metadata: Record<string, unknown>;
  }>;
  processing_ms: number;
}

export interface RetrieveKnowledgeInput {
  organization_id: string;
  query: string;
  knowledge_source_ids?: string[];
  top_k?: number;
  similarity_threshold?: number;
  metadata_filters?: Record<string, unknown>;
  chunks?: Array<{
    chunk_id: string;
    document_id: string;
    knowledge_source_id: string;
    filename: string;
    chunk_index: number;
    content: string;
    vector: number[];
    metadata: Record<string, unknown>;
  }>;
}

export interface RetrieveKnowledgeOutput {
  organization_id: string;
  query: string;
  matches: Array<{
    chunk_id: string;
    document_id: string;
    knowledge_source_id: string;
    filename: string;
    chunk_index: number;
    similarity: number;
    content: string;
    untrusted_context_notice: string;
    metadata: Record<string, unknown>;
  }>;
  total_candidates: number;
}

export interface ProviderGenerateInput {
  organization_id: string;
  provider_type: string;
  model: string;
  messages: Array<{ role: string; content: string }>;
  temperature?: number;
  max_tokens?: number;
  timeout_ms?: number;
  max_retries?: number;
  fallback_provider?: string | null;
  api_key?: string | null;
  base_url?: string | null;
  tools?: Array<Record<string, unknown>>;
}

export interface ProviderGenerateOutput {
  provider_used: string;
  model: string;
  content: string;
  tool_calls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  finish_reason: string;
  usage: {
    prompt_tokens: number | null;
    completion_tokens: number | null;
    total_tokens: number | null;
    usage_reported_by_provider: boolean;
    is_estimated_usage: boolean;
  };
  latency_ms: number;
  fallback_used: boolean;
}

export interface AiServiceClient {
  ingestDocument(input: IngestDocumentInput): Promise<IngestDocumentOutput>;
  deleteDocumentVectors(organizationId: string, documentId: string): Promise<void>;
  retrieveKnowledge(input: RetrieveKnowledgeInput): Promise<RetrieveKnowledgeOutput>;
  generateCompletion(input: ProviderGenerateInput): Promise<ProviderGenerateOutput>;
  checkProviderHealth(input: {
    provider_type: string;
    model?: string;
    api_key?: string | null;
    base_url?: string | null;
  }): Promise<{ provider_type: string; status: string; latency_ms: number | null; detail: string }>;
  runEvaluation?(input: {
    organization_id: string;
    provider_type: string;
    model: string;
    cases: Array<{ case_id: string; prompt: string; expected_keywords: string[] }>;
  }): Promise<{
    organization_id: string;
    score: number;
    passed_cases: number;
    total_cases: number;
    details: Array<{ case_id: string; passed: boolean; output: string; matched_keywords: string[] }>;
  }>;
}

async function callAiService<T>(path: string, method: 'POST' | 'DELETE', body?: unknown): Promise<T> {
  const baseUrl = (process.env.AI_SERVICE_URL || env.aiServiceUrl).replace(/\/$/, '');
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN || env.internalServiceToken;
  const url = `${baseUrl}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Token': internalToken,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw new AppError(503, 'AI_SERVICE_UNAVAILABLE', `Python AI service is unreachable at ${url}`, {
      cause: err instanceof Error ? err.message : String(err),
    });
  }

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    throw new AppError(
      response.status >= 500 ? 502 : response.status,
      'AI_SERVICE_ERROR',
      String(data.detail || `AI service returned HTTP ${response.status}`),
      data
    );
  }
  return data as T;
}

const defaultAiClient: AiServiceClient = {
  ingestDocument: (input) => callAiService<IngestDocumentOutput>('/api/v1/ingest', 'POST', input),
  deleteDocumentVectors: async (organizationId, documentId) => {
    await callAiService(
      `/api/v1/documents/${encodeURIComponent(documentId)}?organization_id=${encodeURIComponent(organizationId)}`,
      'DELETE'
    );
  },
  retrieveKnowledge: (input) => callAiService<RetrieveKnowledgeOutput>('/api/v1/retrieve', 'POST', input),
  generateCompletion: (input) =>
    callAiService<ProviderGenerateOutput>('/api/v1/providers/generate', 'POST', input),
  checkProviderHealth: (input) => callAiService('/api/v1/providers/health', 'POST', input),
  runEvaluation: (input) => callAiService('/api/v1/evaluations/run', 'POST', input),
};

let activeAiClient: AiServiceClient = defaultAiClient;

export function getAiClient(): AiServiceClient {
  return activeAiClient;
}

export function setAiClient(client: AiServiceClient): void {
  activeAiClient = client;
}

export function resetAiClient(): void {
  activeAiClient = defaultAiClient;
}
