import fs from 'fs';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';
import { PrismaClient } from '@prisma/client';
import { PrismaPGlite } from 'pglite-prisma-adapter';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { logger } from '../src/config/logger';
import { setPrismaClient } from '../src/database/prisma';
import { registerBackgroundWorkers } from '../src/jobs/workers';
import { queueManager } from '../src/queues/queue-manager';
import { seedDatabase } from '../prisma/seed';

async function bootstrapLocal() {
  const dataDir = path.resolve(__dirname, '../.pglite');
  const isFirstInit = !fs.existsSync(dataDir);
  const pglite = new PGlite(dataDir);

  if (isFirstInit) {
    const initSql = fs
      .readFileSync(path.resolve(__dirname, '../prisma/migrations/0001_init/migration.sql'), 'utf8')
      .replace(/^\uFEFF/, '');
    const rlsSql = fs
      .readFileSync(path.resolve(__dirname, '../prisma/migrations/0002_rls_and_pgvector/migration.sql'), 'utf8')
      .replace(/^\uFEFF/, '');
    const hardSql = fs
      .readFileSync(path.resolve(__dirname, '../prisma/migrations/0003_db_hardening_constraints_and_rls/migration.sql'), 'utf8')
      .replace(/^\uFEFF/, '');
    await pglite.exec(initSql);
    await pglite.exec(rlsSql);
    await pglite.exec(hardSql);
  }

  const baseAdapter = new PrismaPGlite(pglite);
  const adapter = {
    provider: 'postgres' as const,
    adapterName: 'pglite-prisma-adapter',
    async connect() {
      return {
        provider: 'postgres' as const,
        adapterName: 'pglite-prisma-adapter',
        queryRaw: baseAdapter.queryRaw.bind(baseAdapter),
        executeRaw: baseAdapter.executeRaw.bind(baseAdapter),
        executeScript: async (script: string) => {
          await pglite.exec(script);
        },
        getConnectionInfo: () => ({
          ...baseAdapter.getConnectionInfo(),
          supportsRelationJoins: false,
        }),
        dispose: baseAdapter.dispose.bind(baseAdapter),
        async startTransaction() {
          const ctx = await baseAdapter.transactionContext();
          return ctx.startTransaction();
        },
      };
    },
  };

  const prisma = new PrismaClient({ adapter } as unknown as ConstructorParameters<typeof PrismaClient>[0]);
  setPrismaClient(prisma);
  await seedDatabase(prisma);
  registerBackgroundWorkers();

  const app = createApp();
  const server = app.listen(env.port, '0.0.0.0', () => {
    logger.info({ port: env.port, aiServiceUrl: env.aiServiceUrl }, 'AgentSphere local backend running');
  });

  const shutdown = async () => {
    server.close();
    await queueManager.close();
    await prisma.$disconnect();
    await pglite.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrapLocal().catch((err) => {
  logger.error({ err }, 'Failed to start local AgentSphere backend');
  process.exit(1);
});
