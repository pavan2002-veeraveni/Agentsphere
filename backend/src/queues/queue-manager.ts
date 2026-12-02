import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { getPrisma } from '../database/prisma';

export type JobHandler = (payload: Record<string, unknown>) => Promise<unknown>;

class QueueManager {
  private connection: IORedis | null = null;
  private queues = new Map<string, Queue>();
  private workers = new Map<string, Worker>();
  private handlers = new Map<string, JobHandler>();

  registerHandler(queueName: string, handler: JobHandler): void {
    this.handlers.set(queueName, handler);
    if (env.queueMode === 'bullmq' && !this.workers.has(queueName)) {
      const conn = this.getRedisConnection();
      const worker = new Worker(
        queueName,
        async (job) => {
          const fn = this.handlers.get(queueName);
          if (!fn) return null;
          return fn(job.data as Record<string, unknown>);
        },
        { connection: conn }
      );
      worker.on('failed', (job, err) => {
        logger.error({ queueName, jobId: job?.id, err }, 'BullMQ job failed');
      });
      this.workers.set(queueName, worker);
    }
  }

  private getRedisConnection(): IORedis {
    if (!this.connection) {
      this.connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
    }
    return this.connection;
  }

  async enqueue(params: {
    organizationId?: string | null;
    queueName: string;
    jobName: string;
    payload: Record<string, unknown>;
  }): Promise<string> {
    const prisma = getPrisma();
    const bgJob = await prisma.backgroundJob.create({
      data: {
        organizationId: params.organizationId ?? null,
        queueName: params.queueName,
        jobName: params.jobName,
        status: 'QUEUED',
        payload: params.payload as object,
      },
    });

    if (env.queueMode === 'bullmq') {
      let queue = this.queues.get(params.queueName);
      if (!queue) {
        queue = new Queue(params.queueName, { connection: this.getRedisConnection() });
        this.queues.set(params.queueName, queue);
      }
      const bullJob = await queue.add(params.jobName, { ...params.payload, backgroundJobId: bgJob.id });
      await prisma.backgroundJob.update({
        where: { id: bgJob.id },
        data: { externalJobId: bullJob.id },
      });
      return bgJob.id;
    }

    // Memory mode for local runs/tests without Redis
    const handler = this.handlers.get(params.queueName);
    if (handler) {
      setImmediate(async () => {
        try {
          await prisma.backgroundJob.update({
            where: { id: bgJob.id },
            data: { status: 'PROCESSING', startedAt: new Date(), attempts: { increment: 1 } },
          });
          const result = await handler({ ...params.payload, backgroundJobId: bgJob.id });
          await prisma.backgroundJob.update({
            where: { id: bgJob.id },
            data: { status: 'COMPLETED', completedAt: new Date(), result: (result ?? {}) as object },
          });
        } catch (err) {
          await prisma.backgroundJob.update({
            where: { id: bgJob.id },
            data: {
              status: 'FAILED',
              completedAt: new Date(),
              errorMessage: err instanceof Error ? err.message : String(err),
            },
          });
        }
      });
    }

    return bgJob.id;
  }

  async close(): Promise<void> {
    for (const w of this.workers.values()) await w.close();
    for (const q of this.queues.values()) await q.close();
    if (this.connection) await this.connection.quit();
  }
}

export const queueManager = new QueueManager();
