import { Router } from 'express';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { validateBody } from '../../middleware/validate';
import { sendSuccess } from '../../utils/response';
import {
  createPasswordReset,
  loginUser,
  logoutSession,
  registerUser,
  resetPasswordWithToken,
  rotateRefreshToken,
} from './auth.service';

const router = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(128),
  fullName: z.string().min(2).max(120),
  organizationName: z.string().min(2).max(120),
});

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const refreshSchema = z.object({
  refreshToken: z.string().min(10),
});

const forgotSchema = z.object({
  email: z.string().email(),
});

const resetSchema = z.object({
  token: z.string().min(10),
  newPassword: z.string().min(8).max(128),
});

router.post('/register', validateBody(registerSchema), async (req, res, next) => {
  try {
    const result = await registerUser(req.body);
    sendSuccess(res, result, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/login', validateBody(loginSchema), async (req, res, next) => {
  try {
    const result = await loginUser({
      ...req.body,
      userAgent: req.header('User-Agent'),
      ip: req.ip,
    });
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

router.post('/refresh', validateBody(refreshSchema), async (req, res, next) => {
  try {
    const tokens = await rotateRefreshToken(
      req.body.refreshToken,
      req.header('User-Agent'),
      req.ip
    );
    sendSuccess(res, tokens);
  } catch (err) {
    next(err);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    await logoutSession(req.body?.refreshToken, req.auth?.userId);
    sendSuccess(res, { loggedOut: true });
  } catch (err) {
    next(err);
  }
});

router.post('/forgot-password', validateBody(forgotSchema), async (req, res, next) => {
  try {
    const result = await createPasswordReset(req.body.email);
    sendSuccess(res, result);
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', validateBody(resetSchema), async (req, res, next) => {
  try {
    await resetPasswordWithToken(req.body.token, req.body.newPassword);
    sendSuccess(res, { passwordReset: true });
  } catch (err) {
    next(err);
  }
});

router.get('/me', authenticateRequest, async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const user = await prisma.user.findUnique({
      where: { id: req.auth!.userId },
      select: { id: true, email: true, fullName: true, isPlatformAdmin: true, lastLoginAt: true },
    });
    const memberships = await prisma.organizationMember.findMany({
      where: { userId: req.auth!.userId, status: 'ACTIVE', deletedAt: null },
      include: { organization: true, role: true },
    });
    sendSuccess(res, {
      user,
      activeOrganizationId: req.auth!.organizationId,
      roleSlug: req.auth!.roleSlug,
      permissions: req.auth!.permissions,
      organizations: memberships.map((m) => ({
        id: m.organization.id,
        name: m.organization.name,
        slug: m.organization.slug,
        role: m.role.slug,
      })),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
