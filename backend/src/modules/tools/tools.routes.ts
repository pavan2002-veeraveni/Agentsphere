import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { executeSafeHttpTool, validateSafeOutboundUrl } from '../../services/safe-http-tool';
import { encryptSecret } from '../../utils/crypto';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const createToolSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().min(2).max(500),
  adapterType: z.enum(['http', 'webhook']).default('http'),
  endpointUrl: z.string().url().optional(),
  httpMethod: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']).default('POST'),
  inputSchema: z.record(z.unknown()).default({ type: 'object', properties: {} }),
  outputSchema: z.record(z.unknown()).default({ type: 'object' }),
  permissionScope: z.string().default('tool:execute'),
  riskLevel: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).default('LOW'),
  approvalPolicy: z.enum(['NEVER', 'ALWAYS', 'ON_HIGH_RISK']).default('ON_HIGH_RISK'),
  allowedDomains: z.array(z.string()).default([]),
  timeoutMs: z.number().int().min(500).max(60000).default(10000),
  maxRetries: z.number().int().min(0).max(5).default(2),
});

router.get('/', requirePermission('tools:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const tools = await prisma.toolRegistry.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      include: {
        permissions: true,
        credentials: { select: { id: true, label: true, keyVersion: true, updatedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, tools);
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('tools:write'), validateBody(createToolSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    if (req.body.endpointUrl) {
      await validateSafeOutboundUrl(req.body.endpointUrl, req.body.allowedDomains);
    }
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36).slice(-4)}`;
    const tool = await prisma.toolRegistry.create({
      data: {
        organizationId: req.auth!.organizationId,
        slug,
        ...req.body,
        inputSchema: req.body.inputSchema as Prisma.InputJsonValue,
        outputSchema: req.body.outputSchema as Prisma.InputJsonValue,
      },
    });
    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'TOOL_REGISTERED',
      resourceType: 'ToolRegistry',
      resourceId: tool.id,
      metadata: { riskLevel: tool.riskLevel, approvalPolicy: tool.approvalPolicy },
    });
    sendSuccess(res, tool, 201);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requirePermission('tools:write'), validateBody(createToolSchema.partial().extend({ isEnabled: z.boolean().optional() })), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const existing = await prisma.toolRegistry.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!existing) throw new AppError(404, 'TOOL_NOT_FOUND', 'Tool not found');

    if (req.body.endpointUrl) {
      await validateSafeOutboundUrl(req.body.endpointUrl, req.body.allowedDomains || existing.allowedDomains);
    }

    const updated = await prisma.toolRegistry.update({
      where: { id: existing.id },
      data: req.body as Prisma.ToolRegistryUpdateInput,
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/:id/credentials',
  requirePermission('tools:write'),
  validateBody(z.object({ label: z.string().min(1).max(80), secretValue: z.string().min(1) })),
  async (req, res, next) => {
    try {
      const prisma = getPrisma();
      const tool = await prisma.toolRegistry.findFirst({
        where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      });
      if (!tool) throw new AppError(404, 'TOOL_NOT_FOUND', 'Tool not found');

      const envelope = encryptSecret(req.body.secretValue);
      const saved = await prisma.encryptedToolCredential.upsert({
        where: { toolId_label: { toolId: tool.id, label: req.body.label } },
        update: { ...envelope, keyVersion: { increment: 1 } },
        create: {
          organizationId: req.auth!.organizationId,
          toolId: tool.id,
          label: req.body.label,
          ...envelope,
        },
        select: { id: true, label: true, keyVersion: true, updatedAt: true },
      });

      await recordAuditLog({
        organizationId: req.auth!.organizationId,
        actorUserId: req.auth!.userId,
        action: 'TOOL_CREDENTIAL_SAVED',
        resourceType: 'EncryptedToolCredential',
        resourceId: saved.id,
        metadata: { toolId: tool.id, label: saved.label },
      });
      sendSuccess(res, saved, 201);
    } catch (err) {
      next(err);
    }
  }
);

router.post(
  '/:id/permissions',
  requirePermission('tools:write'),
  validateBody(
    z.object({
      roleSlug: z.enum(['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR']),
      canExecute: z.boolean(),
      requireApproval: z.boolean().default(false),
    })
  ),
  async (req, res, next) => {
    try {
      const prisma = getPrisma();
      const tool = await prisma.toolRegistry.findFirst({
        where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      });
      if (!tool) throw new AppError(404, 'TOOL_NOT_FOUND', 'Tool not found');

      const perm = await prisma.toolPermission.upsert({
        where: { toolId_roleSlug: { toolId: tool.id, roleSlug: req.body.roleSlug } },
        update: { canExecute: req.body.canExecute, requireApproval: req.body.requireApproval },
        create: {
          organizationId: req.auth!.organizationId,
          toolId: tool.id,
          roleSlug: req.body.roleSlug,
          canExecute: req.body.canExecute,
          requireApproval: req.body.requireApproval,
        },
      });
      sendSuccess(res, perm);
    } catch (err) {
      next(err);
    }
  }
);

router.post('/:id/test', requirePermission('tools:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const tool = await prisma.toolRegistry.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!tool) throw new AppError(404, 'TOOL_NOT_FOUND', 'Tool not found');
    if (!tool.isEnabled) throw new AppError(400, 'TOOL_DISABLED', 'Tool is disabled');

    if (!tool.endpointUrl) {
      sendSuccess(res, { simulated: true, tool: tool.slug, input: req.body?.payload || {} });
      return;
    }

    const result = await executeSafeHttpTool({
      endpointUrl: tool.endpointUrl,
      httpMethod: tool.httpMethod,
      allowedDomains: tool.allowedDomains,
      timeoutMs: tool.timeoutMs,
      maxRetries: 0,
      payload: (req.body?.payload as Record<string, unknown>) || { test: true },
    });
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission('tools:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const tool = await prisma.toolRegistry.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!tool) throw new AppError(404, 'TOOL_NOT_FOUND', 'Tool not found');

    await prisma.toolRegistry.update({
      where: { id: tool.id },
      data: { deletedAt: new Date(), isEnabled: false },
    });
    sendSuccess(res, { deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
