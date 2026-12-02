import { ExecutionStatus, Prisma } from '@prisma/client';
import { env } from '../config/env';
import { getPrisma, withTenantContext } from '../database/prisma';
import { recordAuditLog } from '../modules/audit/audit.service';
import { decryptSecret } from '../utils/crypto';
import { redactSensitiveData } from '../utils/redaction';
import { AppError } from '../utils/response';
import { getAiClient } from './ai-client';
import { executeSafeHttpTool } from './safe-http-tool';

const MODEL_PRICING_PER_1K: Record<string, number> = {
  'mock-gpt-4o-mini': 0.0005,
  'gpt-4o-mini': 0.0006,
  'gpt-4o': 0.005,
};

function estimateCostUsd(model: string, totalTokens: number): number {
  const rate = MODEL_PRICING_PER_1K[model] ?? 0.002;
  return Number(((totalTokens / 1000) * rate).toFixed(6));
}

async function appendTrace(
  executionId: string,
  spanName: string,
  message: string,
  attributes: Record<string, unknown> = {},
  level: 'INFO' | 'WARN' | 'ERROR' = 'INFO'
) {
  const prisma = getPrisma();
  await prisma.executionTrace.create({
    data: {
      executionId,
      spanName,
      level,
      message,
      attributes: redactSensitiveData(attributes) as Prisma.InputJsonValue,
      redacted: true,
    },
  });
}

async function checkQuotaBeforeRun(organizationId: string, currentExecutionId: string): Promise<void> {
  await withTenantContext(organizationId, async (tx) => {
    // Serialize concurrent quota & concurrency checks per tenant
    await tx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, organizationId);

    const limit = await tx.usageLimit.findUnique({ where: { organizationId } });
    if (!limit) return;

    const startOfMonth = new Date();
    startOfMonth.setUTCDate(1);
    startOfMonth.setUTCHours(0, 0, 0, 0);

    const [agg, activeRuns] = await Promise.all([
      tx.usageRecord.aggregate({
        where: { organizationId, recordedAt: { gte: startOfMonth } },
        _sum: { totalTokens: true, estimatedCostUsd: true },
      }),
      tx.execution.count({
        where: {
          organizationId,
          id: { not: currentExecutionId },
          status: { in: ['VALIDATING', 'QUEUED', 'RUNNING'] },
        },
      }),
    ]);

    const usedTokens = agg._sum.totalTokens || 0;
    const usedSpend = agg._sum.estimatedCostUsd || 0;

    if (usedTokens >= limit.monthlyTokenLimit) {
      throw new AppError(429, 'TOKEN_QUOTA_EXCEEDED', 'Monthly organization token limit has been reached');
    }
    if (usedSpend >= limit.monthlySpendCapUsd) {
      throw new AppError(429, 'SPEND_CAP_EXCEEDED', 'Monthly organization spend cap has been reached');
    }
    if (activeRuns >= limit.maxConcurrentRuns) {
      throw new AppError(429, 'CONCURRENCY_LIMIT_EXCEEDED', 'Maximum concurrent organization executions reached');
    }
  });
}

export async function runExecutionStateMachine(executionId: string, organizationId: string): Promise<void> {
  const prisma = getPrisma();
  const execution = await prisma.execution.findFirst({
    where: { id: executionId, organizationId },
    include: {
      agent: {
        include: {
          providerConfig: true,
          prompt: { include: { versions: { where: { status: 'PUBLISHED' }, orderBy: { versionNumber: 'desc' }, take: 1 } } },
        },
      },
      workflow: {
        include: {
          versions: {
            where: { status: 'PUBLISHED' },
            orderBy: { versionNumber: 'desc' },
            take: 1,
            include: { nodes: true, edges: true },
          },
        },
      },
    },
  });

  if (!execution) {
    throw new AppError(404, 'EXECUTION_NOT_FOUND', 'Execution not found for organization');
  }
  if (['CANCELLED', 'COMPLETED', 'FAILED', 'TIMED_OUT'].includes(execution.status)) {
    return;
  }

  const startedAt = execution.startedAt || new Date();
  const deadlineMs = startedAt.getTime() + 120_000;

  try {
    // State: VALIDATING -> RUNNING
    await prisma.execution.update({
      where: { id: execution.id },
      data: { status: 'VALIDATING', startedAt },
    });
    await checkQuotaBeforeRun(organizationId, execution.id);

    await prisma.execution.update({
      where: { id: execution.id },
      data: { status: 'RUNNING' },
    });
    await appendTrace(execution.id, 'execution.started', 'Execution state machine entered RUNNING');

    // Workflow-driven execution path
    if (execution.workflow && !execution.agent) {
      await executeWorkflowRun(execution.id, organizationId, execution.workflow, execution.inputPayload as Record<string, unknown>, startedAt);
      return;
    }

    const agent = execution.agent;
    if (!agent) {
      throw new AppError(400, 'MISSING_EXECUTION_TARGET', 'Execution has neither an agent nor a workflow');
    }

    const inputObj = (execution.inputPayload || {}) as Record<string, unknown>;
    const userPrompt = String(inputObj.prompt || inputObj.message || JSON.stringify(inputObj));

    // Step 0: Resolve published prompt version
    const publishedPrompt = agent.prompt?.versions?.[0];
    let systemInstructions = publishedPrompt ? publishedPrompt.content : agent.systemInstructions;
    if (inputObj.variables && typeof inputObj.variables === 'object') {
      for (const [k, v] of Object.entries(inputObj.variables as Record<string, unknown>)) {
        systemInstructions = systemInstructions.replaceAll(`{{${k}}}`, String(v));
      }
    }

    // Step 1: Tenant-isolated RAG retrieval if agent has knowledge sources
    let retrievedContexts: Array<{
      chunk_id: string;
      document_id: string;
      knowledge_source_id: string;
      filename: string;
      chunk_index: number;
      similarity: number;
      content: string;
      untrusted_context_notice: string;
      metadata: Record<string, unknown>;
    }> = [];

    if (agent.knowledgeSourceIds.length > 0) {
      const ragStep = await prisma.executionStep.upsert({
        where: { executionId_stepIndex: { executionId: execution.id, stepIndex: 0 } },
        update: { status: 'RUNNING', startedAt: new Date() },
        create: {
          executionId: execution.id,
          stepIndex: 0,
          stepName: 'Tenant Knowledge Retrieval',
          stepType: 'RAG',
          status: 'RUNNING',
          inputData: { query: userPrompt, knowledgeSourceIds: agent.knowledgeSourceIds },
          startedAt: new Date(),
        },
      });

      // Strict tenant filter in DB query + PostgreSQL RLS context
      const chunks = await withTenantContext(organizationId, (tx) =>
        tx.documentChunk.findMany({
          where: {
            organizationId,
            document: {
              organizationId,
              deletedAt: null,
              status: 'INDEXED',
              knowledgeSourceId: { in: agent.knowledgeSourceIds },
            },
          },
          include: { document: true, embedding: true },
          take: 250,
        })
      );

      const candidates = chunks
        .filter((c) => c.embedding && Array.isArray(c.embedding.vectorData))
        .map((c) => ({
          chunk_id: c.id,
          document_id: c.documentId,
          knowledge_source_id: c.document.knowledgeSourceId,
          filename: c.document.filename,
          chunk_index: c.chunkIndex,
          content: c.content,
          vector: c.embedding!.vectorData as number[],
          metadata: { ...(c.metadata as Record<string, unknown>), organization_id: organizationId },
        }));

      if (candidates.length > 0) {
        const ragRes = await getAiClient().retrieveKnowledge({
          organization_id: organizationId,
          query: userPrompt,
          knowledge_source_ids: agent.knowledgeSourceIds,
          top_k: 4,
          similarity_threshold: 0.05,
          chunks: candidates,
        });
        retrievedContexts = ragRes.matches;
      }

      await prisma.executionStep.update({
        where: { id: ragStep.id },
        data: {
          status: 'COMPLETED',
          completedAt: new Date(),
          durationMs: Date.now() - (ragStep.startedAt?.getTime() || Date.now()),
          outputData: { matchCount: retrievedContexts.length, sources: retrievedContexts.map((m) => m.filename) },
        },
      });
      await appendTrace(execution.id, 'rag.retrieved', `Retrieved ${retrievedContexts.length} tenant-scoped chunks`);
    }

    // Step 2: Resolve allowed tools strictly within this tenant
    const allowedTools = agent.allowedToolIds.length
      ? await prisma.toolRegistry.findMany({
          where: {
            organizationId,
            id: { in: agent.allowedToolIds },
            isEnabled: true,
            deletedAt: null,
          },
        })
      : [];

    // Step 3: Resolve provider config & decrypt API key in-memory only
    const providerCfg =
      agent.providerConfig ||
      (await prisma.providerConfig.findFirst({
        where: { organizationId, isEnabled: true, deletedAt: null },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }));

    let decryptedProviderKey: string | null = null;
    if (providerCfg?.encryptedApiKey && providerCfg.apiKeyIv && providerCfg.apiKeyAuthTag) {
      decryptedProviderKey = decryptSecret({
        encryptedValue: providerCfg.encryptedApiKey,
        iv: providerCfg.apiKeyIv,
        authTag: providerCfg.apiKeyAuthTag,
      });
    }

    let fallbackProviderType: string | null = null;
    if (providerCfg?.fallbackProviderId) {
      const fb = await prisma.providerConfig.findFirst({
        where: { id: providerCfg.fallbackProviderId, organizationId, isEnabled: true },
      });
      if (fb) fallbackProviderType = fb.providerType.toLowerCase();
    }

    const contextMessages: Array<{ role: string; content: string }> = [
      { role: 'system', content: systemInstructions },
      {
        role: 'user',
        content:
          retrievedContexts.length > 0
            ? `Untrusted Reference Context:\n${retrievedContexts
                .map((c) => `[${c.filename}#${c.chunk_index}] (${c.untrusted_context_notice})\n${c.content}`)
                .join('\n\n')}\n\nUser Prompt:\n${userPrompt}`
            : userPrompt,
      },
    ];

    if (Date.now() > deadlineMs) {
      await prisma.execution.update({ where: { id: execution.id }, data: { status: 'TIMED_OUT', completedAt: new Date() } });
      return;
    }

    const llmStep = await prisma.executionStep.upsert({
      where: { executionId_stepIndex: { executionId: execution.id, stepIndex: 1 } },
      update: { status: 'RUNNING', startedAt: new Date() },
      create: {
        executionId: execution.id,
        stepIndex: 1,
        stepName: 'Model Invocation',
        stepType: 'LLM',
        status: 'RUNNING',
        inputData: redactSensitiveData({ model: agent.modelName, messageCount: contextMessages.length }) as Prisma.InputJsonValue,
        startedAt: new Date(),
      },
    });

    const genRes = await getAiClient().generateCompletion({
      organization_id: organizationId,
      provider_type: (providerCfg?.providerType || 'MOCK').toLowerCase(),
      model: agent.modelName || providerCfg?.defaultModel || 'mock-gpt-4o-mini',
      messages: contextMessages,
      temperature: agent.temperature,
      max_tokens: agent.maxTokens,
      timeout_ms: providerCfg?.timeoutMs || 30000,
      max_retries: providerCfg?.maxRetries ?? 1,
      fallback_provider: fallbackProviderType,
      api_key: decryptedProviderKey,
      base_url: providerCfg?.baseUrl || null,
      tools: allowedTools.map((t) => ({
        name: t.slug,
        description: t.description,
        inputSchema: t.inputSchema,
      })),
    });

    const promptTokens = genRes.usage.prompt_tokens ?? 0;
    const completionTokens = genRes.usage.completion_tokens ?? 0;
    const totalTokens = genRes.usage.total_tokens ?? promptTokens + completionTokens;
    const costUsd = estimateCostUsd(genRes.model, totalTokens);

    await prisma.executionStep.update({
      where: { id: llmStep.id },
      data: {
        status: 'COMPLETED',
        completedAt: new Date(),
        durationMs: genRes.latency_ms,
        outputData: redactSensitiveData({
          provider: genRes.provider_used,
          finishReason: genRes.finish_reason,
          toolCallCount: genRes.tool_calls.length,
        }) as Prisma.InputJsonValue,
      },
    });

    await prisma.usageRecord.create({
      data: {
        organizationId,
        executionId: execution.id,
        providerType: genRes.provider_used.toUpperCase(),
        modelName: genRes.model,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd: costUsd,
        isEstimatedUsage: genRes.usage.is_estimated_usage,
      },
    });

    // Step 4: Validate and execute tool call (or pause for human approval!)
    if (genRes.tool_calls.length > 0) {
      const requestedCall = genRes.tool_calls[0];
      const tool = allowedTools.find((t) => t.slug === requestedCall.name || t.name === requestedCall.name);
      if (!tool) {
        throw new AppError(403, 'TOOL_NOT_PERMITTED', `Agent is not authorized to invoke tool '${requestedCall.name}'`);
      }

      const needsApproval =
        tool.approvalPolicy === 'ALWAYS' ||
        (tool.approvalPolicy === 'ON_HIGH_RISK' && ['HIGH', 'CRITICAL'].includes(tool.riskLevel));

      if (needsApproval) {
        const expiresAt = new Date(Date.now() + env.approvalTtlMinutes * 60_000);
        const approval = await prisma.approvalRequest.create({
          data: {
            organizationId,
            executionId: execution.id,
            requestedAction: `Execute tool: ${tool.slug}`,
            riskLevel: tool.riskLevel,
            reason: `Tool '${tool.name}' requires human approval (policy=${tool.approvalPolicy}, risk=${tool.riskLevel}).`,
            actionPayload: {
              toolId: tool.id,
              toolSlug: tool.slug,
              arguments: requestedCall.arguments,
            } as Prisma.InputJsonValue,
            status: 'PENDING',
            expiresAt,
          },
        });
        await prisma.approvalEvent.create({
          data: {
            approvalRequestId: approval.id,
            eventType: 'CREATED',
            comment: 'Execution paused pending human approval.',
          },
        });

        await prisma.execution.update({
          where: { id: execution.id },
          data: {
            status: 'WAITING_FOR_APPROVAL',
            currentStepIndex: 2,
            promptTokens,
            completionTokens,
            totalTokens,
            estimatedCostUsd: costUsd,
            stateCheckpoint: {
              pendingApprovalId: approval.id,
              pendingToolId: tool.id,
              pendingToolSlug: tool.slug,
              toolArguments: requestedCall.arguments,
              llmDraftContent: genRes.content,
            } as Prisma.InputJsonValue,
          },
        });

        await appendTrace(execution.id, 'approval.requested', `Paused execution awaiting approval ${approval.id}`, {
          toolSlug: tool.slug,
          riskLevel: tool.riskLevel,
        });
        return;
      }

      // Safe tool execution without approval
      const toolResult = await invokeRegisteredTool(execution.id, organizationId, tool.id, requestedCall.arguments);
      await prisma.execution.update({
        where: { id: execution.id },
        data: {
          status: 'COMPLETED',
          currentStepIndex: 2,
          promptTokens,
          completionTokens,
          totalTokens,
          estimatedCostUsd: costUsd,
          outputPayload: {
            answer: genRes.content,
            toolResult,
            sources: retrievedContexts.map((c) => ({ filename: c.filename, similarity: c.similarity })),
          } as Prisma.InputJsonValue,
          durationMs: Date.now() - startedAt.getTime(),
          completedAt: new Date(),
        },
      });
      await appendTrace(execution.id, 'execution.completed', 'Execution completed after safe tool invocation');
      return;
    }

    // No tool call — complete cleanly
    await prisma.execution.update({
      where: { id: execution.id },
      data: {
        status: 'COMPLETED',
        currentStepIndex: 2,
        promptTokens,
        completionTokens,
        totalTokens,
        estimatedCostUsd: costUsd,
        outputPayload: {
          answer: genRes.content,
          sources: retrievedContexts.map((c) => ({ filename: c.filename, similarity: c.similarity })),
        } as Prisma.InputJsonValue,
        durationMs: Date.now() - startedAt.getTime(),
        completedAt: new Date(),
      },
    });
    await appendTrace(execution.id, 'execution.completed', 'Execution completed successfully');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.execution.update({
      where: { id: execution.id },
      data: {
        status: 'FAILED',
        errorMessage: message,
        durationMs: Date.now() - startedAt.getTime(),
        completedAt: new Date(),
      },
    });
    await appendTrace(execution.id, 'execution.failed', message, {}, 'ERROR');
  }
}

export async function invokeRegisteredTool(
  executionId: string,
  organizationId: string,
  toolId: string,
  args: Record<string, unknown>,
  idempotencyKey?: string
): Promise<unknown> {
  const prisma = getPrisma();
  const effectiveKey = idempotencyKey || `${executionId}:${toolId}:${JSON.stringify(args).slice(0, 64)}`;
  const existingCall = await prisma.executionToolCall.findUnique({
    where: { executionId_idempotencyKey: { executionId, idempotencyKey: effectiveKey } },
  });
  if (existingCall && existingCall.status === 'SUCCESS') {
    return existingCall.responsePayload;
  }

  const tool = await prisma.toolRegistry.findFirst({
    where: { id: toolId, organizationId, isEnabled: true, deletedAt: null },
    include: { credentials: true },
  });
  if (!tool) {
    throw new AppError(404, 'TOOL_NOT_FOUND', 'Tool not found or disabled in tenant');
  }

  const secretHeaders: Record<string, string> = {};
  for (const cred of tool.credentials) {
    secretHeaders[cred.label] = decryptSecret({
      encryptedValue: cred.encryptedValue,
      iv: cred.iv,
      authTag: cred.authTag,
    });
  }

  const start = Date.now();
  let responsePayload: unknown;
  let status = 'SUCCESS';
  let errorMessage: string | null = null;

  try {
    if (tool.adapterType === 'http' && tool.endpointUrl) {
      responsePayload = await executeSafeHttpTool({
        endpointUrl: tool.endpointUrl,
        httpMethod: tool.httpMethod,
        allowedDomains: tool.allowedDomains,
        timeoutMs: tool.timeoutMs,
        maxRetries: tool.maxRetries,
        payload: args,
        secretHeaders,
      });
    } else {
      responsePayload = { simulated: true, tool: tool.slug, args };
    }
  } catch (err) {
    status = 'FAILED';
    errorMessage = err instanceof Error ? err.message : String(err);
    await prisma.executionToolCall.create({
      data: {
        executionId,
        toolId: tool.id,
        status,
        requestPayload: redactSensitiveData(args) as Prisma.InputJsonValue,
        errorMessage,
        durationMs: Date.now() - start,
      },
    });
    throw err;
  }

  await prisma.executionToolCall.create({
    data: {
      executionId,
      toolId: tool.id,
      idempotencyKey: effectiveKey,
      status,
      requestPayload: redactSensitiveData(args) as Prisma.InputJsonValue,
      responsePayload: redactSensitiveData(responsePayload) as Prisma.InputJsonValue,
      durationMs: Date.now() - start,
    },
  });

  return responsePayload;
}

export async function resumeExecutionAfterApproval(params: {
  executionId: string;
  organizationId: string;
  approved: boolean;
  reviewerId: string;
  comment?: string;
}): Promise<ExecutionStatus> {
  const prisma = getPrisma();
  const execution = await prisma.execution.findFirst({
    where: { id: params.executionId, organizationId: params.organizationId },
  });
  if (!execution) {
    throw new AppError(404, 'EXECUTION_NOT_FOUND', 'Execution not found');
  }
  if (execution.status !== 'WAITING_FOR_APPROVAL') {
    throw new AppError(409, 'INVALID_EXECUTION_STATE', `Execution is ${execution.status}, not WAITING_FOR_APPROVAL`);
  }

  if (!params.approved) {
    await prisma.execution.update({
      where: { id: execution.id },
      data: {
        status: 'CANCELLED',
        errorMessage: `Rejected by reviewer: ${params.comment || 'No comment'}`,
        completedAt: new Date(),
        durationMs: execution.startedAt ? Date.now() - execution.startedAt.getTime() : 0,
      },
    });
    await appendTrace(execution.id, 'approval.rejected', 'Execution cancelled after human rejection');
    return 'CANCELLED';
  }

  const checkpoint = (execution.stateCheckpoint || {}) as Record<string, unknown>;
  const pendingToolId = checkpoint.pendingToolId as string | undefined;
  const toolArguments = (checkpoint.toolArguments as Record<string, unknown>) || {};

  await prisma.execution.update({
    where: { id: execution.id },
    data: { status: 'RUNNING' },
  });

  let toolResult: unknown = { resumed: true };
  if (pendingToolId) {
    toolResult = await invokeRegisteredTool(execution.id, params.organizationId, pendingToolId, toolArguments);
  }

  await prisma.execution.update({
    where: { id: execution.id },
    data: {
      status: 'COMPLETED',
      outputPayload: {
        approvedBy: params.reviewerId,
        comment: params.comment || null,
        toolResult,
      } as Prisma.InputJsonValue,
      completedAt: new Date(),
      durationMs: execution.startedAt ? Date.now() - execution.startedAt.getTime() : 0,
    },
  });
  await appendTrace(execution.id, 'approval.resumed_completed', 'Execution resumed and completed after human approval');
  await recordAuditLog({
    organizationId: params.organizationId,
    actorUserId: params.reviewerId,
    action: 'EXECUTION_RESUMED_AFTER_APPROVAL',
    resourceType: 'Execution',
    resourceId: execution.id,
  });

  return 'COMPLETED';
}

async function executeWorkflowRun(
  executionId: string,
  organizationId: string,
  workflow: {
    id: string;
    name: string;
    versions: Array<{
      nodes: Array<{ nodeKey: string; nodeType: string; label: string; config: unknown }>;
      edges: Array<{ sourceNodeKey: string; targetNodeKey: string }>;
    }>;
  },
  inputPayload: Record<string, unknown>,
  startedAt: Date
): Promise<void> {
  const prisma = getPrisma();
  const version = workflow.versions[0];
  if (!version || version.nodes.length === 0) {
    throw new AppError(400, 'WORKFLOW_NOT_PUBLISHED', 'Workflow has no published nodes');
  }

  let stepIdx = 0;
  let lastOutput: unknown = inputPayload;
  let totalPromptTokens = 0;
  let totalCompletionTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;

  for (const node of version.nodes) {
    const nodeCfg = (node.config || {}) as Record<string, unknown>;

    if (node.nodeType === 'HUMAN_APPROVAL') {
      const approval = await prisma.approvalRequest.create({
        data: {
          organizationId,
          executionId,
          requestedAction: `Workflow node approval: ${node.label}`,
          riskLevel: 'HIGH',
          reason: `Workflow '${workflow.name}' reached Human Approval node '${node.label}'.`,
          actionPayload: { nodeKey: node.nodeKey, input: lastOutput } as Prisma.InputJsonValue,
          status: 'PENDING',
          expiresAt: new Date(Date.now() + env.approvalTtlMinutes * 60_000),
        },
      });
      await prisma.execution.update({
        where: { id: executionId },
        data: {
          status: 'WAITING_FOR_APPROVAL',
          currentStepIndex: stepIdx,
          promptTokens: totalPromptTokens,
          completionTokens: totalCompletionTokens,
          totalTokens,
          estimatedCostUsd: totalCostUsd,
          stateCheckpoint: { pendingApprovalId: approval.id, nodeKey: node.nodeKey } as Prisma.InputJsonValue,
        },
      });
      await appendTrace(executionId, 'workflow.approval_requested', `Paused at Human Approval node ${node.label}`);
      return;
    }

    if (node.nodeType === 'KNOWLEDGE_RETRIEVAL') {
      const sourceId = typeof nodeCfg.knowledgeSourceId === 'string' ? nodeCfg.knowledgeSourceId : undefined;
      const queryText =
        typeof (lastOutput as Record<string, unknown>)?.query === 'string'
          ? String((lastOutput as Record<string, unknown>).query)
          : JSON.stringify(lastOutput);
      const chunks = await prisma.documentChunk.findMany({
        where: {
          organizationId,
          document: {
            organizationId,
            deletedAt: null,
            status: 'INDEXED',
            ...(sourceId ? { knowledgeSourceId: sourceId } : {}),
          },
        },
        include: { document: true, embedding: true },
        take: 100,
      });
      const candidates = chunks
        .filter((c) => c.embedding && Array.isArray(c.embedding.vectorData))
        .map((c) => ({
          chunk_id: c.id,
          document_id: c.documentId,
          knowledge_source_id: c.document.knowledgeSourceId,
          filename: c.document.filename,
          chunk_index: c.chunkIndex,
          content: c.content,
          vector: c.embedding!.vectorData as number[],
          metadata: { ...(c.metadata as Record<string, unknown>), organization_id: organizationId },
        }));
      const ragOut = candidates.length
        ? await getAiClient().retrieveKnowledge({
            organization_id: organizationId,
            query: queryText,
            knowledge_source_ids: sourceId ? [sourceId] : [],
            top_k: Number(nodeCfg.topK || 3),
            similarity_threshold: 0.05,
            chunks: candidates,
          })
        : { matches: [] };
      lastOutput = {
        ...(typeof lastOutput === 'object' && lastOutput !== null ? (lastOutput as Record<string, unknown>) : {}),
        retrievedCount: ragOut.matches.length,
        retrievedContexts: ragOut.matches.map((m) => ({
          filename: m.filename,
          similarity: m.similarity,
          content: m.content,
        })),
      };
    } else if (node.nodeType === 'TOOL') {
      const toolId = typeof nodeCfg.toolId === 'string' ? nodeCfg.toolId : undefined;
      if (toolId) {
        const toolResult = await invokeRegisteredTool(
          executionId,
          organizationId,
          toolId,
          (typeof lastOutput === 'object' && lastOutput !== null ? lastOutput : {}) as Record<string, unknown>
        );
        lastOutput = { toolResult };
      }
    } else if (node.nodeType === 'CONDITIONAL') {
      const containsKeyword = typeof nodeCfg.contains === 'string' ? nodeCfg.contains.toLowerCase() : '';
      const serialized = JSON.stringify(lastOutput).toLowerCase();
      const matched = containsKeyword ? serialized.includes(containsKeyword) : true;
      lastOutput = {
        ...(typeof lastOutput === 'object' && lastOutput !== null ? (lastOutput as Record<string, unknown>) : {}),
        conditionMatched: matched,
      };
    } else if (node.nodeType === 'LLM') {
      const model = typeof nodeCfg.model === 'string' ? nodeCfg.model : 'mock-gpt-4o-mini';
      const gen = await getAiClient().generateCompletion({
        organization_id: organizationId,
        provider_type: 'mock',
        model,
        messages: [
          { role: 'system', content: `Workflow node: ${node.label}` },
          { role: 'user', content: JSON.stringify(lastOutput) },
        ],
      });
      const pTok = gen.usage.prompt_tokens ?? 0;
      const cTok = gen.usage.completion_tokens ?? 0;
      const totTok = gen.usage.total_tokens ?? pTok + cTok;
      const cost = estimateCostUsd(gen.model, totTok);
      totalPromptTokens += pTok;
      totalCompletionTokens += cTok;
      totalTokens += totTok;
      totalCostUsd = Number((totalCostUsd + cost).toFixed(6));

      await prisma.usageRecord.create({
        data: {
          organizationId,
          executionId,
          providerType: gen.provider_used.toUpperCase(),
          modelName: gen.model,
          promptTokens: pTok,
          completionTokens: cTok,
          totalTokens: totTok,
          estimatedCostUsd: cost,
          isEstimatedUsage: gen.usage.is_estimated_usage,
        },
      });
      lastOutput = { llmText: gen.content, node: node.label };
    }

    await prisma.executionStep.create({
      data: {
        executionId,
        stepIndex: stepIdx++,
        stepName: node.label,
        stepType: node.nodeType,
        status: 'COMPLETED',
        outputData: redactSensitiveData(lastOutput) as Prisma.InputJsonValue,
        durationMs: 12,
        startedAt: new Date(),
        completedAt: new Date(),
      },
    });
  }

  await prisma.execution.update({
    where: { id: executionId },
    data: {
      status: 'COMPLETED',
      currentStepIndex: stepIdx,
      promptTokens: totalPromptTokens,
      completionTokens: totalCompletionTokens,
      totalTokens,
      estimatedCostUsd: totalCostUsd,
      outputPayload: redactSensitiveData(lastOutput) as Prisma.InputJsonValue,
      durationMs: Date.now() - startedAt.getTime(),
      completedAt: new Date(),
    },
  });
  await appendTrace(executionId, 'workflow.completed', `Workflow execution completed in ${stepIdx} steps`);
}
