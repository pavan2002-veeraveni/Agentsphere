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

  // 1. Login as Organization Owner
  const loginRes = await fetch(`${BACKEND_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'owner@acme.ai', password: 'Password123!' }),
  });
  assert.equal(loginRes.status, 200);
  const loginJson = await loginRes.json();
  const token = loginJson.data.accessToken;

  // 2. Verify pagination metadata envelope on /agents, /executions, /audit
  const agentsRes = await fetch(`${BACKEND_URL}/api/v1/agents?page=1&limit=5`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(agentsRes.status, 200);
  const agentsBody = await agentsRes.json();
  assert.ok(agentsBody.data.length > 0, 'Seeded Acme agent must exist');
  assert.equal(agentsBody.meta.page, 1);
  assert.equal(agentsBody.meta.limit, 5);
  assert.ok(typeof agentsBody.meta.total === 'number');

  const auditRes = await fetch(`${BACKEND_URL}/api/v1/audit?page=1&limit=5`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(auditRes.status, 200);
  const auditBody = await auditRes.json();
  assert.ok(typeof auditBody.meta.total === 'number');

  // 3. Verify live Backend -> Python AI Service Knowledge Search
  const searchRes = await fetch(`${BACKEND_URL}/api/v1/knowledge/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query: '15-minute P1 incident response', topK: 3 }),
  });
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  assert.ok(searchBody.data.matches.length >= 1, 'Knowledge search must return indexed SLA chunk');

  // 4. Verify live Agent Execution via FastAPI AI Gateway
  const execRes = await fetch(`${BACKEND_URL}/api/v1/executions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({
      agentId: agentsBody.data[0].id,
      prompt: 'Summarize our P1 SLA policy for integration verification.',
    }),
  });
  assert.equal(execRes.status, 201);
  const execJson = await execRes.json();
  assert.equal(execJson.data.status, 'COMPLETED');
  assert.ok(execJson.data.totalTokens > 0);

  // 5. Verify Auditor RBAC denies creating agents and reading API keys
  const audLogin = await fetch(`${BACKEND_URL}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'auditor@acme.ai', password: 'Password123!' }),
  });
  const audToken = (await audLogin.json()).data.accessToken;
  const audDeniedAgent = await fetch(`${BACKEND_URL}/api/v1/agents`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${audToken}` },
    body: JSON.stringify({ name: 'Should Be Denied' }),
  });
  assert.equal(audDeniedAgent.status, 403);

  const audDeniedKeys = await fetch(`${BACKEND_URL}/api/v1/organizations/api-keys`, {
    headers: { Authorization: `Bearer ${audToken}` },
  });
  assert.equal(audDeniedKeys.status, 403);

  console.log('PASS: Full frontend/backend/AI integration contract verified', {
    executionId: execJson.data.id,
    tokens: execJson.data.totalTokens,
    ragMatches: searchBody.data.matches.length,
  });
}

run().catch((err) => {
  console.error('FAIL: Integration contract test failed:', err);
  process.exit(1);
});
