import { queueManager } from '../queues/queue-manager';
import { runExecutionStateMachine } from '../services/orchestration-engine';
import { processDocumentIndexing } from '../modules/knowledge/knowledge.service';

export function registerBackgroundWorkers(): void {
  queueManager.registerHandler('executions', async (payload) => {
    const executionId = String(payload.executionId);
    const organizationId = String(payload.organizationId);
    await runExecutionStateMachine(executionId, organizationId);
    return { executionId, status: 'processed' };
  });

  queueManager.registerHandler('knowledge-ingestion', async (payload) => {
    const documentId = String(payload.documentId);
    const organizationId = String(payload.organizationId);
    const contentBase64 = String(payload.contentBase64);
    await processDocumentIndexing({ organizationId, documentId, contentBase64 });
    return { documentId, status: 'indexed' };
  });
}
