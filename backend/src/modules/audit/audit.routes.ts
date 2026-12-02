import { Router } from 'express';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { parsePagination } from '../../utils/pagination';
import { sendSuccess } from '../../utils/response';

const router = Router();
router.use(authenticateRequest);

router.get('/', requirePermission('audit:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const { page, limit, skip } = parsePagination(req);
    const action = typeof req.query.action === 'string' && req.query.action ? req.query.action : undefined;

    const where = {
      organizationId: req.auth!.organizationId,
      ...(action ? { action: { contains: action, mode: 'insensitive' as const } } : {}),
    };

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: { actor: { select: { id: true, email: true, fullName: true } } },
      }),
      prisma.auditLog.count({ where }),
    ]);

    sendSuccess(res, logs, 200, { page, limit, total });
  } catch (err) {
    next(err);
  }
});

export default router;
