import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const createPromptSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  content: z.string().min(1),
  variables: z.array(z.string()).default([]),
  changelog: z.string().max(300).optional(),
});

const createVersionSchema = z.object({
  content: z.string().min(1),
  variables: z.array(z.string()).default([]),
  changelog: z.string().max(300).optional(),
});

router.get('/', requirePermission('prompts:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const prompts = await prisma.prompt.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      include: { versions: { orderBy: { versionNumber: 'desc' } } },
      orderBy: { updatedAt: 'desc' },
    });
    sendSuccess(res, prompts);
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('prompts:write'), validateBody(createPromptSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;

    const prompt = await prisma.$transaction(async (tx) => {
      const p = await tx.prompt.create({
        data: {
          organizationId: orgId,
          name: req.body.name,
          slug,
          description: req.body.description,
          status: 'DRAFT',
        },
      });
      const v1 = await tx.promptVersion.create({
        data: {
          promptId: p.id,
          versionNumber: 1,
          content: req.body.content,
          variables: req.body.variables as Prisma.InputJsonValue,
          changelog: req.body.changelog || 'Initial draft version',
          status: 'DRAFT',
          createdById: req.auth!.userId,
        },
      });
      return tx.prompt.update({
        where: { id: p.id },
        data: { currentVersionId: v1.id },
        include: { versions: true },
      });
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'PROMPT_CREATED',
      resourceType: 'Prompt',
      resourceId: prompt.id,
    });
    sendSuccess(res, prompt, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/versions', requirePermission('prompts:write'), validateBody(createVersionSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const prompt = await prisma.prompt.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!prompt) throw new AppError(404, 'PROMPT_NOT_FOUND', 'Prompt not found');

    const nextNum = (prompt.versions[0]?.versionNumber || 0) + 1;
    const version = await prisma.promptVersion.create({
      data: {
        promptId: prompt.id,
        versionNumber: nextNum,
        content: req.body.content,
        variables: req.body.variables as Prisma.InputJsonValue,
        changelog: req.body.changelog || `Version ${nextNum}`,
        status: 'DRAFT',
        createdById: req.auth!.userId,
      },
    });
    sendSuccess(res, version, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/versions/:versionId/publish', requirePermission('prompts:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const prompt = await prisma.prompt.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!prompt) throw new AppError(404, 'PROMPT_NOT_FOUND', 'Prompt not found');

    const ver = await prisma.promptVersion.findFirst({
      where: { id: String(req.params.versionId), promptId: prompt.id },
    });
    if (!ver) throw new AppError(404, 'PROMPT_VERSION_NOT_FOUND', 'Prompt version not found');

    await prisma.$transaction([
      prisma.promptVersion.update({
        where: { id: ver.id },
        data: { status: 'PUBLISHED', publishedAt: new Date() },
      }),
      prisma.prompt.update({
        where: { id: prompt.id },
        data: { status: 'PUBLISHED', currentVersionId: ver.id },
      }),
    ]);

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'PROMPT_VERSION_PUBLISHED',
      resourceType: 'PromptVersion',
      resourceId: ver.id,
    });
    sendSuccess(res, { publishedVersionId: ver.id, versionNumber: ver.versionNumber });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/rollback', requirePermission('prompts:write'), validateBody(z.object({ versionId: z.string().uuid() })), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const prompt = await prisma.prompt.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!prompt) throw new AppError(404, 'PROMPT_NOT_FOUND', 'Prompt not found');

    const target = await prisma.promptVersion.findFirst({
      where: { id: req.body.versionId, promptId: prompt.id },
    });
    if (!target) throw new AppError(404, 'PROMPT_VERSION_NOT_FOUND', 'Target version not found');

    const nextNum = (prompt.versions[0]?.versionNumber || 0) + 1;
    const rolledBack = await prisma.$transaction(async (tx) => {
      const created = await tx.promptVersion.create({
        data: {
          promptId: prompt.id,
          versionNumber: nextNum,
          content: target.content,
          variables: target.variables as Prisma.InputJsonValue,
          changelog: `Rollback to v${target.versionNumber}`,
          status: 'PUBLISHED',
          publishedAt: new Date(),
          createdById: req.auth!.userId,
        },
      });
      await tx.prompt.update({
        where: { id: prompt.id },
        data: { status: 'PUBLISHED', currentVersionId: created.id },
      });
      return created;
    });

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'PROMPT_ROLLED_BACK',
      resourceType: 'Prompt',
      resourceId: prompt.id,
      metadata: { targetVersion: target.versionNumber, newVersion: rolledBack.versionNumber },
    });
    sendSuccess(res, rolledBack);
  } catch (err) {
    next(err);
  }
});

export default router;
