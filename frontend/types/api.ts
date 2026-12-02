export type RoleSlug =
  | 'ORGANIZATION_OWNER'
  | 'AI_BUILDER'
  | 'WORKFLOW_OPERATOR'
  | 'AUDITOR'
  | 'PLATFORM_ADMIN';

export interface OrganizationSummary {
  id: string;
  name: string;
  slug: string;
  role: RoleSlug;
  isCurrent?: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  isPlatformAdmin?: boolean;
}

export interface ApiEnvelope<T> {
  success: boolean;
  data: T;
  meta?: Record<string, unknown>;
  error?: { code: string; message: string; details?: unknown };
  correlationId?: string;
}
