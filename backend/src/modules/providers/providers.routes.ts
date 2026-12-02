import { Router } from 'express';
import { ProviderHealthStatus } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { getAiClient } from '../../services/ai-client';
import { decryptSecret, encryptSecret } from '../../utils/crypto';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const createProviderSchema = z.object({
  name: z.string().min(2).max(120),
  providerType: z.enum(['MOCK', 'OPENAI', 'ANTHROPIC', 'GEMINI', 'OPENAI_COMPATIBLE']),
  defaultModel: z.string().min(1),
  baseUrl: z.string().url().optional().nullable(),
  apiKey: z.string().min(4).optional().nullable(),
  timeoutMs: z.number().int().min(1000).max(120000).default(30000),
  maxRetries: z.number().int().min(0).max(5).default(2),
  fallbackProviderId: z.string().uuid().optional().nullable(),
  isDefault: z.boolean().default(false),
});

router.get('/', requirePermission('providers:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const providers = await prisma.providerConfig.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      select: {
        id: true,
        organizationId: true,
        name: true,
        providerType: true,
        defaultModel: true,
        baseUrl: true,
        timeoutMs: true,
        maxRetries: true,
        fallbackProviderId: true,
        isEnabled: true,
        isDefault: true,
        createdAt: true,
        updatedAt: true,
        healthChecks: { orderBy: { checkedAt: 'desc' }, take: 3 },
      },
      orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
    });
    sendSuccess(res, providers);
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('providers:write'), validateBody(createProviderSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const { apiKey, ...rest } = req.body;

    let keyFields: { encryptedApiKey?: string; apiKeyIv?: string; apiKeyAuthTag?: string } = {};
    if (apiKey) {
      const envKey = encryptSecret(apiKey);
      keyFields = {
        encryptedApiKey: envKey.encryptedValue,
        apiKeyIv: envKey.iv,
        apiKeyAuthTag: envKey.authTag,
      };
    }

    const created = await prisma.$transaction(async (tx) => {
      if (rest.isDefault) {
        await tx.providerConfig.updateMany({
          where: { organizationId: orgId, isDefault: true },
          data: { isDefault: false },
        });
      }
      return tx.providerConfig.create({
        data: {
          organizationId: orgId,
          ...rest,
          ...keyFields,
        },
        select: {
          id: true,
          name: true,
          providerType: true,
          defaultModel: true,
          baseUrl: true,
          timeoutMs: true,
          maxRetries: true,
          isEnabled: true,
          isDefault: true,
          createdAt: true,
        },
      });
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'PROVIDER_CONFIGURED',
      resourceType: 'ProviderConfig',
      resourceId: created.id,
      metadata: { providerType: created.providerType, defaultModel: created.defaultModel },
    });
    sendSuccess(res, created, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/health', requirePermission('providers:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const cfg = await prisma.providerConfig.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!cfg) throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Provider configuration not found');

    let decryptedKey: string | null = null;
    if (cfg.encryptedApiKey && cfg.apiKeyIv && cfg.apiKeyAuthTag) {
      decryptedKey = decryptSecret({
        encryptedValue: cfg.encryptedApiKey,
        iv: cfg.apiKeyIv,
        authTag: cfg.apiKeyAuthTag,
      });
    }

    const health = await getAiClient().checkProviderHealth({
      provider_type: cfg.providerType.toLowerCase(),
      model: cfg.defaultModel,
      api_key: decryptedKey,
      base_url: cfg.baseUrl,
    });

    const recorded = await prisma.providerHealth.create({
      data: {
        providerConfigId: cfg.id,
        status: health.status as ProviderHealthStatus,
        latencyMs: health.latency_ms,
        errorMessage: health.status === 'HEALTHY' ? null : health.detail,
      },
    });
    sendSuccess(res, { ...recorded, detail: health.detail });
  } catch (err) {
    next(err);
  }
});

router.delete('/:id', requirePermission('providers:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const cfg = await prisma.providerConfig.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!cfg) throw new AppError(404, 'PROVIDER_NOT_FOUND', 'Provider configuration not found');

    await prisma.providerConfig.update({
      where: { id: cfg.id },
      data: { deletedAt: new Date(), isEnabled: false },
    });
    sendSuccess(res, { deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
