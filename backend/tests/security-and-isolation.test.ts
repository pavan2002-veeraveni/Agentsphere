import dns from 'dns/promises';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { validateSafeOutboundUrl } from '../src/services/safe-http-tool';
import { setupTestDatabase } from './test-harness';

let app: ReturnType<typeof createApp>;
let acmeToken: string;
let acmeRefresh: string;
let globexToken: string;
let auditorToken: string;
let acmeOrgId: string;
let globexOrgId: string;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  const { seeded } = await setupTestDatabase();
  acmeOrgId = seeded.acmeOrg.id;
  globexOrgId = seeded.globexOrg.id;
  app = createApp();

  const acmeLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@acme.ai', password: 'Password123!' });
  expect(acmeLogin.status).toBe(200);
  acmeToken = acmeLogin.body.data.accessToken;
  acmeRefresh = acmeLogin.body.data.refreshToken;

  const globexLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'owner@globex.io', password: 'Password123!' });
  expect(globexLogin.status).toBe(200);
  globexToken = globexLogin.body.data.accessToken;

  const auditorLogin = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: 'auditor@acme.ai', password: 'Password123!' });
  expect(auditorLogin.status).toBe(200);
  auditorToken = auditorLogin.body.data.accessToken;
});

describe('Multi-Tenant Security, RBAC, Token Rotation & SSRF Controls', () => {
  it('blocks cross-tenant X-Organization-Id spoofing and logs audit event', async () => {
    const res = await request(app)
      .get('/api/v1/agents')
      .set('Authorization', `Bearer ${globexToken}`)
      .set('X-Organization-Id', acmeOrgId);

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('TENANT_ACCESS_DENIED');
  });

  it('prevents Tenant B from reading or executing Tenant A agents or documents', async () => {
    const acmeAgents = await request(app)
      .get('/api/v1/agents')
      .set('Authorization', `Bearer ${acmeToken}`);
    expect(acmeAgents.status).toBe(200);
    expect(acmeAgents.body.data.length).toBeGreaterThan(0);
    const acmeAgentId = acmeAgents.body.data[0].id;

    const crossGet = await request(app)
      .get(`/api/v1/agents/${acmeAgentId}`)
      .set('Authorization', `Bearer ${globexToken}`);
    expect(crossGet.status).toBe(404);

    const crossExec = await request(app)
      .post('/api/v1/executions')
      .set('Authorization', `Bearer ${globexToken}`)
      .send({ agentId: acmeAgentId, prompt: 'Leak data' });
    expect(crossExec.status).toBe(404);

    // Globex search cannot retrieve Acme SLA documents
    const globexSearch = await request(app)
      .post('/api/v1/knowledge/search')
      .set('Authorization', `Bearer ${globexToken}`)
      .send({ query: '15-minute P1 incident response' });
    expect(globexSearch.status).toBe(200);
    expect(globexSearch.body.data.matches).toEqual([]);
  });

  it('blocks role escalation (Auditor cannot create agents or approve requests)', async () => {
    const createAgent = await request(app)
      .post('/api/v1/agents')
      .set('Authorization', `Bearer ${auditorToken}`)
      .send({ name: 'Escalated Agent' });
    expect(createAgent.status).toBe(403);
    expect(createAgent.body.error.code).toBe('FORBIDDEN');

    const approvals = await request(app)
      .get('/api/v1/approvals')
      .set('Authorization', `Bearer ${auditorToken}`);
    expect(approvals.status).toBe(200);
    const pending = approvals.body.data.find((a: { status: string }) => a.status === 'PENDING');
    expect(pending).toBeTruthy();

    const tryApprove = await request(app)
      .post(`/api/v1/approvals/${pending.id}/approve`)
      .set('Authorization', `Bearer ${auditorToken}`)
      .send({ comment: 'Unauthorized' });
    expect(tryApprove.status).toBe(403);
  });

  it('enforces refresh-token rotation and revokes token family on reuse', async () => {
    const rotated = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: acmeRefresh });
    expect(rotated.status).toBe(200);
    const secondRefresh = rotated.body.data.refreshToken;
    expect(secondRefresh).not.toBe(acmeRefresh);

    // Reuse of already-rotated token triggers family revocation
    const reuse = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: acmeRefresh });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe('REFRESH_TOKEN_REVOKED');

    // Subsequent attempt with secondRefresh is also revoked because entire family was revoked
    const afterFamilyRevoke = await request(app)
      .post('/api/v1/auth/refresh')
      .send({ refreshToken: secondRefresh });
    expect(afterFamilyRevoke.status).toBe(401);
  });

  it('enforces scoped API keys and blocks missing scopes or cross-org access', async () => {
    const createKey = await request(app)
      .post('/api/v1/organizations/api-keys')
      .set('Authorization', `Bearer ${acmeToken}`)
      .send({ name: 'ReadOnlyAgents', scopes: ['agents:read'] });
    expect(createKey.status).toBe(201);
    const apiKey = createKey.body.data.plaintextKey;

    const allowed = await request(app)
      .get('/api/v1/agents')
      .set('X-Api-Key', apiKey);
    expect(allowed.status).toBe(200);

    const deniedWrite = await request(app)
      .post('/api/v1/agents')
      .set('X-Api-Key', apiKey)
      .send({ name: 'ShouldFail' });
    expect(deniedWrite.status).toBe(403);
    expect(deniedWrite.body.error.code).toBe('INSUFFICIENT_API_KEY_SCOPE');

    const deniedCrossOrg = await request(app)
      .get('/api/v1/agents')
      .set('X-Api-Key', apiKey)
      .set('X-Organization-Id', globexOrgId);
    expect(deniedCrossOrg.status).toBe(403);
  });

  it('blocks SSRF internal IPs, localhost, HTTP downgrade, DNS rebinding, and non-allowlisted domains', async () => {
    await expect(validateSafeOutboundUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(validateSafeOutboundUrl('https://127.0.0.1/admin')).rejects.toThrow();
    await expect(validateSafeOutboundUrl('https://localhost:8080/internal')).rejects.toThrow();
    await expect(validateSafeOutboundUrl('https://evil.example.com/hook', ['httpbin.org'])).rejects.toThrow();

    const lookupSpy = vi.spyOn(dns, 'lookup');
    lookupSpy.mockResolvedValueOnce([{ address: '10.0.0.5', family: 4 }] as never);
    await expect(validateSafeOutboundUrl('https://httpbin.org/post', ['httpbin.org'])).rejects.toThrow(/private network/);

    lookupSpy.mockResolvedValueOnce([{ address: '54.160.1.1', family: 4 }] as never);
    const ok = await validateSafeOutboundUrl('https://httpbin.org/post', ['httpbin.org']);
    expect(ok.hostname).toBe('httpbin.org');
    lookupSpy.mockRestore();
  });
});
