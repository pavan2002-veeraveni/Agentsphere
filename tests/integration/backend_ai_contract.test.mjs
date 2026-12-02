/**
 * Cross-Service Integration Contract Test (Backend <-> Python AI Service)
 * Run against live services:
 *   BACKEND_URL=http://127.0.0.1:4000 AI_SERVICE_URL=http://127.0.0.1:8001 node tests/integration/backend_ai_contract.test.mjs
 */
import assert from 'node:assert/strict';

const BACKEND_URL = process.env.BACKEND_URL || 'http://127.0.0.1:4000';
const AI_SERVICE_URL = process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001';

async function run() {
  const aiHealth = await fetch(`${AI_SERVICE_URL}/health`).then((r) => r.json());
  assert.equal(aiHealth.status, 'ok', 'AI service health must be ok');

  const beHealth = await fetch(`${BACKEND_URL}/health`).then((r) => r.json());
  assert.equal(beHealth.success, true);
  assert.equal(beHealth.data.status, 'ok', 'Backend health must be ok');

  const loginRes = await fetch(`${BACKEND_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@acme.ai', password: 'Password123!' }),
  });
  assert.equal(loginRes.status, 200);
  const loginJson = await loginRes.json();
  const token = loginJson.data.accessToken;

  const agentsRes = await fetch(`${BACKEND_URL}/api/v1/agents`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(agentsRes.status, 200);
  const agents = (await agentsRes.json()).data;
  assert.ok(agents.length > 0, 'Seeded Acme agent must exist');

  const execRes = await fetch(`${BACKEND_URL}/api/v1/executions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      agentId: agents[0].id,
      prompt: 'Summarize our P1 SLA policy for integration verification.',
    }),
  });
  assert.equal(execRes.status, 201);
  const execJson = await execRes.json();
  assert.equal(execJson.data.status, 'COMPLETED');
  assert.ok(execJson.data.totalTokens > 0);
  console.log('PASS: Cross-service integration contract verified', {
    executionId: execJson.data.id,
    tokens: execJson.data.totalTokens,
  });
}

run().catch((err) => {
  console.error('FAIL: Integration contract test failed:', err);
  process.exit(1);
});
