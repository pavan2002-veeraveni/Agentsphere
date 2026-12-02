import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

router.get('/plans', requirePermission('usage:read'), async (_req, res, next) => {
  try {
    const prisma = getPrisma();
    const plans = await prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { monthlyPriceUsd: 'asc' },
    });
    sendSuccess(res, plans);
  } catch (err) {
    next(err);
  }
});

router.get('/subscription', requirePermission('usage:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const [subscription, limit, usageAgg, events] = await Promise.all([
      prisma.subscription.findFirst({
        where: { organizationId: orgId },
        include: { plan: true },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.usageLimit.findUnique({ where: { organizationId: orgId } }),
      prisma.usageRecord.aggregate({
        where: { organizationId: orgId },
        _sum: { totalTokens: true, estimatedCostUsd: true },
      }),
      prisma.billingEvent.findMany({
        where: { organizationId: orgId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
    ]);

    const usedTokens = usageAgg._sum.totalTokens || 0;
    const tokenLimit = limit?.monthlyTokenLimit || subscription?.plan.monthlyTokenQuota || 500000;
    const utilizationPct = Math.min(100, Number(((usedTokens / tokenLimit) * 100).toFixed(2)));
    const warning = limit ? utilizationPct >= limit.alertThresholdPct : false;

    sendSuccess(res, {
      subscription,
      limits: limit,
      usage: {
        usedTokens,
        estimatedCostUsd: Number((usageAgg._sum.estimatedCostUsd || 0).toFixed(4)),
        utilizationPct,
        limitWarning: warning,
      },
      events,
    });
  } catch (err) {
    next(err);
  }
});

router.post(
  '/subscribe',
  requirePermission('billing:manage'),
  validateBody(z.object({ planCode: z.string().min(1) })),
  async (req, res, next) => {
    try {
      const prisma = getPrisma();
      const orgId = req.auth!.organizationId;
      const plan = await prisma.subscriptionPlan.findUnique({ where: { code: req.body.planCode } });
      if (!plan) throw new AppError(404, 'PLAN_NOT_FOUND', 'Subscription plan not found');

      const now = new Date();
      const periodEnd = new Date(now.getTime() + 30 * 86400_000);

      const sub = await prisma.$transaction(async (tx) => {
        await tx.subscription.updateMany({
          where: { organizationId: orgId, status: 'ACTIVE' },
          data: { status: 'CANCELLED' },
        });
        const created = await tx.subscription.create({
          data: {
            organizationId: orgId,
            planId: plan.id,
            status: 'ACTIVE',
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
          },
          include: { plan: true },
        });
        await tx.usageLimit.upsert({
          where: { organizationId: orgId },
          update: { monthlyTokenLimit: plan.monthlyTokenQuota },
          create: {
            organizationId: orgId,
            monthlyTokenLimit: plan.monthlyTokenQuota,
            monthlySpendCapUsd: Math.max(100, plan.monthlyPriceUsd * 2),
          },
        });
        await tx.billingEvent.create({
          data: {
            organizationId: orgId,
            eventType: 'PLAN_CHANGED',
            amountUsd: plan.monthlyPriceUsd,
            description: `Subscribed to ${plan.name} plan (simulated billing)`,
          },
        });
        return created;
      });

      await recordAuditLog({
        organizationId: orgId,
        actorUserId: req.auth!.userId,
        action: 'SUBSCRIPTION_CHANGED',
        resourceType: 'Subscription',
        resourceId: sub.id,
        metadata: { planCode: plan.code },
      });
      sendSuccess(res, sub);
    } catch (err) {
      next(err);
    }
  }
);

router.patch(
  '/limits',
  requirePermission('billing:manage'),
  validateBody(
    z.object({
      monthlyTokenLimit: z.number().int().min(1000).optional(),
      monthlySpendCapUsd: z.number().min(1).optional(),
      maxConcurrentRuns: z.number().int().min(1).max(100).optional(),
      alertThresholdPct: z.number().int().min(10).max(100).optional(),
    })
  ),
  async (req, res, next) => {
    try {
      const prisma = getPrisma();
      const updated = await prisma.usageLimit.upsert({
        where: { organizationId: req.auth!.organizationId },
        update: req.body,
        create: {
          organizationId: req.auth!.organizationId,
          monthlyTokenLimit: req.body.monthlyTokenLimit || 500000,
          monthlySpendCapUsd: req.body.monthlySpendCapUsd || 100,
          maxConcurrentRuns: req.body.maxConcurrentRuns || 5,
          alertThresholdPct: req.body.alertThresholdPct || 80,
        },
      });
      sendSuccess(res, updated);
    } catch (err) {
      next(err);
    }
  }
);

export default router;
