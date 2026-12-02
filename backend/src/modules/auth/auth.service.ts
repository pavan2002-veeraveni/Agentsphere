import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';
import { env } from '../../config/env';
import { getPrisma } from '../../database/prisma';
import { generateOpaqueToken, sha256Hex } from '../../utils/crypto';
import { AppError } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

function signAccessToken(userId: string, email: string, orgId: string): string {
  return jwt.sign({ sub: userId, email, orgId, type: 'access' }, env.jwtAccessSecret, {
    expiresIn: env.jwtAccessTtl as jwt.SignOptions['expiresIn'],
  });
}

function signRefreshToken(userId: string, tokenId: string, familyId: string): string {
  return jwt.sign({ sub: userId, jti: tokenId, fam: familyId, type: 'refresh' }, env.jwtRefreshSecret, {
    expiresIn: env.jwtRefreshTtl as jwt.SignOptions['expiresIn'],
  });
}

export async function registerUser(input: {
  email: string;
  password: string;
  fullName: string;
  organizationName: string;
}) {
  const prisma = getPrisma();
  const normalizedEmail = input.email.trim().toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (existing) {
    throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists');
  }

  const passwordHash = await bcrypt.hash(input.password, 10);
  const slugBase = input.organizationName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
  const slug = `${slugBase || 'org'}-${uuidv4().slice(0, 6)}`;

  let ownerRole = await prisma.role.findUnique({ where: { slug: 'ORGANIZATION_OWNER' } });
  if (!ownerRole) {
    ownerRole = await prisma.role.create({
      data: {
        slug: 'ORGANIZATION_OWNER',
        name: 'Organization Owner',
        description: 'Organization owner',
      },
    });
  }

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash,
        fullName: input.fullName.trim(),
      },
    });
    const org = await tx.organization.create({
      data: {
        name: input.organizationName.trim(),
        slug,
        status: 'ACTIVE',
      },
    });
    await tx.organizationMember.create({
      data: {
        organizationId: org.id,
        userId: user.id,
        roleId: ownerRole!.id,
        status: 'ACTIVE',
      },
    });
    await tx.providerConfig.create({
      data: {
        organizationId: org.id,
        name: 'Default Mock Gateway',
        providerType: 'MOCK',
        defaultModel: 'mock-gpt-4o-mini',
        isEnabled: true,
        isDefault: true,
      },
    });
    await tx.usageLimit.create({
      data: {
        organizationId: org.id,
        monthlyTokenLimit: 500000,
        monthlySpendCapUsd: 100,
      },
    });
    return { user, org };
  });

  const tokens = await issueTokenPair(created.user.id, created.user.email, created.org.id);
  await recordAuditLog({
    organizationId: created.org.id,
    actorUserId: created.user.id,
    action: 'USER_REGISTERED',
    resourceType: 'User',
    resourceId: created.user.id,
  });

  return {
    user: { id: created.user.id, email: created.user.email, fullName: created.user.fullName },
    organization: created.org,
    ...tokens,
  };
}

export async function loginUser(input: { email: string; password: string; userAgent?: string; ip?: string }) {
  const prisma = getPrisma();
  const normalizedEmail = input.email.trim().toLowerCase();
  const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
  if (!user || user.deletedAt || !user.isActive) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const valid = await bcrypt.compare(input.password, user.passwordHash);
  if (!valid) {
    await recordAuditLog({
      actorUserId: user.id,
      action: 'LOGIN_FAILED',
      resourceType: 'User',
      resourceId: user.id,
      status: 'DENIED',
      ipAddress: input.ip,
    });
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }

  const memberships = await prisma.organizationMember.findMany({
    where: { userId: user.id, status: 'ACTIVE', deletedAt: null },
    include: { organization: true, role: true },
    orderBy: { joinedAt: 'asc' },
  });
  if (memberships.length === 0) {
    throw new AppError(403, 'NO_ACTIVE_ORGANIZATION', 'No active organization membership found');
  }

  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const defaultOrg = memberships[0].organization;
  const tokens = await issueTokenPair(user.id, user.email, defaultOrg.id, input.userAgent, input.ip);

  await recordAuditLog({
    organizationId: defaultOrg.id,
    actorUserId: user.id,
    action: 'USER_LOGGED_IN',
    resourceType: 'User',
    resourceId: user.id,
    ipAddress: input.ip,
  });

  return {
    user: {
      id: user.id,
      email: user.email,
      fullName: user.fullName,
      isPlatformAdmin: user.isPlatformAdmin,
    },
    activeOrganization: defaultOrg,
    organizations: memberships.map((m) => ({
      id: m.organization.id,
      name: m.organization.name,
      slug: m.organization.slug,
      role: m.role.slug,
    })),
    ...tokens,
  };
}

async function issueTokenPair(
  userId: string,
  email: string,
  orgId: string,
  userAgent?: string,
  ipAddress?: string,
  existingFamilyId?: string
) {
  const prisma = getPrisma();
  const familyId = existingFamilyId || uuidv4();
  const tokenId = uuidv4();
  const refreshToken = signRefreshToken(userId, tokenId, familyId);
  const accessToken = signAccessToken(userId, email, orgId);

  await prisma.refreshToken.create({
    data: {
      id: tokenId,
      userId,
      tokenHash: sha256Hex(refreshToken),
      familyId,
      userAgent: userAgent || null,
      ipAddress: ipAddress || null,
      expiresAt: new Date(Date.now() + 7 * 86400_000),
    },
  });

  return { accessToken, refreshToken };
}

export async function rotateRefreshToken(refreshToken: string, userAgent?: string, ipAddress?: string) {
  const prisma = getPrisma();
  let decoded: { sub: string; jti: string; fam: string; type: string };
  try {
    decoded = jwt.verify(refreshToken, env.jwtRefreshSecret) as typeof decoded;
  } catch {
    throw new AppError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token is invalid or expired');
  }

  const tokenHash = sha256Hex(refreshToken);
  const record = await prisma.refreshToken.findUnique({ where: { tokenHash } });
  if (!record) {
    throw new AppError(401, 'REFRESH_TOKEN_NOT_FOUND', 'Refresh token not recognized');
  }

  // Reuse detection: if already revoked, revoke entire family immediately
  if (record.revokedAt) {
    await prisma.refreshToken.updateMany({
      where: { familyId: record.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await recordAuditLog({
      actorUserId: record.userId,
      action: 'REFRESH_TOKEN_REUSE_DETECTED',
      resourceType: 'RefreshToken',
      resourceId: record.id,
      status: 'DENIED',
      ipAddress,
    });
    throw new AppError(401, 'REFRESH_TOKEN_REVOKED', 'Refresh token reuse detected; session family revoked');
  }

  if (record.expiresAt < new Date()) {
    throw new AppError(401, 'REFRESH_TOKEN_EXPIRED', 'Refresh token has expired');
  }

  const user = await prisma.user.findUnique({ where: { id: record.userId } });
  if (!user || !user.isActive || user.deletedAt) {
    throw new AppError(401, 'USER_INACTIVE', 'User is inactive');
  }

  const membership = await prisma.organizationMember.findFirst({
    where: { userId: user.id, status: 'ACTIVE', deletedAt: null },
    orderBy: { joinedAt: 'asc' },
  });
  if (!membership) {
    throw new AppError(403, 'NO_ACTIVE_MEMBERSHIP', 'No active organization membership');
  }

  const nextTokens = await issueTokenPair(
    user.id,
    user.email,
    membership.organizationId,
    userAgent,
    ipAddress,
    record.familyId
  );

  await prisma.refreshToken.update({
    where: { id: record.id },
    data: { revokedAt: new Date(), replacedBy: sha256Hex(nextTokens.refreshToken) },
  });

  return nextTokens;
}

export async function logoutSession(refreshToken?: string, userId?: string) {
  const prisma = getPrisma();
  if (refreshToken) {
    await prisma.refreshToken.updateMany({
      where: { tokenHash: sha256Hex(refreshToken), revokedAt: null },
      data: { revokedAt: new Date() },
    });
  } else if (userId) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

export async function createPasswordReset(email: string) {
  const prisma = getPrisma();
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) {
    return { sent: true };
  }
  const rawToken = generateOpaqueToken(24);
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256Hex(rawToken),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  });
  await recordAuditLog({
    actorUserId: user.id,
    action: 'PASSWORD_RESET_REQUESTED',
    resourceType: 'User',
    resourceId: user.id,
  });
  // Return token only in non-production environments for automated verification
  return env.nodeEnv === 'production' ? { sent: true } : { sent: true, resetToken: rawToken };
}

export async function resetPasswordWithToken(token: string, newPassword: string) {
  const prisma = getPrisma();
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: sha256Hex(token) },
  });
  if (!record || record.usedAt || record.expiresAt < new Date()) {
    throw new AppError(400, 'INVALID_RESET_TOKEN', 'Password reset token is invalid or expired');
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    prisma.refreshToken.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
  ]);
}
