import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { parsePagination } from '../../utils/pagination';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const createAgentSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(1000).optional(),
  providerConfigId: z.string().uuid().nullable().optional(),
  promptId: z.string().uuid().nullable().optional(),
  modelName: z.string().min(1).default('mock-gpt-4o-mini'),
  systemInstructions: z.string().min(1).default('You are an enterprise AI assistant.'),
  temperature: z.number().min(0).max(2).default(0.2),
  maxTokens: z.number().int().min(64).max(32768).default(1024),
  maxSteps: z.number().int().min(1).max(20).default(6),
  allowedToolIds: z.array(z.string().uuid()).default([]),
  knowledgeSourceIds: z.array(z.string().uuid()).default([]),
});

const updateAgentSchema = createAgentSchema.partial();

router.get('/', requirePermission('agents:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const { page, limit, skip, sortBy, sortOrder, search } = parsePagination(req, ['createdAt', 'name', 'status']);
    const where: Prisma.AgentWhereInput = {
      organizationId: req.auth!.organizationId,
      deletedAt: null,
      ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
    };
    const [items, total] = await Promise.all([
      prisma.agent.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: {
          providerConfig: { select: { id: true, name: true, providerType: true, defaultModel: true } },
          prompt: { select: { id: true, name: true, status: true } },
        },
      }),
      prisma.agent.count({ where }),
    ]);
    sendSuccess(res, items, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('agents:write'), validateBody(createAgentSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const slugBase = req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const slug = `${slugBase}-${Date.now().toString(36).slice(-4)}`;

    // Verify referenced tools & knowledge sources belong strictly to this tenant
    if (req.body.allowedToolIds.length > 0) {
      const count = await prisma.toolRegistry.count({
        where: { id: { in: req.body.allowedToolIds }, organizationId: orgId, deletedAt: null },
      });
      if (count !== req.body.allowedToolIds.length) {
        throw new AppError(403, 'TENANT_RESOURCE_MISMATCH', 'One or more tools do not belong to your organization');
      }
    }
    if (req.body.knowledgeSourceIds.length > 0) {
      const count = await prisma.knowledgeSource.count({
        where: { id: { in: req.body.knowledgeSourceIds }, organizationId: orgId, deletedAt: null },
      });
      if (count !== req.body.knowledgeSourceIds.length) {
        throw new AppError(403, 'TENANT_RESOURCE_MISMATCH', 'One or more knowledge sources do not belong to your organization');
      }
    }

    const agent = await prisma.$transaction(async (tx) => {
      const created = await tx.agent.create({
        data: { ...req.body, organizationId: orgId, slug, status: 'DRAFT' },
      });
      await tx.agentVersion.create({
        data: {
          agentId: created.id,
          versionNumber: 1,
          status: 'DRAFT',
          configSnapshot: req.body as Prisma.InputJsonValue,
          changelog: 'Initial draft',
        },
      });
      return created;
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'AGENT_CREATED',
      resourceType: 'Agent',
      resourceId: agent.id,
    });
    sendSuccess(res, agent, 201);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requirePermission('agents:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const agent = await prisma.agent.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      include: {
        versions: { orderBy: { versionNumber: 'desc' } },
        providerConfig: { select: { id: true, name: true, providerType: true, defaultModel: true } },
        prompt: { select: { id: true, name: true, status: true } },
      },
    });
    if (!agent) throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');
    sendSuccess(res, agent);
  } catch (err) {
    next(err);
  }
});

router.patch('/:id', requirePermission('agents:write'), validateBody(updateAgentSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const existing = await prisma.agent.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!existing) throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');

    const latestVersion = await prisma.agentVersion.findFirst({
      where: { agentId: existing.id },
      orderBy: { versionNumber: 'desc' },
    });

    const updated = await prisma.$transaction(async (tx) => {
      const ag = await tx.agent.update({
        where: { id: existing.id },
        data: req.body,
      });
      await tx.agentVersion.create({
        data: {
          agentId: existing.id,
          versionNumber: (latestVersion?.versionNumber || 0) + 1,
          status: 'DRAFT',
          configSnapshot: { ...ag } as unknown as Prisma.InputJsonValue,
          changelog: 'Configuration updated',
        },
      });
      return ag;
    });

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'AGENT_UPDATED',
      resourceType: 'Agent',
      resourceId: updated.id,
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/publish', requirePermission('agents:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const existing = await prisma.agent.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!existing) throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');

    const latestVersion = await prisma.agentVersion.findFirst({
      where: { agentId: existing.id },
      orderBy: { versionNumber: 'desc' },
    });

    const published = await prisma.$transaction(async (tx) => {
      const ver = await tx.agentVersion.create({
        data: {
          agentId: existing.id,
          versionNumber: (latestVersion?.versionNumber || 0) + 1,
          status: 'PUBLISHED',
          configSnapshot: existing as unknown as Prisma.InputJsonValue,
          changelog: req.body?.changelog || 'Published release',
          publishedAt: new Date(),
        },
      });
      return tx.agent.update({
        where: { id: existing.id },
        data: { status: 'PUBLISHED', publishedVersionId: ver.id },
      });
    });

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'AGENT_PUBLISHED',
      resourceType: 'Agent',
      resourceId: published.id,
    });
    sendSuccess(res, published);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/deactivate', requirePermission('agents:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const existing = await prisma.agent.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!existing) throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');

    const updated = await prisma.agent.update({
      where: { id: existing.id },
      data: { status: 'DEACTIVATED' },
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission('agents:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const existing = await prisma.agent.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!existing) throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found');

    await prisma.agent.update({
      where: { id: existing.id },
      data: { deletedAt: new Date(), status: 'ARCHIVED' },
    });
    sendSuccess(res, { deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
