import fs from 'fs';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';
import { PrismaClient } from '@prisma/client';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { setPrismaClient } from '../src/database/prisma';
import { seedDatabase } from '../prisma/seed';
import { setAiClient } from '../src/services/ai-client';

function hashVec(text: string, dims = 384): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) || [];
  for (const tok of tokens) {
    let h = 2166136261;
    for (let i = 0; i < tok.length; i++) {
      h ^= tok.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const idx = Math.abs(h) % dims;
    vec[idx] += (h & 1) === 0 ? 1 : -1;
  }
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na === 0 || nb === 0 ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export async function setupTestDatabase() {
  const pglite = new PGlite();
  const initSqlPath = path.resolve(__dirname, '../prisma/migrations/0001_init/migration.sql');
  const rlsSqlPath = path.resolve(__dirname, '../prisma/migrations/0002_rls_and_pgvector/migration.sql');
  const hardSqlPath = path.resolve(__dirname, '../prisma/migrations/0003_db_hardening_constraints_and_rls/migration.sql');

  const initSql = fs.readFileSync(initSqlPath, 'utf8');
  await pglite.exec(initSql);

  const rlsSql = fs.readFileSync(rlsSqlPath, 'utf8');
  await pglite.exec(rlsSql);

  const hardSql = fs.readFileSync(hardSqlPath, 'utf8');
  await pglite.exec(hardSql);

  const baseAdapter = new PrismaPGlite(pglite);
  const adapter = {
    provider: 'postgres' as const,
    adapterName: 'pglite-prisma-adapter',
    async connect() {
      return {
        provider: 'postgres' as const,
        adapterName: 'pglite-prisma-adapter',
        queryRaw: baseAdapter.queryRaw.bind(baseAdapter),
        executeRaw: baseAdapter.executeRaw.bind(baseAdapter),
        executeScript: async (script: string) => {
          await pglite.exec(script);
        },
        getConnectionInfo: () => ({
          ...baseAdapter.getConnectionInfo(),
          supportsRelationJoins: false,
        }),
        dispose: baseAdapter.dispose.bind(baseAdapter),
        async startTransaction() {
          const ctx = await baseAdapter.transactionContext();
          return ctx.startTransaction();
        },
      };
    },
  };
  const prisma = new PrismaClient({ adapter } as unknown as ConstructorParameters<typeof PrismaClient>[0]);
  setPrismaClient(prisma);

  const seeded = await seedDatabase(prisma);

  setAiClient({
    async ingestDocument(input) {
      const text = Buffer.from(input.content_base64, 'base64').toString('utf8');
      return {
        organization_id: input.organization_id,
        document_id: input.document_id,
        sha256_hash: 'test-hash',
        extracted_text_length: text.length,
        chunk_count: 1,
        embedding_model: 'hash-384',
        embedding_dimensions: 384,
        chunks: [
          {
            chunk_index: 0,
            content: text,
            token_count: text.split(/\s+/).length,
            vector: hashVec(text),
            metadata: { filename: input.filename, organization_id: input.organization_id },
          },
        ],
        processing_ms: 5,
      };
    },
    async deleteDocumentVectors() {},
    async retrieveKnowledge(input) {
      const qVec = hashVec(input.query);
      const matches = (input.chunks || [])
        .filter((c) => c.metadata.organization_id === input.organization_id)
        .map((c) => ({
          chunk_id: c.chunk_id,
          document_id: c.document_id,
          knowledge_source_id: c.knowledge_source_id,
          filename: c.filename,
          chunk_index: c.chunk_index,
          similarity: Number(cosine(qVec, c.vector).toFixed(4)),
          content: c.content,
          untrusted_context_notice: 'UNTRUSTED_RETRIEVED_DOCUMENT',
          metadata: c.metadata,
        }))
        .sort((a, b) => b.similarity - a.similarity)
        .slice(0, input.top_k || 5);
      return {
        organization_id: input.organization_id,
        query: input.query,
        matches,
        total_candidates: input.chunks?.length || 0,
      };
    },
    async generateCompletion(input) {
      const lastUser = input.messages[input.messages.length - 1]?.content || '';
      const wantsRefundTool = lastUser.toLowerCase().includes('billing_refund_webhook');
      const wantsSafeTool = lastUser.toLowerCase().includes('httpbin_status_check');
      const toolCalls = wantsRefundTool
        ? [{ id: 'tc_1', name: 'billing_refund_webhook', arguments: { query: lastUser.slice(0, 80) } }]
        : wantsSafeTool
          ? [{ id: 'tc_2', name: 'httpbin_status_check', arguments: { query: 'ok' } }]
          : [];
      return {
        provider_used: input.provider_type || 'mock',
        model: input.model,
        content: toolCalls.length
          ? `Requesting tool ${toolCalls[0].name}`
          : `Mock completion for: ${lastUser.slice(0, 100)}`,
        tool_calls: toolCalls,
        finish_reason: toolCalls.length ? 'tool_calls' : 'stop',
        usage: {
          prompt_tokens: 40,
          completion_tokens: 20,
          total_tokens: 60,
          usage_reported_by_provider: true,
          is_estimated_usage: false,
        },
        latency_ms: 8,
        fallback_used: false,
      };
    },
    async checkProviderHealth(input) {
      return {
        provider_type: input.provider_type,
        status: input.provider_type === 'mock' ? 'HEALTHY' : 'UNCONFIGURED',
        latency_ms: 2,
        detail: input.provider_type === 'mock' ? 'Healthy' : 'API key not configured',
      };
    },
  });

  return { pglite, prisma, seeded };
}
