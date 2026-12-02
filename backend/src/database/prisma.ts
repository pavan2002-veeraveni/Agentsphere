import { PrismaClient } from '@prisma/client';

let prismaInstance: PrismaClient = new PrismaClient();

export function getPrisma(): PrismaClient {
  return prismaInstance;
}

export function setPrismaClient(client: PrismaClient): void {
  prismaInstance = client;
}

/**
 * Execute work inside a database transaction with PostgreSQL RLS session context set
 * to the authenticated organizationId as defense-in-depth.
 */
export async function withTenantContext<T>(
  organizationId: string,
  fn: (tx: PrismaClient) => Promise<T>
): Promise<T> {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(`
      DO $$
      BEGIN
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agentsphere_app')
           AND pg_has_role(current_user, 'agentsphere_app', 'MEMBER') THEN
          SET LOCAL ROLE agentsphere_app;
        END IF;
      EXCEPTION
        WHEN insufficient_privilege THEN
          NULL;
      END $$;
    `);
    await tx.$executeRawUnsafe(
      `SELECT set_config('app.current_organization_id', $1, true)`,
      organizationId
    );
    return fn(tx as unknown as PrismaClient);
  });
}
