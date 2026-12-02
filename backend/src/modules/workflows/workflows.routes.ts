import { Router } from 'express';
import { Prisma, WorkflowNodeType } from '@prisma/client';
import { z } from 'zod';
import { getPrisma } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { runExecutionStateMachine } from '../../services/orchestration-engine';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';

const router = Router();
router.use(authenticateRequest);

const nodeSchema = z.object({
  nodeKey: z.string().min(1),
  nodeType: z.enum(['TRIGGER', 'LLM', 'TOOL', 'KNOWLEDGE_RETRIEVAL', 'CONDITIONAL', 'HUMAN_APPROVAL', 'OUTPUT']),
  label: z.string().min(1),
  positionX: z.number().default(0),
  positionY: z.number().default(0),
  config: z.record(z.unknown()).default({}),
});

const edgeSchema = z.object({
  edgeKey: z.string().min(1),
  sourceNodeKey: z.string().min(1),
  targetNodeKey: z.string().min(1),
  condition: z.string().optional(),
  label: z.string().optional(),
});

const createWorkflowSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  nodes: z.array(nodeSchema).default([]),
  edges: z.array(edgeSchema).default([]),
});

function validateWorkflowGraph(nodes: Array<z.infer<typeof nodeSchema>>, edges: Array<z.infer<typeof edgeSchema>>) {
  const keys = new Set(nodes.map((n) => n.nodeKey));
  const hasTrigger = nodes.some((n) => n.nodeType === 'TRIGGER');
  const hasOutput = nodes.some((n) => n.nodeType === 'OUTPUT');
  const errors: string[] = [];

  if (!hasTrigger) errors.push('Workflow must include at least one TRIGGER node.');
  if (!hasOutput) errors.push('Workflow must include at least one OUTPUT node.');

  for (const e of edges) {
    if (!keys.has(e.sourceNodeKey)) errors.push(`Edge ${e.edgeKey} references missing source node ${e.sourceNodeKey}.`);
    if (!keys.has(e.targetNodeKey)) errors.push(`Edge ${e.edgeKey} references missing target node ${e.targetNodeKey}.`);
    if (e.sourceNodeKey === e.targetNodeKey) errors.push(`Self-loop detected on node ${e.sourceNodeKey}.`);
  }

  return { valid: errors.length === 0, errors };
}

router.get('/', requirePermission('workflows:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const workflows = await prisma.workflow.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      include: {
        versions: {
          orderBy: { versionNumber: 'desc' },
          take: 1,
          include: { nodes: true, edges: true },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });
    sendSuccess(res, workflows);
  } catch (err) {
    next(err);
  }
});

router.post('/', requirePermission('workflows:write'), validateBody(createWorkflowSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const slug = `${req.body.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now().toString(36).slice(-4)}`;

    const wf = await prisma.$transaction(async (tx) => {
      const created = await tx.workflow.create({
        data: { organizationId: orgId, name: req.body.name, slug, description: req.body.description, status: 'DRAFT' },
      });
      const ver = await tx.workflowVersion.create({
        data: { workflowId: created.id, versionNumber: 1, status: 'DRAFT', definition: { version: 1 } },
      });
      if (req.body.nodes.length > 0) {
        await tx.workflowNode.createMany({
          data: req.body.nodes.map((n: z.infer<typeof nodeSchema>) => ({
            workflowVersionId: ver.id,
            nodeKey: n.nodeKey,
            nodeType: n.nodeType as WorkflowNodeType,
            label: n.label,
            positionX: n.positionX,
            positionY: n.positionY,
            config: n.config as Prisma.InputJsonValue,
          })),
        });
      }
      if (req.body.edges.length > 0) {
        await tx.workflowEdge.createMany({
          data: req.body.edges.map((e: z.infer<typeof edgeSchema>) => ({
            workflowVersionId: ver.id,
            edgeKey: e.edgeKey,
            sourceNodeKey: e.sourceNodeKey,
            targetNodeKey: e.targetNodeKey,
            condition: e.condition,
            label: e.label,
          })),
        });
      }
      return tx.workflow.findUnique({
        where: { id: created.id },
        include: { versions: { include: { nodes: true, edges: true } } },
      });
    });

    await recordAuditLog({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'WORKFLOW_CREATED',
      resourceType: 'Workflow',
      resourceId: wf?.id,
    });
    sendSuccess(res, wf, 201);
  } catch (err) {
    next(err);
  }
});

router.put('/:id/graph', requirePermission('workflows:write'), validateBody(z.object({ nodes: z.array(nodeSchema), edges: z.array(edgeSchema) })), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const wf = await prisma.workflow.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!wf) throw new AppError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found');

    const validation = validateWorkflowGraph(req.body.nodes, req.body.edges);
    const nextNum = (wf.versions[0]?.versionNumber || 0) + 1;

    const version = await prisma.$transaction(async (tx) => {
      const ver = await tx.workflowVersion.create({
        data: { workflowId: wf.id, versionNumber: nextNum, status: 'DRAFT', definition: { version: nextNum } },
      });
      if (req.body.nodes.length > 0) {
        await tx.workflowNode.createMany({
          data: req.body.nodes.map((n: z.infer<typeof nodeSchema>) => ({
            workflowVersionId: ver.id,
            nodeKey: n.nodeKey,
            nodeType: n.nodeType as WorkflowNodeType,
            label: n.label,
            positionX: n.positionX,
            positionY: n.positionY,
            config: n.config as Prisma.InputJsonValue,
          })),
        });
      }
      if (req.body.edges.length > 0) {
        await tx.workflowEdge.createMany({
          data: req.body.edges.map((e: z.infer<typeof edgeSchema>) => ({
            workflowVersionId: ver.id,
            edgeKey: e.edgeKey,
            sourceNodeKey: e.sourceNodeKey,
            targetNodeKey: e.targetNodeKey,
            condition: e.condition,
            label: e.label,
          })),
        });
      }
      return tx.workflowVersion.findUnique({ where: { id: ver.id }, include: { nodes: true, edges: true } });
    });

    sendSuccess(res, { version, validation });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/publish', requirePermission('workflows:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const wf = await prisma.workflow.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
      include: { versions: { orderBy: { versionNumber: 'desc' }, take: 1, include: { nodes: true, edges: true } } },
    });
    if (!wf || !wf.versions[0]) throw new AppError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found');

    const latest = wf.versions[0];
    const validation = validateWorkflowGraph(
      latest.nodes.map((n) => ({
        nodeKey: n.nodeKey,
        nodeType: n.nodeType,
        label: n.label,
        positionX: n.positionX,
        positionY: n.positionY,
        config: (n.config as Record<string, unknown>) || {},
      })),
      latest.edges.map((e) => ({
        edgeKey: e.edgeKey,
        sourceNodeKey: e.sourceNodeKey,
        targetNodeKey: e.targetNodeKey,
        condition: e.condition || undefined,
        label: e.label || undefined,
      }))
    );

    if (!validation.valid) {
      throw new AppError(400, 'WORKFLOW_VALIDATION_FAILED', 'Workflow graph failed validation', validation.errors);
    }

    await prisma.$transaction([
      prisma.workflowVersion.update({ where: { id: latest.id }, data: { status: 'PUBLISHED', publishedAt: new Date() } }),
      prisma.workflow.update({ where: { id: wf.id }, data: { status: 'PUBLISHED', publishedVersionId: latest.id } }),
    ]);

    sendSuccess(res, { published: true, versionId: latest.id });
  } catch (err) {
    next(err);
  }
});

router.post('/:id/execute', requirePermission('executions:run'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;
    const wf = await prisma.workflow.findFirst({
      where: { id: String(req.params.id), organizationId: orgId, deletedAt: null },
    });
    if (!wf) throw new AppError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found');

    const execution = await prisma.execution.create({
      data: {
        organizationId: orgId,
        workflowId: wf.id,
        triggeredById: req.auth!.userId,
        status: 'CREATED',
        inputPayload: (req.body?.input || {}) as Prisma.InputJsonValue,
      },
    });
    await runExecutionStateMachine(execution.id, orgId);
    const updated = await prisma.execution.findUnique({
      where: { id: execution.id },
      include: { steps: true, approvalRequests: true },
    });
    sendSuccess(res, updated, 201);
  } catch (err) {
    next(err);
  }
});

export default router;
