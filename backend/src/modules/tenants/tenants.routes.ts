import { Router } from 'express';
import { v4 as uuidv4 } from 'uuid';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { generateOpaqueToken, sha256Hex } from '../../utils/crypto';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const createOrgSchema = z.object({
  name: z.string().min(2).max(120),
});

const updateOrgSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  settings: z.record(z.unknown()).optional(),
});

const createApiKeySchema = z.object({
  name: z.string().min(2).max(100),
  scopes: z.array(z.string()).min(1),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

router.get('/', async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const memberships = await prisma.organizationMember.findMany({
      where: { userId: req.auth!.userId, status: 'ACTIVE', deletedAt: null },
      include: { organization: true, role: true },
    });
    sendSuccess(
      res,
      memberships.map((m) => ({
        ...m.organization,
        role: m.role.slug,
        isCurrent: m.organizationId === req.auth!.organizationId,
      }))
    );
  } catch (err) {
    next(err);
  }
});

router.post('/', validateBody(createOrgSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const slugBase = req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
    const slug = `${slugBase || 'org'}-${uuidv4().slice(0, 6)}`;
    const ownerRole = await prisma.role.findUnique({ where: { slug: 'ORGANIZATION_OWNER' } });
    if (!ownerRole) throw new AppError(500, 'ROLE_MISSING', 'System role ORGANIZATION_OWNER not initialized');

    const org = await prisma.$transaction(async (tx) => {
      const created = await tx.organization.create({
        data: { name: req.body.name, slug, status: 'ACTIVE' },
      });
      await tx.organizationMember.create({
        data: { organizationId: created.id, userId: req.auth!.userId, roleId: ownerRole.id, status: 'ACTIVE' },
      });
      await tx.providerConfig.create({
        data: {
          organizationId: created.id,
          name: 'Default Mock Gateway',
          providerType: 'MOCK',
          defaultModel: 'mock-gpt-4o-mini',
          isEnabled: true,
          isDefault: true,
        },
      });
      await tx.usageLimit.create({
        data: { organizationId: created.id, monthlyTokenLimit: 500000, monthlySpendCapUsd: 100 },
      });
      return created;
    });

    await recordAuditLog({
      organizationId: org.id,
      actorUserId: req.auth!.userId,
      action: 'ORGANIZATION_CREATED',
      resourceType: 'Organization',
      resourceId: org.id,
      correlationId: res.locals.correlationId,
    });
    sendSuccess(res, org, 201);
  } catch (err) {
    next(err);
  }
});

router.get('/current', requirePermission('organization:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const org = await prisma.organization.findUnique({ where: { id: req.auth!.organizationId } });
    sendSuccess(res, org);
  } catch (err) {
    next(err);
  }
});

router.patch('/current', requirePermission('organization:write'), validateBody(updateOrgSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const updated = await prisma.organization.update({
      where: { id: req.auth!.organizationId },
      data: {
        ...(req.body.name ? { name: req.body.name } : {}),
        ...(req.body.settings ? { settings: req.body.settings } : {}),
      },
    });
    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'ORGANIZATION_UPDATED',
      resourceType: 'Organization',
      resourceId: updated.id,
      correlationId: res.locals.correlationId,
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.get('/api-keys', requirePermission('apikeys:manage'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const keys = await prisma.apiKey.findMany({
      where: { organizationId: req.auth!.organizationId },
      select: {
        id: true,
        name: true,
        keyPrefix: true,
        scopes: true,
        lastUsedAt: true,
        expiresAt: true,
        revokedAt: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, keys);
  } catch (err) {
    next(err);
  }
});

router.post('/api-keys', requirePermission('apikeys:manage'), validateBody(createApiKeySchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const rawKey = `as_live_${generateOpaqueToken(24)}`;
    const prefix = rawKey.slice(0, 14);
    const expiresAt = req.body.expiresInDays
      ? new Date(Date.now() + req.body.expiresInDays * 86400_000)
      : null;

    const record = await prisma.apiKey.create({
      data: {
        organizationId: req.auth!.organizationId,
        createdById: req.auth!.userId,
        name: req.body.name,
        keyPrefix: prefix,
        keyHash: sha256Hex(rawKey),
        scopes: req.body.scopes,
        expiresAt,
      },
    });

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'API_KEY_CREATED',
      resourceType: 'ApiKey',
      resourceId: record.id,
      metadata: { scopes: req.body.scopes },
    });

    sendSuccess(
      res,
      {
        id: record.id,
        name: record.name,
        keyPrefix: record.keyPrefix,
        scopes: record.scopes,
        plaintextKey: rawKey,
        expiresAt: record.expiresAt,
      },
      201
    );
  } catch (err) {
    next(err);
  }
});

router.delete('/api-keys/:id', requirePermission('apikeys:manage'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const existing = await prisma.apiKey.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!existing) throw new AppError(404, 'API_KEY_NOT_FOUND', 'API key not found in organization');

    await prisma.apiKey.update({
      where: { id: existing.id },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'API_KEY_REVOKED',
      resourceType: 'ApiKey',
      resourceId: existing.id,
    });
    sendSuccess(res, { revoked: true });
  } catch (err) {
    next(err);
  }
});

export default router;
