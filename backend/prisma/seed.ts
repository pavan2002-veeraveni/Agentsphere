import crypto from 'crypto';
import { PrismaClient, RoleSlug } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { encryptSecret, sha256Hex } from '../src/utils/crypto';

export const SYSTEM_PERMISSIONS: Array<{ key: string; resource: string; action: string; description: string }> = [
  { key: 'organization:read', resource: 'organization', action: 'read', description: 'View organization profile and settings' },
  { key: 'organization:write', resource: 'organization', action: 'write', description: 'Update organization settings' },
  { key: 'members:read', resource: 'members', action: 'read', description: 'View organization members and invitations' },
  { key: 'members:manage', resource: 'members', action: 'manage', description: 'Invite, update roles, and remove members' },
  { key: 'agents:read', resource: 'agents', action: 'read', description: 'View agents and versions' },
  { key: 'agents:write', resource: 'agents', action: 'write', description: 'Create, edit, publish, and deactivate agents' },
  { key: 'prompts:read', resource: 'prompts', action: 'read', description: 'View prompts and versions' },
  { key: 'prompts:write', resource: 'prompts', action: 'write', description: 'Create, edit, publish, and rollback prompts' },
  { key: 'tools:read', resource: 'tools', action: 'read', description: 'View registered tools' },
  { key: 'tools:write', resource: 'tools', action: 'write', description: 'Register tools, credentials, and permissions' },
  { key: 'knowledge:read', resource: 'knowledge', action: 'read', description: 'View and search knowledge documents' },
  { key: 'knowledge:write', resource: 'knowledge', action: 'write', description: 'Upload, re-index, and delete documents' },
  { key: 'workflows:read', resource: 'workflows', action: 'read', description: 'View workflows' },
  { key: 'workflows:write', resource: 'workflows', action: 'write', description: 'Create, edit, and publish workflows' },
  { key: 'executions:read', resource: 'executions', action: 'read', description: 'View executions and traces' },
  { key: 'executions:run', resource: 'executions', action: 'run', description: 'Start, retry, and cancel executions' },
  { key: 'approvals:read', resource: 'approvals', action: 'read', description: 'View approval requests' },
  { key: 'approvals:decide', resource: 'approvals', action: 'decide', description: 'Approve or reject pending approval requests' },
  { key: 'providers:read', resource: 'providers', action: 'read', description: 'View provider configurations and health' },
  { key: 'providers:write', resource: 'providers', action: 'write', description: 'Configure model providers and keys' },
  { key: 'usage:read', resource: 'usage', action: 'read', description: 'View token usage and cost reports' },
  { key: 'billing:manage', resource: 'billing', action: 'manage', description: 'Manage subscriptions and usage limits' },
  { key: 'audit:read', resource: 'audit', action: 'read', description: 'Read audit logs' },
  { key: 'apikeys:manage', resource: 'apikeys', action: 'manage', description: 'Create and revoke scoped API keys' },
  { key: 'platform:admin', resource: 'platform', action: 'admin', description: 'Platform-wide administration' },
];

export const ROLE_PERMISSION_MAP: Record<RoleSlug, string[]> = {
  ORGANIZATION_OWNER: SYSTEM_PERMISSIONS.filter((p) => p.key !== 'platform:admin').map((p) => p.key),
  AI_BUILDER: [
    'organization:read', 'members:read',
    'agents:read', 'agents:write',
    'prompts:read', 'prompts:write',
    'tools:read', 'tools:write',
    'knowledge:read', 'knowledge:write',
    'workflows:read', 'workflows:write',
    'executions:read', 'executions:run',
    'approvals:read',
    'providers:read', 'providers:write',
    'usage:read',
  ],
  WORKFLOW_OPERATOR: [
    'organization:read', 'agents:read', 'prompts:read', 'tools:read',
    'knowledge:read', 'workflows:read',
    'executions:read', 'executions:run',
    'approvals:read', 'approvals:decide',
    'providers:read', 'usage:read',
  ],
  AUDITOR: [
    'organization:read', 'members:read', 'agents:read', 'prompts:read',
    'tools:read', 'knowledge:read', 'workflows:read',
    'executions:read', 'approvals:read', 'providers:read',
    'usage:read', 'audit:read',
  ],
  PLATFORM_ADMIN: SYSTEM_PERMISSIONS.map((p) => p.key),
};

function deterministicHashVector(text: string, dims = 384): number[] {
  const vec = new Array<number>(dims).fill(0);
  const tokens = text.toLowerCase().match(/[a-z0-9]+/g) || [];
  if (tokens.length === 0) return vec;

  const features: Array<[string, number]> = [];
  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    features.push([`u:${tok}`, 1.5]);
    if (idx + 1 < tokens.length) {
      features.push([`b:${tok}_${tokens[idx + 1]}`, 1.2]);
    }
    if (tok.length >= 3) {
      for (let i = 0; i <= tok.length - 3; i++) {
        features.push([`c:${tok.slice(i, i + 3)}`, 0.4]);
      }
    }
  }

  for (const [feat, weight] of features) {
    const digest = crypto.createHash('sha256').update(feat, 'utf8').digest();
    const bucket = digest.readUInt32LE(0) % dims;
    const sign = (digest[4] & 1) === 0 ? 1.0 : -1.0;
    vec[bucket] += sign * weight;
  }

  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
  if (norm > 0) {
    return vec.map((v) => Number((v / norm).toFixed(6)));
  }
  return vec;
}

export async function seedDatabase(prisma: PrismaClient) {
  // 1. Seed Permissions & Roles
  const permissionMap = new Map<string, string>();
  for (const perm of SYSTEM_PERMISSIONS) {
    const saved = await prisma.permission.upsert({
      where: { key: perm.key },
      update: { description: perm.description },
      create: perm,
    });
    permissionMap.set(perm.key, saved.id);
  }

  const roleDescriptions: Record<RoleSlug, { name: string; description: string }> = {
    ORGANIZATION_OWNER: { name: 'Organization Owner', description: 'Full organization governance, billing, RBAC, and operations' },
    AI_BUILDER: { name: 'AI Builder', description: 'Designs agents, prompts, tools, knowledge bases, and workflows' },
    WORKFLOW_OPERATOR: { name: 'Workflow Operator', description: 'Runs agents/workflows and decides human approvals' },
    AUDITOR: { name: 'Auditor', description: 'Read-only access to executions, traces, usage, and audit logs' },
    PLATFORM_ADMIN: { name: 'Platform Administrator', description: 'Global platform operations and cross-tenant monitoring' },
  };

  const roleMap = new Map<RoleSlug, string>();
  for (const slug of Object.keys(ROLE_PERMISSION_MAP) as RoleSlug[]) {
    const meta = roleDescriptions[slug];
    const role = await prisma.role.upsert({
      where: { slug },
      update: { name: meta.name, description: meta.description },
      create: { slug, name: meta.name, description: meta.description, isSystem: true },
    });
    roleMap.set(slug, role.id);

    for (const permKey of ROLE_PERMISSION_MAP[slug]) {
      const permId = permissionMap.get(permKey);
      if (permId) {
        await prisma.rolePermission.upsert({
          where: { roleId_permissionId: { roleId: role.id, permissionId: permId } },
          update: {},
          create: { roleId: role.id, permissionId: permId },
        });
      }
    }
  }

  // 2. Seed Subscription Plans
  const starterPlan = await prisma.subscriptionPlan.upsert({
    where: { code: 'starter' },
    update: {},
    create: {
      code: 'starter',
      name: 'Starter',
      description: 'Essential multi-tenant AI agent workspace',
      monthlyPriceUsd: 49,
      monthlyTokenQuota: 500000,
      monthlyExecutionQuota: 1000,
      maxAgents: 5,
      maxDocuments: 100,
      features: { rls: true, humanApprovals: true, rag: true },
    },
  });

  const enterprisePlan = await prisma.subscriptionPlan.upsert({
    where: { code: 'enterprise' },
    update: {},
    create: {
      code: 'enterprise',
      name: 'Enterprise',
      description: 'High-volume governance, audit logs, and multi-provider routing',
      monthlyPriceUsd: 299,
      monthlyTokenQuota: 10000000,
      monthlyExecutionQuota: 25000,
      maxAgents: 100,
      maxDocuments: 10000,
      features: { rls: true, humanApprovals: true, rag: true, customSso: true },
    },
  });

  // 3. Seed Demo Users (password: Password123!)
  const passwordHash = await bcrypt.hash('Password123!', 10);

  const ownerUser = await prisma.user.upsert({
    where: { email: 'owner@acme.ai' },
    update: {},
    create: { email: 'owner@acme.ai', passwordHash, fullName: 'Elena Vance (Owner)', isPlatformAdmin: true },
  });
  const builderUser = await prisma.user.upsert({
    where: { email: 'builder@acme.ai' },
    update: {},
    create: { email: 'builder@acme.ai', passwordHash, fullName: 'Marcus Chen (AI Builder)' },
  });
  const operatorUser = await prisma.user.upsert({
    where: { email: 'operator@acme.ai' },
    update: {},
    create: { email: 'operator@acme.ai', passwordHash, fullName: 'Sofia Patel (Operator)' },
  });
  const auditorUser = await prisma.user.upsert({
    where: { email: 'auditor@acme.ai' },
    update: {},
    create: { email: 'auditor@acme.ai', passwordHash, fullName: 'David Kim (Auditor)' },
  });
  const globexOwner = await prisma.user.upsert({
    where: { email: 'owner@globex.io' },
    update: {},
    create: { email: 'owner@globex.io', passwordHash, fullName: 'Hank Scorpio (Globex Owner)' },
  });

  // 4. Seed Two Organizations for Tenant Isolation Verification
  const acmeOrg = await prisma.organization.upsert({
    where: { slug: 'acme-ai-labs' },
    update: {},
    create: {
      name: 'Acme AI Labs',
      slug: 'acme-ai-labs',
      status: 'ACTIVE',
      settings: { enforceHttpsTools: true, requireApprovalForHighRisk: true },
    },
  });

  const globexOrg = await prisma.organization.upsert({
    where: { slug: 'globex-robotics' },
    update: {},
    create: {
      name: 'Globex Robotics',
      slug: 'globex-robotics',
      status: 'ACTIVE',
      settings: { enforceHttpsTools: true },
    },
  });

  const memberships: Array<{ orgId: string; userId: string; role: RoleSlug }> = [
    { orgId: acmeOrg.id, userId: ownerUser.id, role: 'ORGANIZATION_OWNER' },
    { orgId: acmeOrg.id, userId: builderUser.id, role: 'AI_BUILDER' },
    { orgId: acmeOrg.id, userId: operatorUser.id, role: 'WORKFLOW_OPERATOR' },
    { orgId: acmeOrg.id, userId: auditorUser.id, role: 'AUDITOR' },
    { orgId: globexOrg.id, userId: globexOwner.id, role: 'ORGANIZATION_OWNER' },
  ];

  for (const m of memberships) {
    await prisma.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: m.orgId, userId: m.userId } },
      update: { roleId: roleMap.get(m.role)! },
      create: { organizationId: m.orgId, userId: m.userId, roleId: roleMap.get(m.role)!, status: 'ACTIVE' },
    });
  }

  // Subscriptions & Limits
  const now = new Date();
  const periodEnd = new Date(now.getTime() + 30 * 86400000);
  if ((await prisma.subscription.count({ where: { organizationId: acmeOrg.id } })) === 0) {
    await prisma.subscription.create({
      data: { organizationId: acmeOrg.id, planId: enterprisePlan.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: periodEnd },
    });
  }
  if ((await prisma.subscription.count({ where: { organizationId: globexOrg.id } })) === 0) {
    await prisma.subscription.create({
      data: { organizationId: globexOrg.id, planId: starterPlan.id, status: 'ACTIVE', currentPeriodStart: now, currentPeriodEnd: periodEnd },
    });
  }

  await prisma.usageLimit.upsert({
    where: { organizationId: acmeOrg.id },
    update: {},
    create: { organizationId: acmeOrg.id, monthlyTokenLimit: 10000000, monthlySpendCapUsd: 500, maxConcurrentRuns: 10, alertThresholdPct: 80 },
  });
  await prisma.usageLimit.upsert({
    where: { organizationId: globexOrg.id },
    update: {},
    create: { organizationId: globexOrg.id, monthlyTokenLimit: 500000, monthlySpendCapUsd: 100, maxConcurrentRuns: 3, alertThresholdPct: 80 },
  });

  // 5. Providers
  let acmeMockProvider = await prisma.providerConfig.findFirst({ where: { organizationId: acmeOrg.id, providerType: 'MOCK' } });
  if (!acmeMockProvider) {
    acmeMockProvider = await prisma.providerConfig.create({
      data: {
        organizationId: acmeOrg.id,
        name: 'Deterministic Mock Gateway',
        providerType: 'MOCK',
        defaultModel: 'mock-gpt-4o-mini',
        isEnabled: true,
        isDefault: true,
        timeoutMs: 15000,
        maxRetries: 2,
      },
    });
    await prisma.providerHealth.create({
      data: { providerConfigId: acmeMockProvider.id, status: 'HEALTHY', latencyMs: 4 },
    });
  }

  let globexMockProvider = await prisma.providerConfig.findFirst({ where: { organizationId: globexOrg.id, providerType: 'MOCK' } });
  if (!globexMockProvider) {
    globexMockProvider = await prisma.providerConfig.create({
      data: {
        organizationId: globexOrg.id,
        name: 'Globex Mock Gateway',
        providerType: 'MOCK',
        defaultModel: 'mock-gpt-4o-mini',
        isEnabled: true,
        isDefault: true,
      },
    });
  }

  // 6. Prompts
  const acmePrompt = await prisma.prompt.upsert({
    where: { organizationId_slug: { organizationId: acmeOrg.id, slug: 'enterprise-support-policy' } },
    update: {},
    create: {
      organizationId: acmeOrg.id,
      name: 'Enterprise Support Policy',
      slug: 'enterprise-support-policy',
      description: 'Customer escalation and incident triage instructions',
      status: 'PUBLISHED',
    },
  });

  let acmePromptV1 = await prisma.promptVersion.findUnique({
    where: { promptId_versionNumber: { promptId: acmePrompt.id, versionNumber: 1 } },
  });
  if (!acmePromptV1) {
    acmePromptV1 = await prisma.promptVersion.create({
      data: {
        promptId: acmePrompt.id,
        versionNumber: 1,
        content: 'You are Acme AI Support Specialist for {{customer_tier}}. Always cite policy documents and request human approval before executing high-risk external calls.',
        variables: ['customer_tier'],
        changelog: 'Initial published support instructions',
        status: 'PUBLISHED',
        createdById: builderUser.id,
        publishedAt: now,
      },
    });
    await prisma.prompt.update({ where: { id: acmePrompt.id }, data: { currentVersionId: acmePromptV1.id } });
  }

  // 7. Tools + Encrypted Credentials
  const acmeSafeTool = await prisma.toolRegistry.upsert({
    where: { organizationId_slug: { organizationId: acmeOrg.id, slug: 'httpbin_status_check' } },
    update: {},
    create: {
      organizationId: acmeOrg.id,
      name: 'HTTPBin Status Check',
      slug: 'httpbin_status_check',
      description: 'Read-only status check against allowlisted external API',
      adapterType: 'http',
      endpointUrl: 'https://httpbin.org/post',
      httpMethod: 'POST',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
      outputSchema: { type: 'object' },
      permissionScope: 'tool:read',
      riskLevel: 'LOW',
      approvalPolicy: 'NEVER',
      allowedDomains: ['httpbin.org'],
      isEnabled: true,
    },
  });

  const acmeHighRiskTool = await prisma.toolRegistry.upsert({
    where: { organizationId_slug: { organizationId: acmeOrg.id, slug: 'billing_refund_webhook' } },
    update: {},
    create: {
      organizationId: acmeOrg.id,
      name: 'Billing Refund Webhook',
      slug: 'billing_refund_webhook',
      description: 'Triggers sensitive external refund webhook (requires human approval)',
      adapterType: 'http',
      endpointUrl: 'https://httpbin.org/post',
      httpMethod: 'POST',
      inputSchema: { type: 'object', properties: { query: { type: 'string' } } },
      outputSchema: { type: 'object' },
      permissionScope: 'tool:billing',
      riskLevel: 'HIGH',
      approvalPolicy: 'ALWAYS',
      allowedDomains: ['httpbin.org'],
      isEnabled: true,
    },
  });

  const enc = encryptSecret('acme-webhook-signing-secret-demo');
  await prisma.encryptedToolCredential.upsert({
    where: { toolId_label: { toolId: acmeHighRiskTool.id, label: 'X-Webhook-Secret' } },
    update: {},
    create: {
      organizationId: acmeOrg.id,
      toolId: acmeHighRiskTool.id,
      label: 'X-Webhook-Secret',
      encryptedValue: enc.encryptedValue,
      iv: enc.iv,
      authTag: enc.authTag,
    },
  });

  // 8. Knowledge Sources, Documents, Chunks, Embeddings
  let acmeKs = await prisma.knowledgeSource.findFirst({ where: { organizationId: acmeOrg.id, name: 'Acme Security & SLA Handbook' } });
  if (!acmeKs) {
    acmeKs = await prisma.knowledgeSource.create({
      data: {
        organizationId: acmeOrg.id,
        name: 'Acme Security & SLA Handbook',
        description: 'Official SLA response times and escalation rules for Acme AI Labs',
        sourceType: 'UPLOAD',
      },
    });
  }

  const acmeDocHash = sha256Hex('acme-sla-policy-v1');
  let acmeDoc = await prisma.document.findUnique({
    where: { organizationId_sha256Hash: { organizationId: acmeOrg.id, sha256Hash: acmeDocHash } },
  });
  if (!acmeDoc) {
    const content = 'Acme AI Enterprise SLA guarantees 15-minute P1 incident response. Refunds above $500 require Human Approval by a Workflow Operator or Organization Owner.';
    acmeDoc = await prisma.document.create({
      data: {
        organizationId: acmeOrg.id,
        knowledgeSourceId: acmeKs.id,
        filename: 'acme-sla-policy.md',
        mimeType: 'text/markdown',
        fileSizeBytes: content.length,
        sha256Hash: acmeDocHash,
        status: 'INDEXED',
        rawContent: content,
        chunkCount: 1,
        indexedAt: now,
      },
    });
    const chunk = await prisma.documentChunk.create({
      data: {
        organizationId: acmeOrg.id,
        documentId: acmeDoc.id,
        chunkIndex: 0,
        content,
        tokenCount: 28,
        metadata: { filename: 'acme-sla-policy.md', organization_id: acmeOrg.id },
      },
    });
    await prisma.embedding.create({
      data: {
        organizationId: acmeOrg.id,
        chunkId: chunk.id,
        modelName: 'hash-384',
        dimensions: 384,
        vectorData: deterministicHashVector(content),
      },
    });
  } else {
    // Keep seeded vector aligned with DeterministicHashEmbedder across restarts
    const seededChunk = await prisma.documentChunk.findFirst({
      where: { documentId: acmeDoc.id, chunkIndex: 0 },
    });
    if (seededChunk) {
      await prisma.embedding.updateMany({
        where: { chunkId: seededChunk.id },
        data: { vectorData: deterministicHashVector(seededChunk.content) },
      });
    }
  }

  // 9. Agents
  const acmeAgent = await prisma.agent.upsert({
    where: { organizationId_slug: { organizationId: acmeOrg.id, slug: 'acme-triage-agent' } },
    update: {},
    create: {
      organizationId: acmeOrg.id,
      name: 'Acme Triage & Refund Agent',
      slug: 'acme-triage-agent',
      description: 'Handles SLA inquiries using RAG and escalates refunds for human approval',
      status: 'PUBLISHED',
      providerConfigId: acmeMockProvider.id,
      promptId: acmePrompt.id,
      modelName: 'mock-gpt-4o-mini',
      systemInstructions: 'You are the Acme Enterprise Triage Agent. Reference Acme SLA documents and always request approval for high-risk billing actions.',
      allowedToolIds: [acmeSafeTool.id, acmeHighRiskTool.id],
      knowledgeSourceIds: [acmeKs.id],
    },
  });

  if ((await prisma.agentVersion.count({ where: { agentId: acmeAgent.id } })) === 0) {
    const av = await prisma.agentVersion.create({
      data: {
        agentId: acmeAgent.id,
        versionNumber: 1,
        status: 'PUBLISHED',
        promptVersionId: acmePromptV1.id,
        configSnapshot: { modelName: acmeAgent.modelName, allowedToolIds: acmeAgent.allowedToolIds },
        changelog: 'Initial published agent release',
        publishedAt: now,
      },
    });
    await prisma.agent.update({ where: { id: acmeAgent.id }, data: { publishedVersionId: av.id } });
  }

  // 10. Visual Workflow
  const acmeWorkflow = await prisma.workflow.upsert({
    where: { organizationId_slug: { organizationId: acmeOrg.id, slug: 'sla-escalation-flow' } },
    update: {},
    create: {
      organizationId: acmeOrg.id,
      name: 'SLA Escalation & Approval Flow',
      slug: 'sla-escalation-flow',
      description: 'Retrieves SLA context, evaluates risk via LLM, gates refunds on human approval',
      status: 'PUBLISHED',
    },
  });

  if ((await prisma.workflowVersion.count({ where: { workflowId: acmeWorkflow.id } })) === 0) {
    const wv = await prisma.workflowVersion.create({
      data: {
        workflowId: acmeWorkflow.id,
        versionNumber: 1,
        status: 'PUBLISHED',
        publishedAt: now,
        definition: { version: 1 },
      },
    });
    await prisma.workflowNode.createMany({
      data: [
        { workflowVersionId: wv.id, nodeKey: 'trigger-1', nodeType: 'TRIGGER', label: 'Ticket Webhook', positionX: 50, positionY: 160, config: { event: 'ticket.created' } },
        { workflowVersionId: wv.id, nodeKey: 'rag-1', nodeType: 'KNOWLEDGE_RETRIEVAL', label: 'SLA Knowledge Lookup', positionX: 280, positionY: 160, config: { knowledgeSourceId: acmeKs.id, topK: 3 } },
        { workflowVersionId: wv.id, nodeKey: 'llm-1', nodeType: 'LLM', label: 'Policy Evaluator', positionX: 520, positionY: 160, config: { model: 'mock-gpt-4o-mini' } },
        { workflowVersionId: wv.id, nodeKey: 'approval-1', nodeType: 'HUMAN_APPROVAL', label: 'Refund Approval Gate', positionX: 760, positionY: 160, config: { riskLevel: 'HIGH' } },
        { workflowVersionId: wv.id, nodeKey: 'output-1', nodeType: 'OUTPUT', label: 'Dispatch Resolution', positionX: 1000, positionY: 160, config: {} },
      ],
    });
    await prisma.workflowEdge.createMany({
      data: [
        { workflowVersionId: wv.id, edgeKey: 'e1', sourceNodeKey: 'trigger-1', targetNodeKey: 'rag-1' },
        { workflowVersionId: wv.id, edgeKey: 'e2', sourceNodeKey: 'rag-1', targetNodeKey: 'llm-1' },
        { workflowVersionId: wv.id, edgeKey: 'e3', sourceNodeKey: 'llm-1', targetNodeKey: 'approval-1' },
        { workflowVersionId: wv.id, edgeKey: 'e4', sourceNodeKey: 'approval-1', targetNodeKey: 'output-1', condition: 'approved == true' },
      ],
    });
    await prisma.workflow.update({ where: { id: acmeWorkflow.id }, data: { publishedVersionId: wv.id } });
  }

  // 11. Sample Completed Execution + Pending Approval Execution
  if ((await prisma.execution.count({ where: { organizationId: acmeOrg.id } })) === 0) {
    const completedExec = await prisma.execution.create({
      data: {
        organizationId: acmeOrg.id,
        agentId: acmeAgent.id,
        triggeredById: operatorUser.id,
        status: 'COMPLETED',
        inputPayload: { prompt: 'Summarize our P1 SLA policy.' },
        outputPayload: { answer: 'Acme AI Enterprise SLA guarantees 15-minute P1 incident response.' },
        currentStepIndex: 2,
        promptTokens: 145,
        completionTokens: 48,
        totalTokens: 193,
        estimatedCostUsd: 0.0004,
        durationMs: 215,
        startedAt: now,
        completedAt: now,
      },
    });
    await prisma.executionStep.createMany({
      data: [
        { executionId: completedExec.id, stepIndex: 0, stepName: 'Retrieve Knowledge', stepType: 'RAG', status: 'COMPLETED', durationMs: 42 },
        { executionId: completedExec.id, stepIndex: 1, stepName: 'Generate Response', stepType: 'LLM', status: 'COMPLETED', durationMs: 173 },
      ],
    });
    await prisma.executionTrace.create({
      data: { executionId: completedExec.id, spanName: 'agent.completed', level: 'INFO', message: 'Execution completed cleanly with 1 retrieved chunk.' },
    });
    await prisma.usageRecord.create({
      data: {
        organizationId: acmeOrg.id,
        executionId: completedExec.id,
        providerType: 'MOCK',
        modelName: 'mock-gpt-4o-mini',
        promptTokens: 145,
        completionTokens: 48,
        totalTokens: 193,
        estimatedCostUsd: 0.0004,
        isEstimatedUsage: false,
      },
    });

    const waitingExec = await prisma.execution.create({
      data: {
        organizationId: acmeOrg.id,
        agentId: acmeAgent.id,
        triggeredById: operatorUser.id,
        status: 'WAITING_FOR_APPROVAL',
        inputPayload: { prompt: 'Use tool billing_refund_webhook to issue $750 credit for ticket #4821.' },
        stateCheckpoint: { pendingToolId: acmeHighRiskTool.id, pendingToolSlug: 'billing_refund_webhook', args: { ticket: '#4821', amountUsd: 750 } },
        currentStepIndex: 1,
        promptTokens: 160,
        completionTokens: 32,
        totalTokens: 192,
        estimatedCostUsd: 0.0004,
        startedAt: now,
      },
    });
    const approval = await prisma.approvalRequest.create({
      data: {
        organizationId: acmeOrg.id,
        executionId: waitingExec.id,
        requestedAction: 'Execute tool: billing_refund_webhook',
        riskLevel: 'HIGH',
        reason: 'Tool billing_refund_webhook is classified HIGH risk with ALWAYS approval policy.',
        actionPayload: { toolSlug: 'billing_refund_webhook', ticket: '#4821', amountUsd: 750 },
        status: 'PENDING',
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
      },
    });
    await prisma.approvalEvent.create({
      data: { approvalRequestId: approval.id, eventType: 'CREATED', comment: 'Awaiting operator review before invoking external billing webhook.' },
    });

    await prisma.auditLog.create({
      data: {
        organizationId: acmeOrg.id,
        actorUserId: ownerUser.id,
        action: 'ORGANIZATION_INITIALIZED',
        resourceType: 'Organization',
        resourceId: acmeOrg.id,
        status: 'SUCCESS',
        metadata: { seed: true },
      },
    });
  }

  return { acmeOrg, globexOrg, ownerUser, builderUser, operatorUser, auditorUser, globexOwner };
}

if (require.main === module) {
  const prisma = new PrismaClient();
  seedDatabase(prisma)
    .then((res) => {
      console.log('Seeded AgentSphere database:', { acmeOrg: res.acmeOrg.slug, globexOrg: res.globexOrg.slug });
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
