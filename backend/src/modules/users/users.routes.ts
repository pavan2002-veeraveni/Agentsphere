import { Router } from 'express';
import { RoleSlug } from '@prisma/client';
import { z } from 'zod';
import { env } from '../../config/env';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { generateOpaqueToken, sha256Hex } from '../../utils/crypto';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const inviteSchema = z.object({
  email: z.string().email(),
  roleSlug: z.enum(['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR']),
});

const updateRoleSchema = z.object({
  roleSlug: z.enum(['ORGANIZATION_OWNER', 'AI_BUILDER', 'WORKFLOW_OPERATOR', 'AUDITOR']),
});

router.get('/roles', requirePermission('members:read'), async (_req, res, next) => {
  try {
    const prisma = getPrisma();
    const roles = await prisma.role.findMany({ orderBy: { name: 'asc' } });
    sendSuccess(res, roles);
  } catch (err) {
    next(err);
  }
});

router.get('/', requirePermission('members:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const members = await prisma.organizationMember.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      include: {
        user: { select: { id: true, email: true, fullName: true, lastLoginAt: true } },
        role: { select: { id: true, name: true, slug: true } },
      },
      orderBy: { joinedAt: 'asc' },
    });
    const invitations = await prisma.organizationInvitation.findMany({
      where: { organizationId: req.auth!.organizationId, status: 'PENDING' },
      include: { role: { select: { name: true, slug: true } } },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, { members, invitations });
  } catch (err) {
    next(err);
  }
});

router.post('/invitations', requirePermission('members:manage'), validateBody(inviteSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const role = await prisma.role.findUnique({ where: { slug: req.body.roleSlug as RoleSlug } });
    if (!role) throw new AppError(400, 'INVALID_ROLE', 'Unknown role');

    const rawToken = generateOpaqueToken(20);
    const invitation = await prisma.organizationInvitation.create({
      data: {
        organizationId: req.auth!.organizationId,
        email: req.body.email.trim().toLowerCase(),
        roleId: role.id,
        invitedById: req.auth!.userId,
        tokenHash: sha256Hex(rawToken),
        expiresAt: new Date(Date.now() + 7 * 86400_000),
      },
    });

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'MEMBER_INVITED',
      resourceType: 'OrganizationInvitation',
      resourceId: invitation.id,
      metadata: { email: invitation.email, roleSlug: req.body.roleSlug },
    });

    sendSuccess(
      res,
      {
        id: invitation.id,
        email: invitation.email,
        status: invitation.status,
        expiresAt: invitation.expiresAt,
        ...(env.nodeEnv !== 'production' ? { inviteToken: rawToken } : {}),
      },
      201
    );
  } catch (err) {
    next(err);
  }
});

router.post('/invitations/accept', validateBody(z.object({ token: z.string().min(10) })), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const invite = await prisma.organizationInvitation.findUnique({
      where: { tokenHash: sha256Hex(req.body.token) },
    });
    if (!invite || invite.status !== 'PENDING' || invite.expiresAt < new Date()) {
      throw new AppError(400, 'INVALID_INVITATION', 'Invitation is invalid or expired');
    }

    await prisma.$transaction([
      prisma.organizationMember.upsert({
        where: {
          organizationId_userId: { organizationId: invite.organizationId, userId: req.auth!.userId },
        },
        update: { roleId: invite.roleId, status: 'ACTIVE', deletedAt: null },
        create: {
          organizationId: invite.organizationId,
          userId: req.auth!.userId,
          roleId: invite.roleId,
          status: 'ACTIVE',
        },
      }),
      prisma.organizationInvitation.update({
        where: { id: invite.id },
        data: { status: 'ACCEPTED', acceptedAt: new Date() },
      }),
    ]);

    sendSuccess(res, { accepted: true, organizationId: invite.organizationId });
  } catch (err) {
    next(err);
  }
});

router.patch('/:memberId/role', requirePermission('members:manage'), validateBody(updateRoleSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const member = await prisma.organizationMember.findFirst({
      where: { id: String(req.params.memberId), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!member) throw new AppError(404, 'MEMBER_NOT_FOUND', 'Organization member not found');

    const role = await prisma.role.findUnique({ where: { slug: req.body.roleSlug as RoleSlug } });
    if (!role) throw new AppError(400, 'INVALID_ROLE', 'Invalid role slug');

    const updated = await prisma.organizationMember.update({
      where: { id: member.id },
      data: { roleId: role.id },
      include: { role: true, user: { select: { id: true, email: true, fullName: true } } },
    });

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'MEMBER_ROLE_UPDATED',
      resourceType: 'OrganizationMember',
      resourceId: member.id,
      metadata: { newRole: req.body.roleSlug },
    });

    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.delete('/:memberId', requirePermission('members:manage'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const member = await prisma.organizationMember.findFirst({
      where: { id: String(req.params.memberId), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!member) throw new AppError(404, 'MEMBER_NOT_FOUND', 'Member not found');
    if (member.userId === req.auth!.userId) {
      throw new AppError(400, 'CANNOT_REMOVE_SELF', 'You cannot remove yourself from the organization');
    }

    await prisma.organizationMember.update({
      where: { id: member.id },
      data: { deletedAt: new Date(), status: 'SUSPENDED' },
    });
    sendSuccess(res, { removed: true });
  } catch (err) {
    next(err);
  }
});

export default router;
