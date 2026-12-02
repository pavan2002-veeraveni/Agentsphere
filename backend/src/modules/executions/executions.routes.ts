import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { runExecutionStateMachine } from '../../services/orchestration-engine';
import { parsePagination } from '../../utils/pagination';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const triggerExecutionSchema = z.object({
  agentId: z.string().uuid(),
  prompt: z.string().min(1).max(16000),
  variables: z.record(z.unknown()).optional(),
  idempotencyKey: z.string().max(128).optional(),
});

router.get('/', requirePermission('executions:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const { page, limit, skip } = parsePagination(req);
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;

    const where: Prisma.ExecutionWhereInput = {
      organizationId: req.auth!.organizationId,
      ...(statusFilter ? { status: statusFilter as Prisma.EnumExecutionStatusFilter } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.execution.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          agent: { select: { id: true, name: true, modelName: true } },
          workflow: { select: { id: true, name: true } },
          triggeredBy: { select: { id: true, email: true, fullName: true } },
        },
      }),
      prisma.execution.count({ where }),
    ]);

    sendSuccess(res, items, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('executions:run'), validateBody(triggerExecutionSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const idempotencyKey = req.header('Idempotency-Key') || req.body.idempotencyKey || null;

    if (idempotencyKey) {
      const existing = await prisma.execution.findUnique({
        where: { organizationId_idempotencyKey: { organizationId: orgId, idempotencyKey } },
        include: { steps: true, traces: true, toolCalls: true, approvalRequests: true },
      });
      if (existing) {
        sendSuccess(res, existing, 200, { idempotentReplay: true });
        return;
      }
    }

    const agent = await prisma.agent.findFirst({
      where: { id: req.body.agentId, organizationId: orgId, deletedAt: null },
    });
    if (!agent) {
      throw new AppError(404, 'AGENT_NOT_FOUND', 'Agent not found in your organization');
    }
    if (agent.status === 'DEACTIVATED' || agent.status === 'ARCHIVED') {
      throw new AppError(400, 'AGENT_INACTIVE', 'Cannot execute a deactivated or archived agent');
    }

    const execution = await prisma.execution.create({
      data: {
        organizationId: orgId,
        agentId: agent.id,
        triggeredById: req.auth!.userId,
        idempotencyKey,
        status: 'CREATED',
        maxSteps: agent.maxSteps,
        inputPayload: {
          prompt: req.body.prompt,
          ...(req.body.variables ? { variables: req.body.variables } : {}),
        } as Prisma.InputJsonValue,
      },
    });

    await runExecutionStateMachine(execution.id, orgId);

    const detail = await prisma.execution.findUnique({
      where: { id: execution.id },
      include: {
        agent: { select: { id: true, name: true, modelName: true } },
        steps: { orderBy: { stepIndex: 'asc' } },
        traces: { orderBy: { timestamp: 'asc' } },
        toolCalls: true,
        approvalRequests: true,
      },
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'EXECUTION_TRIGGERED',
      resourceType: 'Execution',
      resourceId: execution.id,
      metadata: { agentId: agent.id, status: detail?.status },
    });

    sendSuccess(res, detail, 201);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', requirePermission('executions:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const execution = await prisma.execution.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
      include: {
        agent: { select: { id: true, name: true, modelName: true } },
        workflow: { select: { id: true, name: true } },
        steps: { orderBy: { stepIndex: 'asc' } },
        traces: { orderBy: { timestamp: 'asc' } },
        toolCalls: { include: { tool: { select: { id: true, name: true, slug: true } } } },
        approvalRequests: { include: { events: true } },
      },
    });
    if (!execution) throw new AppError(404, 'EXECUTION_NOT_FOUND', 'Execution not found');
    sendSuccess(res, execution);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/cancel', requirePermission('executions:run'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const execution = await prisma.execution.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!execution) throw new AppError(404, 'EXECUTION_NOT_FOUND', 'Execution not found');
    if (['COMPLETED', 'FAILED', 'CANCELLED', 'TIMED_OUT'].includes(execution.status)) {
      throw new AppError(409, 'ALREADY_TERMINAL', `Execution is already ${execution.status}`);
    }

    const updated = await prisma.execution.update({
      where: { id: execution.id },
      data: { status: 'CANCELLED', completedAt: new Date() },
    });
    await prisma.approvalRequest.updateMany({
      where: { executionId: execution.id, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedAt: new Date() },
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/retry', requirePermission('executions:run'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const execution = await prisma.execution.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId },
    });
    if (!execution) throw new AppError(404, 'EXECUTION_NOT_FOUND', 'Execution not found');
    if (execution.retryCount >= execution.maxRetries) {
      throw new AppError(400, 'MAX_RETRIES_EXCEEDED', 'Execution has reached maximum retry limit');
    }

    await prisma.execution.update({
      where: { id: execution.id },
      data: {
        status: 'CREATED',
        retryCount: { increment: 1 },
        errorMessage: null,
        completedAt: null,
      },
    });

    await runExecutionStateMachine(execution.id, req.auth!.organizationId);
    const updated = await prisma.execution.findUnique({
      where: { id: execution.id },
      include: { steps: true, traces: true, approvalRequests: true },
    });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

export default router;
