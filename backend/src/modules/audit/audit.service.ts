import { Prisma } from '@prisma/client';
import { getPrisma } from '../../database/prisma';
import { redactSensitiveData } from '../../utils/redaction';

export interface RecordAuditInput {
  organizationId?: string | null;
  actorUserId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  status?: 'SUCCESS' | 'DENIED' | 'FAILED';
  correlationId?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
}

export async function recordAuditLog(input: RecordAuditInput): Promise<void> {
  try {
    const prisma = getPrisma();
    const safeMetadata = (redactSensitiveData(input.metadata || {}) as Prisma.InputJsonValue) ?? {};
    await prisma.auditLog.create({
      data: {
        organizationId: input.organizationId ?? null,
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        resourceType: input.resourceType,
        resourceId: input.resourceId ?? null,
        status: input.status ?? 'SUCCESS',
        correlationId: input.correlationId ?? null,
        ipAddress: input.ipAddress ?? null,
        metadata: safeMetadata,
      },
    });
  } catch {
    // Audit logging must not crash error reporting paths if DB is temporarily unavailable
  }
}
