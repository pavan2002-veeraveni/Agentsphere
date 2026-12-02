import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { setupTestDatabase } from './test-harness';

let app: ReturnType<typeof createApp>;
let ownerToken: string;
let operatorToken: string;
let acmeAgentId: string;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  await setupTestDatabase();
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

describe('Orchestration Engine, Human Approvals, Knowledge & Workflows', () => {
  it('completes a RAG-grounded agent execution and supports idempotency keys', async () => {
    const idemp = 'exec-idemp-key-001';
    const first = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .set('Idempotency-Key', idemp)
      .send({ agentId: acmeAgentId, prompt: 'What is our P1 incident response SLA?' });

    expect(first.status).toBe(201);
    expect(first.body.data.status).toBe('COMPLETED');
    expect(first.body.data.totalTokens).toBeGreaterThan(0);
    expect(first.body.data.steps.length).toBeGreaterThanOrEqual(2);

    const replay = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .set('Idempotency-Key', idemp)
      .send({ agentId: acmeAgentId, prompt: 'What is our P1 incident response SLA?' });
    expect(replay.status).toBe(200);
    expect(replay.body.meta.idempotentReplay).toBe(true);
    expect(replay.body.data.id).toBe(first.body.data.id);
  });

  it('pauses execution on high-risk tool call, rejects duplicate approvals, and resumes safely', async () => {
    const execRes = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({
        agentId: acmeAgentId,
        prompt: 'Please call billing_refund_webhook for customer refund $600.',
      });

    expect(execRes.status).toBe(201);
    expect(execRes.body.data.status).toBe('WAITING_FOR_APPROVAL');
    const approvalId = execRes.body.data.approvalRequests[0].id;
    const executionId = execRes.body.data.id;

    // Rejecting cancels execution cleanly
    const rejectRes = await request(app)
      .post(`/api/v1/approvals/${approvalId}/reject`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ comment: 'Amount exceeds policy without VP sign-off' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.data.executionStatus).toBe('CANCELLED');

    // Duplicate decision is safely rejected with 409 Conflict
    const dupRes = await request(app)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ comment: 'Trying duplicate approve' });
    expect(dupRes.status).toBe(409);

    const detail = await request(app)
      .get(`/api/v1/executions/${executionId}`)
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(detail.body.data.status).toBe('CANCELLED');
  });

  it('creates, graphs, publishes, and executes a multi-step visual workflow pausing at Human Approval node', async () => {
    const wfCreate = await request(app)
      .post('/api/v1/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'Automated Incident Review',
        nodes: [
          { nodeKey: 't1', nodeType: 'TRIGGER', label: 'Start', positionX: 0, positionY: 0 },
          { nodeKey: 'l1', nodeType: 'LLM', label: 'Analyze Incident', positionX: 200, positionY: 0 },
          { nodeKey: 'h1', nodeType: 'HUMAN_APPROVAL', label: 'Approve Remediation', positionX: 400, positionY: 0 },
          { nodeKey: 'o1', nodeType: 'OUTPUT', label: 'Finish', positionX: 600, positionY: 0 },
        ],
        edges: [
          { edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'l1' },
          { edgeKey: 'e2', sourceNodeKey: 'l1', targetNodeKey: 'h1' },
          { edgeKey: 'e3', sourceNodeKey: 'h1', targetNodeKey: 'o1' },
        ],
      });
    expect(wfCreate.status).toBe(201);
    const wfId = wfCreate.body.data.id;

    const pub = await request(app)
      .post(`/api/v1/workflows/${wfId}/publish`)
      .set('Authorization', `Bearer ${ownerToken}`);
    expect(pub.status).toBe(200);

    const exec = await request(app)
      .post(`/api/v1/workflows/${wfId}/execute`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ input: { incident: 'DB CPU spike' } });
    expect(exec.status).toBe(201);
    expect(exec.body.data.status).toBe('WAITING_FOR_APPROVAL');
    const approvalId = exec.body.data.approvalRequests[0].id;

    const approve = await request(app)
      .post(`/api/v1/approvals/${approvalId}/approve`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ comment: 'Approved remediation' });
    expect(approve.status).toBe(200);
    expect(approve.body.data.executionStatus).toBe('COMPLETED');
  });

  it('executes KNOWLEDGE_RETRIEVAL, CONDITIONAL, and LLM workflow nodes with token accounting', async () => {
    const wfCreate = await request(app)
      .post('/api/v1/workflows')
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({
        name: 'RAG + Conditional Pipeline',
        nodes: [
          { nodeKey: 't1', nodeType: 'TRIGGER', label: 'Start', positionX: 0, positionY: 0 },
          { nodeKey: 'r1', nodeType: 'KNOWLEDGE_RETRIEVAL', label: 'Lookup SLA', positionX: 180, positionY: 0, config: { topK: 2 } },
          { nodeKey: 'c1', nodeType: 'CONDITIONAL', label: 'Check SLA Match', positionX: 360, positionY: 0, config: { contains: 'sla' } },
          { nodeKey: 'l1', nodeType: 'LLM', label: 'Summarize SLA', positionX: 540, positionY: 0 },
          { nodeKey: 'o1', nodeType: 'OUTPUT', label: 'Finish', positionX: 720, positionY: 0 },
        ],
        edges: [
          { edgeKey: 'e1', sourceNodeKey: 't1', targetNodeKey: 'r1' },
          { edgeKey: 'e2', sourceNodeKey: 'r1', targetNodeKey: 'c1' },
          { edgeKey: 'e3', sourceNodeKey: 'c1', targetNodeKey: 'l1' },
          { edgeKey: 'e4', sourceNodeKey: 'l1', targetNodeKey: 'o1' },
        ],
      });
    expect(wfCreate.status).toBe(201);
    const wfId = wfCreate.body.data.id;

    await request(app).post(`/api/v1/workflows/${wfId}/publish`).set('Authorization', `Bearer ${ownerToken}`);
    const exec = await request(app)
      .post(`/api/v1/workflows/${wfId}/execute`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({ input: { query: '15-minute P1 incident response SLA' } });

    expect(exec.status).toBe(201);
    expect(exec.body.data.status).toBe('COMPLETED');
    expect(exec.body.data.totalTokens).toBeGreaterThan(0);
    expect(exec.body.data.steps.length).toBe(5);
  });
});
