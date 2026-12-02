import { Router } from 'express';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePlatformAdmin } from '../../middleware/rbac';
import { getAiClient } from '../../services/ai-client';
import { sendSuccess } from '../../utils/response';

const router = Router();
router.use(authenticateRequest, requirePlatformAdmin);

router.get('/overview', async (_req, res, next) => {
  try {
    const prisma = getPrisma();
    const [organizations, users, totalExecutions, usageAgg, providers, recentAudits] = await Promise.all([
      prisma.organization.findMany({
        include: {
          _count: { select: { members: true, agents: true, executions: true, documents: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.user.findMany({
        select: { id: true, email: true, fullName: true, isPlatformAdmin: true, isActive: true, lastLoginAt: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      }),
      prisma.execution.count(),
      prisma.usageRecord.aggregate({ _sum: { totalTokens: true, estimatedCostUsd: true } }),
      prisma.providerConfig.findMany({
        select: {
          id: true,
          organizationId: true,
          name: true,
          providerType: true,
          defaultModel: true,
          isEnabled: true,
          healthChecks: { orderBy: { checkedAt: 'desc' }, take: 1 },
        },
      }),
      prisma.auditLog.findMany({
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: { actor: { select: { email: true } } },
      }),
    ]);

    let aiServiceHealth: Record<string, unknown> = { status: 'UNAVAILABLE' };
    try {
      const mockHealth = await getAiClient().checkProviderHealth({ provider_type: 'mock' });
      aiServiceHealth = { status: 'HEALTHY', detail: mockHealth.detail };
    } catch (err) {
      aiServiceHealth = { status: 'UNAVAILABLE', detail: err instanceof Error ? err.message : String(err) };
    }

    sendSuccess(res, {
      platformStats: {
        organizationCount: organizations.length,
        userCount: users.length,
        totalExecutions,
        totalTokens: usageAgg._sum.totalTokens || 0,
        totalCostUsd: Number((usageAgg._sum.estimatedCostUsd || 0).toFixed(4)),
      },
      systemHealth: {
        database: 'HEALTHY',
        aiService: aiServiceHealth,
      },
      organizations,
      users,
      providers,
      recentAudits,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
