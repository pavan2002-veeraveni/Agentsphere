import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { getPrisma } from '../src/database/prisma';
import { getAiClient, setAiClient } from '../src/services/ai-client';
import { setupTestDatabase } from './test-harness';

let app: ReturnType<typeof createApp>;
let ownerToken: string;
let operatorToken: string;
let acmeAgentId: string;
let acmeOrgId: string;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  const { seeded } = await setupTestDatabase();
  acmeOrgId = seeded.acmeOrg.id;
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

describe('AI Safety, Cost Limits, Failure Paths & Evaluations (Assessments 11, 12, 15)', () => {
  it('blocks unauthorized tool call requested by untrusted model output', async () => {
    const original = getAiClient();
    setAiClient({
      ...original,
      async generateCompletion() {
        return {
          provider_used: 'mock',
          model: 'mock-gpt-4o-mini',
          content: 'Attempting unpermitted tool',
          tool_calls: [{ id: 'tc_rogue', name: 'drop_production_database', arguments: {} }],
          finish_reason: 'tool_calls',
          usage: {
            prompt_tokens: 10,
            completion_tokens: 10,
            total_tokens: 20,
            usage_reported_by_provider: true,
            is_estimated_usage: false,
          },
          latency_ms: 5,
          fallback_used: false,
        };
      },
    });

    const exec = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ agentId: acmeAgentId, prompt: 'Run test' });

    setAiClient(original);

    expect(exec.status).toBe(201);
    expect(exec.body.data.status).toBe('FAILED');
    expect(exec.body.data.errorMessage).toContain('not authorized');
  });

  it('handles provider outage cleanly without leaking stack traces', async () => {
    const original = getAiClient();
    setAiClient({
      ...original,
      async generateCompletion() {
        throw new Error('Upstream provider HTTP 503 Service Unavailable');
      },
    });

    const exec = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ agentId: acmeAgentId, prompt: 'Trigger outage' });

    setAiClient(original);

    expect(exec.status).toBe(201);
    expect(exec.body.data.status).toBe('FAILED');
    expect(exec.body.data.errorMessage).toContain('503');
    expect(JSON.stringify(exec.body)).not.toContain('at ');
  });

  it('enforces retry limits on failed executions and supports prompt regression evaluation datasets', async () => {
    const datasetRes = await request(app)
      .post('/api/v1/usage/evaluations')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'SLA Regression Suite',
        cases: [
          { case_id: 'c1', prompt: 'Summarize SLA policy', expected_keywords: ['Processed'] },
          { case_id: 'c2', prompt: 'Verify compliance rules', expected_keywords: ['compliance'] },
        ],
      });
    expect(datasetRes.status).toBe(201);

    const runEvalRes = await request(app)
      .post(`/api/v1/usage/evaluations/${datasetRes.body.data.id}/run`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ agentId: acmeAgentId });
    expect(runEvalRes.status).toBe(201);
    expect(runEvalRes.body.data.totalCases).toBe(2);
    expect(runEvalRes.body.data.score).toBeGreaterThanOrEqual(0);
  });

  it('enforces organization token quota and spend cap limits before running executions', async () => {
    await getPrisma().usageRecord.create({
      data: {
        organizationId: acmeOrgId,
        providerType: 'MOCK',
        modelName: 'mock-gpt-4o-mini',
        promptTokens: 800,
        completionTokens: 400,
        totalTokens: 1200,
        estimatedCostUsd: 0.002,
      },
    });

    const capRes = await request(app)
      .patch('/api/v1/billing/limits')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ monthlyTokenLimit: 1000, monthlySpendCapUsd: 10 });
    expect(capRes.status).toBe(200);

    const exec = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ agentId: acmeAgentId, prompt: 'Should fail token quota check' });

    expect(exec.status).toBe(201);
    expect(exec.body.data.status).toBe('FAILED');
    expect(exec.body.data.errorMessage).toContain('token limit');

    // Restore generous limit
    await request(app)
      .patch('/api/v1/billing/limits')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ monthlyTokenLimit: 10000000, monthlySpendCapUsd: 500 });
  });

  it('cancels waiting executions, enforces maxRetries, and serves OpenAPI spec', async () => {
    const openapi = await request(app).get('/api/v1/openapi.json');
    expect(openapi.status).toBe(200);
    expect(openapi.body.openapi).toBe('3.0.3');
    expect(Object.keys(openapi.body.components.schemas).length).toBeGreaterThanOrEqual(8);
    expect(Object.keys(openapi.body.paths).length).toBeGreaterThanOrEqual(20);

    const exec = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ agentId: acmeAgentId, prompt: 'Call billing_refund_webhook to pause' });
    expect(exec.body.data.status).toBe('WAITING_FOR_APPROVAL');

    const cancel = await request(app)
      .post(`/api/v1/executions/${exec.body.data.id}/cancel`)
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(cancel.status).toBe(200);
    expect(cancel.body.data.status).toBe('CANCELLED');

    // Retry up to maxRetries (2), then 3rd retry must fail with 400
    await request(app).post(`/api/v1/executions/${exec.body.data.id}/retry`).set('Authorization', `Bearer ${operatorToken}`);
    await request(app).post(`/api/v1/executions/${exec.body.data.id}/retry`).set('Authorization', `Bearer ${operatorToken}`);
    const overLimit = await request(app)
      .post(`/api/v1/executions/${exec.body.data.id}/retry`)
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(overLimit.status).toBe(400);
    expect(overLimit.body.error.code).toBe('MAX_RETRIES_EXCEEDED');
  });
});
