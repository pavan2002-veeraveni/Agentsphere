import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getPrisma, withTenantContext } from '../../database/prisma';
import { authenticateRequest } from '../../middleware/auth';
import { requirePermission } from '../../middleware/rbac';
import { validateBody } from '../../middleware/validate';
import { getAiClient } from '../../services/ai-client';
import { sha256Hex } from '../../utils/crypto';
import { AppError, sendSuccess } from '../../utils/response';
import { recordAuditLog } from '../audit/audit.service';
import { processDocumentIndexing } from './knowledge.service';

const router = Router();
router.use(authenticateRequest);

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const createSourceSchema = z.object({
  name: z.string().min(2).max(120),
  description: z.string().max(500).optional(),
  chunkSize: z.number().int().min(100).max(4000).default(500),
  chunkOverlap: z.number().int().min(0).max(1000).default(80),
  embeddingModel: z.string().default('hash-384'),
});

router.get('/sources', requirePermission('knowledge:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const sources = await prisma.knowledgeSource.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      include: { _count: { select: { documents: true } } },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, sources);
  } catch (err) {
    next(err);
  }
});

router.post('/sources', requirePermission('knowledge:write'), validateBody(createSourceSchema), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const ks = await prisma.knowledgeSource.create({
      data: { ...req.body, organizationId: req.auth!.organizationId },
    });
    sendSuccess(res, ks, 201);
  } catch (err) {
    next(err);
  }
});

router.get('/documents', requirePermission('knowledge:read'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const docs = await prisma.document.findMany({
      where: { organizationId: req.auth!.organizationId, deletedAt: null },
      include: { knowledgeSource: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'desc' },
    });
    sendSuccess(res, docs);
  } catch (err) {
    next(err);
  }
});

router.post('/documents', requirePermission('knowledge:write'), upload.single('file'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const orgId = req.auth!.organizationId;

    let knowledgeSourceId = req.body.knowledgeSourceId as string | undefined;
    if (!knowledgeSourceId) {
      const firstSource = await prisma.knowledgeSource.findFirst({
        where: { organizationId: orgId, deletedAt: null },
      });
      if (firstSource) {
        knowledgeSourceId = firstSource.id;
      } else {
        const createdKs = await prisma.knowledgeSource.create({
          data: { organizationId: orgId, name: 'Default Knowledge Base' },
        });
        knowledgeSourceId = createdKs.id;
      }
    } else {
      const ownedSource = await prisma.knowledgeSource.findFirst({
        where: { id: knowledgeSourceId, organizationId: orgId, deletedAt: null },
      });
      if (!ownedSource) {
        throw new AppError(403, 'TENANT_RESOURCE_MISMATCH', 'Knowledge source does not belong to your organization');
      }
    }

    let filename: string;
    let mimeType: string;
    let rawBuffer: Buffer;

    if (req.file) {
      filename = req.file.originalname;
      mimeType = req.file.mimetype;
      rawBuffer = req.file.buffer;
    } else if (req.body.filename && req.body.contentBase64) {
      filename = String(req.body.filename);
      mimeType = String(req.body.mimeType || 'text/plain');
      rawBuffer = Buffer.from(String(req.body.contentBase64), 'base64');
    } else {
      throw new AppError(400, 'MISSING_FILE', 'Provide a multipart file or filename + contentBase64');
    }

    const hash = sha256Hex(rawBuffer.toString('binary'));
    const duplicate = await prisma.document.findUnique({
      where: { organizationId_sha256Hash: { organizationId: orgId, sha256Hash: hash } },
    });
    if (duplicate && !duplicate.deletedAt) {
      throw new AppError(409, 'DUPLICATE_DOCUMENT', 'This document content has already been uploaded in your organization');
    }

    const doc = await prisma.document.create({
      data: {
        organizationId: orgId,
        knowledgeSourceId,
        filename,
        mimeType,
        fileSizeBytes: rawBuffer.byteLength,
        sha256Hash: hash,
        status: 'PENDING',
        rawContent: rawBuffer.toString('utf8'),
      },
    });

    await processDocumentIndexing({
      organizationId: orgId,
      documentId: doc.id,
      contentBase64: rawBuffer.toString('base64'),
    });

    const refreshed = await prisma.document.findUnique({ where: { id: doc.id } });
    await recordAuditLog({
      organizationId: orgId,
      actorUserId: req.auth!.userId,
      action: 'DOCUMENT_INGESTED',
      resourceType: 'Document',
      resourceId: doc.id,
      metadata: { filename, chunkCount: refreshed?.chunkCount },
    });

    sendSuccess(res, refreshed, 201);
  } catch (err) {
    next(err);
  }
});

router.post('/documents/:id/reindex', requirePermission('knowledge:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const doc = await prisma.document.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!doc || !doc.rawContent) {
      throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document or raw content not found');
    }
    await processDocumentIndexing({
      organizationId: req.auth!.organizationId,
      documentId: doc.id,
      contentBase64: Buffer.from(doc.rawContent, 'utf8').toString('base64'),
    });
    const updated = await prisma.document.findUnique({ where: { id: doc.id } });
    sendSuccess(res, updated);
  } catch (err) {
    next(err);
  }
});

router.post(
  '/search',
  requirePermission('knowledge:read'),
  validateBody(
    z.object({
      query: z.string().min(1),
      knowledgeSourceIds: z.array(z.string().uuid()).default([]),
      topK: z.number().int().min(1).max(20).default(5),
      similarityThreshold: z.number().min(0).max(1).default(0.05),
    })
  ),
  async (req, res, next) => {
    try {
      const prisma = getPrisma();
      const orgId = req.auth!.organizationId;

      // Enforce strict tenant isolation in DB query + RLS context before sending candidates to AI retrieval
      const chunks = await withTenantContext(orgId, (tx) =>
        tx.documentChunk.findMany({
          where: {
            organizationId: orgId,
            document: {
              organizationId: orgId,
              deletedAt: null,
              status: 'INDEXED',
              ...(req.body.knowledgeSourceIds.length > 0
                ? { knowledgeSourceId: { in: req.body.knowledgeSourceIds } }
                : {}),
            },
          },
          include: { document: true, embedding: true },
          take: 300,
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
          metadata: { ...(c.metadata as Record<string, unknown>), organization_id: orgId },
        }));

      const result = await getAiClient().retrieveKnowledge({
        organization_id: orgId,
        query: req.body.query,
        knowledge_source_ids: req.body.knowledgeSourceIds,
        top_k: req.body.topK,
        similarity_threshold: req.body.similarityThreshold,
        chunks: candidates,
      });
      sendSuccess(res, result);
    } catch (err) {
      next(err);
    }
  }
);

router.delete('/documents/:id', requirePermission('knowledge:write'), async (req, res, next) => {
  try {
    const prisma = getPrisma();
    const doc = await prisma.document.findFirst({
      where: { id: String(req.params.id), organizationId: req.auth!.organizationId, deletedAt: null },
    });
    if (!doc) throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');

    await prisma.$transaction([
      prisma.documentChunk.deleteMany({ where: { documentId: doc.id, organizationId: req.auth!.organizationId } }),
      prisma.document.update({ where: { id: doc.id }, data: { deletedAt: new Date(), status: 'ARCHIVED', chunkCount: 0 } }),
    ]);

    try {
      await getAiClient().deleteDocumentVectors(req.auth!.organizationId, doc.id);
    } catch {
      // AI service store might be stateless/ephemeral in DB-backed mode
    }

    await recordAuditLog({
      organizationId: req.auth!.organizationId,
      actorUserId: req.auth!.userId,
      action: 'DOCUMENT_DELETED',
      resourceType: 'Document',
      resourceId: doc.id,
    });
    sendSuccess(res, { deleted: true });
  } catch (err) {
    next(err);
  }
});

export default router;
