import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { getPrisma } from './database/prisma';
import { registerBackgroundWorkers } from './jobs/workers';
import { queueManager } from './queues/queue-manager';

async function bootstrap() {
  const prisma = getPrisma();
  await prisma.$connect();
  registerBackgroundWorkers();

  const app = createApp();
  const server = app.listen(env.port, () => {
    logger.info({ port: env.port }, 'AgentSphere Core Backend listening');
  });

  const shutdown = async () => {
    logger.info('Shutting down AgentSphere backend...');
    server.close();
    await queueManager.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

bootstrap().catch((err) => {
  logger.error({ err }, 'Failed to start AgentSphere backend');
  process.exit(1);
});
