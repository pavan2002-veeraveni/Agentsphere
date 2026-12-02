import { logger } from './config/logger';
import { getPrisma } from './database/prisma';
import { registerBackgroundWorkers } from './jobs/workers';
import { queueManager } from './queues/queue-manager';

async function startWorker() {
  const prisma = getPrisma();
  await prisma.$connect();
  registerBackgroundWorkers();
  logger.info('AgentSphere BullMQ background worker started');

  const shutdown = async () => {
    logger.info('Shutting down AgentSphere worker...');
    await queueManager.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startWorker().catch((err) => {
  logger.error({ err }, 'Worker failed to start');
  process.exit(1);
});
