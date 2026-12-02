import { NextFunction, Request, Response } from 'express';
import { RoleSlug } from '@prisma/client';
import { recordAuditLog } from '../modules/audit/audit.service';
import { AppError } from '../utils/response';

export function requirePermission(permissionKey: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const auth = req.auth;
    if (!auth) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }

    if (auth.authType === 'api_key') {
      const scopes = auth.apiKeyScopes || [];
      const allowed = scopes.includes('*') || scopes.includes(permissionKey);
      if (!allowed) {
        await recordAuditLog({
          organizationId: auth.organizationId,
          actorUserId: auth.userId,
          action: 'API_KEY_SCOPE_DENIED',
          resourceType: 'Permission',
          resourceId: permissionKey,
          status: 'DENIED',
          correlationId: res.locals.correlationId,
          ipAddress: req.ip,
          metadata: { requiredScope: permissionKey, grantedScopes: scopes },
        });
        return next(new AppError(403, 'INSUFFICIENT_API_KEY_SCOPE', `API key lacks required scope: ${permissionKey}`));
      }
      return next();
    }

    if (auth.roleSlug === 'PLATFORM_ADMIN' && auth.isPlatformAdmin) {
      return next();
    }

    if (!auth.permissions.includes(permissionKey)) {
      await recordAuditLog({
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'RBAC_PERMISSION_DENIED',
        resourceType: 'Permission',
        resourceId: permissionKey,
        status: 'DENIED',
        correlationId: res.locals.correlationId,
        ipAddress: req.ip,
        metadata: { roleSlug: auth.roleSlug, requiredPermission: permissionKey },
      });
      return next(new AppError(403, 'FORBIDDEN', `Missing required permission: ${permissionKey}`));
    }

    next();
  };
}

export function requireRoles(...roles: RoleSlug[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const auth = req.auth;
    if (!auth) {
      return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
    }
    if (roles.includes('PLATFORM_ADMIN') && auth.isPlatformAdmin) {
      return next();
    }
    if (!roles.includes(auth.roleSlug)) {
      await recordAuditLog({
        organizationId: auth.organizationId,
        actorUserId: auth.userId,
        action: 'ROLE_ESCALATION_BLOCKED',
        resourceType: 'Role',
        status: 'DENIED',
        correlationId: res.locals.correlationId,
        ipAddress: req.ip,
        metadata: { roleSlug: auth.roleSlug, allowedRoles: roles },
      });
      return next(new AppError(403, 'FORBIDDEN', 'Role is not authorized for this operation'));
    }
    next();
  };
}

export function requirePlatformAdmin(req: Request, res: Response, next: NextFunction): void {
  const auth = req.auth;
  if (!auth) {
    return next(new AppError(401, 'UNAUTHORIZED', 'Authentication required'));
  }
  if (!auth.isPlatformAdmin && auth.roleSlug !== 'PLATFORM_ADMIN') {
    void recordAuditLog({
      organizationId: auth.organizationId,
      actorUserId: auth.userId,
      action: 'PLATFORM_ADMIN_DENIED',
      resourceType: 'PlatformAdmin',
      status: 'DENIED',
      correlationId: res.locals.correlationId,
      ipAddress: req.ip,
    });
    return next(new AppError(403, 'FORBIDDEN', 'Platform Administrator privileges required'));
  }
  next();
}
