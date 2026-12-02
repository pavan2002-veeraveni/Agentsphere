import { Prisma } from '@prisma/client';
import { getPrisma } from '../../database/prisma';
import { getAiClient } from '../../services/ai-client';
import { AppError } from '../../utils/response';

export async function processDocumentIndexing(params: {
  organizationId: string;
  documentId: string;
  contentBase64: string;
}) {
  const prisma = getPrisma();
  const doc = await prisma.document.findFirst({
    where: { id: params.documentId, organizationId: params.organizationId, deletedAt: null },
    include: { knowledgeSource: true },
  });
  if (!doc) {
    throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found');
  }

  await prisma.document.update({
    where: { id: doc.id },
    data: { status: 'PROCESSING', errorMessage: null },
  });

  try {
    const ingestResult = await getAiClient().ingestDocument({
      organization_id: params.organizationId,
      knowledge_source_id: doc.knowledgeSourceId,
      document_id: doc.id,
      filename: doc.filename,
      mime_type: doc.mimeType,
      content_base64: params.contentBase64,
      chunk_size: doc.knowledgeSource.chunkSize,
      chunk_overlap: doc.knowledgeSource.chunkOverlap,
      embedding_model: doc.knowledgeSource.embeddingModel,
      metadata: (doc.metadata as Record<string, unknown>) || {},
    });

    await prisma.$transaction(async (tx) => {
      await tx.documentChunk.deleteMany({
        where: { documentId: doc.id, organizationId: params.organizationId },
      });

      for (const ch of ingestResult.chunks) {
        const createdChunk = await tx.documentChunk.create({
          data: {
            organizationId: params.organizationId,
            documentId: doc.id,
            chunkIndex: ch.chunk_index,
            content: ch.content,
            tokenCount: ch.token_count,
            metadata: ch.metadata as Prisma.InputJsonValue,
          },
        });
        await tx.embedding.create({
          data: {
            organizationId: params.organizationId,
            chunkId: createdChunk.id,
            modelName: ingestResult.embedding_model,
            dimensions: ingestResult.embedding_dimensions,
            vectorData: ch.vector as Prisma.InputJsonValue,
          },
        });
      }

      await tx.document.update({
        where: { id: doc.id },
        data: {
          status: 'INDEXED',
          chunkCount: ingestResult.chunk_count,
          indexedAt: new Date(),
          rawContent: ingestResult.chunks.map((c) => c.content).join('\n\n'),
        },
      });
    });

    return ingestResult;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await prisma.document.update({
      where: { id: doc.id },
      data: { status: 'FAILED', errorMessage: msg },
    });
    throw err;
  }
}
