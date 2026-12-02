from app.ingestion.pipeline import process_document_ingestion
from app.retrieval.store import StoredVectorItem, vector_store
from app.schemas.ingestion import DocumentIngestRequest, DocumentIngestResponse


async def ingest_and_index_document(payload: DocumentIngestRequest) -> DocumentIngestResponse:
    result = await process_document_ingestion(payload)
    # Remove any prior vectors for this document before indexing (supports safe re-indexing)
    vector_store.delete_document(payload.organization_id, payload.document_id)
    items = [
        StoredVectorItem(
            organization_id=payload.organization_id,
            chunk_id=f"{payload.document_id}:{c.chunk_index}",
            document_id=payload.document_id,
            knowledge_source_id=payload.knowledge_source_id,
            filename=payload.filename,
            chunk_index=c.chunk_index,
            content=c.content,
            vector=c.vector,
            metadata=c.metadata,
        )
        for c in result.chunks
    ]
    vector_store.upsert_document_chunks(payload.organization_id, items)
    return result


def remove_document_vectors(organization_id: str, document_id: str) -> int:
    return vector_store.delete_document(organization_id, document_id)
