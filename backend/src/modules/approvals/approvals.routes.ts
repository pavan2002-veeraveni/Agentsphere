import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { resumeExecutionAfterApproval } from '../../services/orchestration-engine';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const decisionSchema = z.object({
  comment: z.string().max(1000).optional(),
});

router.get('/', requirePermission('approvals:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : undefined;
    const approvals = await prisma.approvalRequest.findMany({
      where: {
        organizationId: req.auth!.organizationId,
        ...(statusFilter ? { status: statusFilter as 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' } : {}),
      },
      include: {
        execution: {
          select: {
            id: true,
            status: true,
            inputPayload: true,
            agent: { select: { id: true, name: true } },
          },
        },
        reviewedBy: { select: { id: true, email: true, fullName: true } },
        events: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, approvals);
  } catch (err) {
    next(err);
  }
});

async function handleDecision(
  approvalId: string,
  organizationId: string,
  reviewerId: string,
  approved: boolean,
  comment?: string
) {
  const prisma = getPrisma();
  const request = await prisma.approvalRequest.findFirst({
    where: { id: approvalId, organizationId },
  });
  if (!request) {
    throw new AppError(404, 'APPROVAL_NOT_FOUND', 'Approval request not found');
  }
  if (request.status !== 'PENDING') {
    throw new AppError(409, 'APPROVAL_ALREADY_DECIDED', `Approval request is already ${request.status}`);
  }
  if (request.expiresAt < new Date()) {
    await prisma.$transaction([
      prisma.approvalRequest.update({
        where: { id: request.id },
        data: { status: 'EXPIRED', decidedAt: new Date() },
      }),
      prisma.approvalEvent.create({
        data: { approvalRequestId: request.id, actorUserId: reviewerId, eventType: 'EXPIRED', comment: 'Expired before review' },
      }),
      prisma.execution.update({
        where: { id: request.executionId },
        data: { status: 'TIMED_OUT', errorMessage: 'Approval request expired', completedAt: new Date() },
      }),
    ]);
    throw new AppError(410, 'APPROVAL_EXPIRED', 'Approval request has expired');
  }

  const nextStatus = approved ? 'APPROVED' : 'REJECTED';
  const updated = await prisma.$transaction(async (tx) => {
    // Atomic conditional update prevents duplicate concurrent approval race conditions
    const count = await tx.approvalRequest.updateMany({
      where: { id: request.id, organizationId, status: 'PENDING' },
      data: {
        status: nextStatus,
        reviewedById: reviewerId,
        reviewerComment: comment || null,
        decidedAt: new Date(),
      },
    });
    if (count.count === 0) {
      throw new AppError(409, 'APPROVAL_ALREADY_DECIDED', 'Approval request was already decided concurrently');
    }
    await tx.approvalEvent.create({
      data: {
        approvalRequestId: request.id,
        actorUserId: reviewerId,
        eventType: nextStatus,
        comment: comment || null,
      },
    });
    return tx.approvalRequest.findUnique({ where: { id: request.id } });
  });

  const executionStatus = await resumeExecutionAfterApproval({
    executionId: request.executionId,
    organizationId,
    approved,
    reviewerId,
    comment,
  });

  await recordAuditLog({
    organizationId,
    actorUserId: reviewerId,
    action: approved ? 'APPROVAL_GRANTED' : 'APPROVAL_REJECTED',
    resourceType: 'ApprovalRequest',
    resourceId: request.id,
    metadata: { executionId: request.executionId, executionStatus, comment },
  });

  return { approval: updated, executionStatus };
}

router.post('/:id/approve', requirePermission('approvals:decide'), validateBody(decisionSchema), async (req, res, next) => {
  try {
    const result = await handleDecision(
      String(req.params.id),
      req.auth!.organizationId,
      req.auth!.userId,
      true,
      req.body.comment
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

router.post('/:id/reject', requirePermission('approvals:decide'), validateBody(decisionSchema), async (req, res, next) => {
  try {
    const result = await handleDecision(
      String(req.params.id),
      req.auth!.organizationId,
      req.auth!.userId,
      false,
      req.body.comment
    );
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

export default router;
