import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { RoleSlug } from '@prisma/client';
import { env } from '../config/env';
import { getPrisma } from '../database/prisma';
import { recordAuditLog } from '../modules/audit/audit.service';
import { sha256Hex } from '../utils/crypto';
import { AppError } from '../utils/response';

export interface AuthContext {
  authType: 'jwt' | 'api_key';
  userId: string;
  email: string;
  isPlatformAdmin: boolean;
  organizationId: string;
  roleSlug: RoleSlug;
  permissions: string[];
  apiKeyId?: string;
  apiKeyScopes?: string[];
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

interface JwtAccessPayload {
  sub: string;
  email: string;
  orgId?: string;
  type: 'access';
}

export async function authenticateRequest(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const prisma = getPrisma();
    const apiKeyHeader = req.header('X-Api-Key');
    const authHeader = req.header('Authorization');
    const requestedOrgHeader = req.header('X-Organization-Id');

    // 1. Scoped API Key authentication
    if (apiKeyHeader) {
      const keyHash = sha256Hex(apiKeyHeader.trim());
      const keyRecord = await prisma.apiKey.findUnique({
        where: { keyHash },
        include: { organization: true, createdBy: true },
      });
      if (!keyRecord || keyRecord.revokedAt || (keyRecord.expiresAt && keyRecord.expiresAt < new Date())) {
        await recordAuditLog({
          action: 'API_KEY_AUTH_FAILED',
          resourceType: 'ApiKey',
          status: 'DENIED',
          correlationId: res.locals.correlationId,
          ipAddress: req.ip,
          metadata: { reason: 'Invalid, expired, or revoked API key' },
        });
        throw new AppError(401, 'INVALID_API_KEY', 'Invalid, expired, or revoked API key');
      }

      if (requestedOrgHeader && requestedOrgHeader !== keyRecord.organizationId) {
        await recordAuditLog({
          organizationId: keyRecord.organizationId,
          actorUserId: keyRecord.createdById,
          action: 'TENANT_ISOLATION_VIOLATION',
          resourceType: 'Organization',
          resourceId: requestedOrgHeader,
          status: 'DENIED',
          correlationId: res.locals.correlationId,
          ipAddress: req.ip,
          metadata: { authType: 'api_key', attemptedOrgId: requestedOrgHeader },
        });
        throw new AppError(403, 'TENANT_ACCESS_DENIED', 'API key is not authorized for the requested organization');
      }

      await prisma.apiKey.update({
        where: { id: keyRecord.id },
        data: { lastUsedAt: new Date() },
      });

      req.auth = {
        authType: 'api_key',
        userId: keyRecord.createdById,
        email: keyRecord.createdBy.email,
        isPlatformAdmin: false,
        organizationId: keyRecord.organizationId,
        roleSlug: 'AI_BUILDER',
        permissions: keyRecord.scopes,
        apiKeyId: keyRecord.id,
        apiKeyScopes: keyRecord.scopes,
      };
      return next();
    }

    // 2. Bearer JWT authentication
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(401, 'UNAUTHORIZED', 'Missing Authorization Bearer token or X-Api-Key');
    }

    const token = authHeader.slice(7).trim();
    let decoded: JwtAccessPayload;
    try {
      decoded = jwt.verify(token, env.jwtAccessSecret) as JwtAccessPayload;
    } catch {
      throw new AppError(401, 'TOKEN_EXPIRED_OR_INVALID', 'Access token is invalid or expired');
    }

    if (decoded.type !== 'access' || !decoded.sub) {
      throw new AppError(401, 'INVALID_TOKEN_TYPE', 'Invalid access token payload');
    }

    const user = await prisma.user.findUnique({ where: { id: decoded.sub } });
    if (!user || !user.isActive || user.deletedAt) {
      throw new AppError(401, 'USER_INACTIVE', 'Authenticated user is inactive or deleted');
    }

    const memberships = await prisma.organizationMember.findMany({
      where: { userId: user.id, status: 'ACTIVE', deletedAt: null },
      include: {
        role: {
          include: {
            rolePermissions: { include: { permission: true } },
          },
        },
        organization: true,
      },
      orderBy: { joinedAt: 'asc' },
    });

    if (memberships.length === 0) {
      throw new AppError(403, 'NO_ACTIVE_MEMBERSHIP', 'User has no active organization membership');
    }

    // Resolve tenant strictly from authenticated memberships — never trust client-supplied orgId blindly
    const targetOrgId = requestedOrgHeader || decoded.orgId || memberships[0].organizationId;
    const activeMembership = memberships.find((m) => m.organizationId === targetOrgId);

    if (!activeMembership) {
      await recordAuditLog({
        organizationId: memberships[0].organizationId,
        actorUserId: user.id,
        action: 'TENANT_ISOLATION_VIOLATION',
        resourceType: 'Organization',
        resourceId: targetOrgId,
        status: 'DENIED',
        correlationId: res.locals.correlationId,
        ipAddress: req.ip,
        metadata: { attemptedOrgId: targetOrgId },
      });
      throw new AppError(403, 'TENANT_ACCESS_DENIED', 'You do not belong to the requested organization');
    }

    if (activeMembership.organization.status !== 'ACTIVE') {
      throw new AppError(403, 'ORGANIZATION_SUSPENDED', 'Organization is not active');
    }

    const permissions = activeMembership.role.rolePermissions.map((rp) => rp.permission.key);

    req.auth = {
      authType: 'jwt',
      userId: user.id,
      email: user.email,
      isPlatformAdmin: user.isPlatformAdmin,
      organizationId: activeMembership.organizationId,
      roleSlug: activeMembership.role.slug,
      permissions,
    };

    next();
  } catch (err) {
    next(err);
  }
}
