import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { withTenantContext } from '../src/database/prisma';
import { invokeRegisteredTool } from '../src/services/orchestration-engine';
import { setupTestDatabase } from './test-harness';

let app: ReturnType<typeof createApp>;
let pgliteRef: Awaited<ReturnType<typeof setupTestDatabase>>['pglite'];
let prismaRef: Awaited<ReturnType<typeof setupTestDatabase>>['prisma'];
let acmeOrgId: string;
let globexOrgId: string;
let ownerToken: string;
let operatorToken: string;
let acmeAgentId: string;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  const ctx = await setupTestDatabase();
  pgliteRef = ctx.pglite;
  prismaRef = ctx.prisma;
  acmeOrgId = ctx.seeded.acmeOrg.id;
  globexOrgId = ctx.seeded.globexOrg.id;
  app = createApp();

  const ownerRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@acme.ai', password: 'Password123!' });
  ownerToken = ownerRes.body.data.accessToken;

  const opRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'operator@acme.ai', password: 'Password123!' });
  operatorToken = opRes.body.data.accessToken;

  const agentsRes = await request(app)
    .get('/api/v1/agents')
    .set('Authorization', `Bearer ${ownerToken}`);
  acmeAgentId = agentsRes.body.data[0].id;
});

describe('PostgreSQL Migrations, RLS Isolation, Constraints, Concurrency & Privacy', () => {
  it('verifies all 42 tables exist in PostgreSQL public schema after migrations', async () => {
    const res = await pgliteRef.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    expect(Number(res.rows[0].count)).toBeGreaterThanOrEqual(42);
  });

  it('enforces PostgreSQL FORCE ROW LEVEL SECURITY even without WHERE clauses', async () => {
    // Under Globex tenant context, queries without WHERE must return ZERO Acme rows
    await withTenantContext(globexOrgId, async (tx) => {
      const visibleAgents = await tx.$queryRawUnsafe<Array<{ organization_id: string }>>(
        `SELECT organization_id::text FROM agents`
      );
      expect(visibleAgents.every((r) => r.organization_id === globexOrgId)).toBe(true);

      const visibleDocs = await tx.$queryRawUnsafe<Array<{ organization_id: string }>>(
        `SELECT organization_id::text FROM documents`
      );
      expect(visibleDocs.every((r) => r.organization_id === globexOrgId)).toBe(true);

      const visibleCreds = await tx.$queryRawUnsafe<Array<{ organization_id: string }>>(
        `SELECT organization_id::text FROM encrypted_tool_credentials`
      );
      expect(visibleCreds.length).toBe(0);

      // Attempting to INSERT a row for Acme while inside Globex RLS context must fail WITH CHECK
      await expect(
        tx.$executeRawUnsafe(
          `INSERT INTO knowledge_sources (id, organization_id, name, source_type, chunk_size, chunk_overlap, embedding_model, updated_at)
           VALUES (gen_random_uuid(), $1::uuid, 'RLS Breach', 'UPLOAD', 500, 80, 'hash-384', now())`,
          acmeOrgId
        )
      ).rejects.toThrow();
    });
  });

  it('enforces SQL CHECK constraints and unique idempotency constraints at the DB layer', async () => {
    await expect(
      pgliteRef.query(`UPDATE usage_limits SET monthly_token_limit = 0 WHERE organization_id = $1`, [acmeOrgId])
    ).rejects.toThrow();

    await expect(
      pgliteRef.query(
        `INSERT INTO usage_records (id, organization_id, provider_type, model_name, total_tokens)
         VALUES (gen_random_uuid(), $1::uuid, 'MOCK', 'mock-gpt-4o-mini', -5)`,
        [acmeOrgId]
      )
    ).rejects.toThrow();

    // Tool call idempotency deduplicates repeated calls inside an execution
    const exec = await prismaRef.execution.findFirst({ where: { organizationId: acmeOrgId } });
    const tool = await prismaRef.toolRegistry.findFirst({
      where: { organizationId: acmeOrgId, adapterType: 'http', riskLevel: 'LOW' },
    });
    expect(exec).toBeTruthy();
    expect(tool).toBeTruthy();

    await prismaRef.toolRegistry.update({ where: { id: tool!.id }, data: { adapterType: 'simulated' } });
    const first = await invokeRegisteredTool(exec!.id, acmeOrgId, tool!.id, { q: '1' }, 'tool-idemp-1');
    const second = await invokeRegisteredTool(exec!.id, acmeOrgId, tool!.id, { q: '1' }, 'tool-idemp-1');
    expect(second).toEqual(first);
    const callCount = await prismaRef.executionToolCall.count({
      where: { executionId: exec!.id, idempotencyKey: 'tool-idemp-1' },
    });
    expect(callCount).toBe(1);
  });

  it('prevents concurrent duplicate approvals via atomic conditional update', async () => {
    const execRes = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ agentId: acmeAgentId, prompt: 'Use tool billing_refund_webhook for concurrent test' });
    expect(execRes.status).toBe(201);
    const approvalId = execRes.body.data.approvalRequests[0].id;

    // Make tool simulated so resume completes cleanly without network
    const highTool = await prismaRef.toolRegistry.findFirst({
      where: { organizationId: acmeOrgId, slug: 'billing_refund_webhook' },
    });
    if (highTool) {
      await prismaRef.toolRegistry.update({ where: { id: highTool.id }, data: { adapterType: 'simulated' } });
    }

    const [resA, resB] = await Promise.all([
      request(app).post(`/api/v1/approvals/${approvalId}/approve`).set('Authorization', `Bearer ${operatorToken}`).send({ comment: 'Race A' }),
      request(app).post(`/api/v1/approvals/${approvalId}/approve`).set('Authorization', `Bearer ${operatorToken}`).send({ comment: 'Race B' }),
    ]);

    const statuses = [resA.status, resB.status].sort();
    expect(statuses).toEqual([200, 409]);

    const approvalEvents = await prismaRef.approvalEvent.count({
      where: { approvalRequestId: approvalId, eventType: 'APPROVED' },
    });
    expect(approvalEvents).toBe(1);
  });

  it('never leaks encrypted secrets, password hashes, or API key hashes in REST responses', async () => {
    const [providers, tools, keys, audit, admin] = await Promise.all([
      request(app).get('/api/v1/providers').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/tools').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/organizations/api-keys').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/audit').set('Authorization', `Bearer ${ownerToken}`),
      request(app).get('/api/v1/admin/overview').set('Authorization', `Bearer ${ownerToken}`),
    ]);

    const combined = JSON.stringify([providers.body, tools.body, keys.body, audit.body, admin.body]);
    expect(combined).not.toContain('encryptedApiKey');
    expect(combined).not.toContain('encryptedValue');
    expect(combined).not.toContain('passwordHash');
    expect(combined).not.toContain('keyHash');
    expect(combined).not.toContain('acme-webhook-signing-secret-demo');
  });
});
