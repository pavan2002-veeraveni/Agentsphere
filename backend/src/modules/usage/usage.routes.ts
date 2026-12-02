import { Router } from 'express';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { sendSuccess } from '../../utils/response';

const router = Router();
router.use(authenticateRequest);

router.get('/summary', requirePermission('usage:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;

    const [
      totalAgents,
      activeAgents,
      totalExecutions,
      successfulExecutions,
      failedExecutions,
      waitingApprovals,
      usageAgg,
      recentExecutions,
      providers,
      usageRecords,
    ] = await Promise.all([
      prisma.agent.count({ where: { organizationId: orgId, deletedAt: null } }),
      prisma.agent.count({ where: { organizationId: orgId, status: 'PUBLISHED', deletedAt: null } }),
      prisma.execution.count({ where: { organizationId: orgId } }),
      prisma.execution.count({ where: { organizationId: orgId, status: 'COMPLETED' } }),
      prisma.execution.count({ where: { organizationId: orgId, status: { in: ['FAILED', 'TIMED_OUT'] } } }),
      prisma.approvalRequest.count({ where: { organizationId: orgId, status: 'PENDING' } }),
      prisma.usageRecord.aggregate({
        where: { organizationId: orgId },
        _sum: { promptTokens: true, completionTokens: true, totalTokens: true, estimatedCostUsd: true },
      }),
      prisma.execution.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: 'desc' },
        take: 8,
        include: { agent: { select: { name: true } } },
      }),
      prisma.providerConfig.findMany({
        where: { organizationId: orgId, deletedAt: null },
        include: { healthChecks: { orderBy: { checkedAt: 'desc' }, take: 1 } },
      }),
      prisma.usageRecord.findMany({
        where: { organizationId: orgId },
        orderBy: { recordedAt: 'asc' },
        take: 100,
      }),
    ]);

    const dailyMap = new Map<string, { date: string; tokens: number; costUsd: number; runs: number }>();
    for (const rec of usageRecords) {
      const day = rec.recordedAt.toISOString().slice(0, 10);
      const curr = dailyMap.get(day) || { date: day, tokens: 0, costUsd: 0, runs: 0 };
      curr.tokens += rec.totalTokens;
      curr.costUsd = Number((curr.costUsd + rec.estimatedCostUsd).toFixed(6));
      curr.runs += 1;
      dailyMap.set(day, curr);
    }

    sendSuccess(res, {
      kpis: {
        totalAgents,
        activeAgents,
        totalExecutions,
        successfulExecutions,
        failedExecutions,
        waitingApprovals,
        totalTokens: usageAgg._sum.totalTokens || 0,
        promptTokens: usageAgg._sum.promptTokens || 0,
        completionTokens: usageAgg._sum.completionTokens || 0,
        estimatedCostUsd: Number((usageAgg._sum.estimatedCostUsd || 0).toFixed(4)),
      },
      trends: Array.from(dailyMap.values()),
      recentActivity: recentExecutions,
      providerStatus: providers.map((p) => ({
        id: p.id,
        name: p.name,
        providerType: p.providerType,
        defaultModel: p.defaultModel,
        isEnabled: p.isEnabled,
        latestHealth: p.healthChecks[0]?.status || 'UNCONFIGURED',
      })),
    });
  } catch (err) {
    next(err);
  }
});

router.get('/records', requirePermission('usage:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const records = await prisma.usageRecord.findMany({
      where: { organizationId: req.auth!.organizationId },
      orderBy: { recordedAt: 'desc' },
      take: 100,
    });
    sendSuccess(res, records);
  } catch (err) {
    next(err);
  }
});

export default router;
