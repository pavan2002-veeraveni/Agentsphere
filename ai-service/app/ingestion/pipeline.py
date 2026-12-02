import time
from app.core.config import get_settings
from app.embeddings.deterministic_embedder import DeterministicHashEmbedder
from app.embeddings.openai_embedder import OpenAIEmbedder
from app.ingestion.chunker import chunk_text, estimate_token_count
from app.ingestion.extractor import extract_text_from_bytes
from app.ingestion.validator import decode_and_validate_upload
from app.schemas.ingestion import ChunkOutput, DocumentIngestRequest, DocumentIngestResponse


async def process_document_ingestion(payload: DocumentIngestRequest) -> DocumentIngestResponse:
    start_time = time.perf_counter()
    settings = get_settings()

    raw_bytes, ext, sha256_hash = decode_and_validate_upload(
        filename=payload.filename,
        mime_type=payload.mime_type,
        content_base64=payload.content_base64,
    )

    extracted_text = extract_text_from_bytes(raw_bytes, ext)
    chunks_text = chunk_text(
        extracted_text,
        chunk_size=payload.chunk_size,
        chunk_overlap=payload.chunk_overlap,
    )

    if payload.embedding_model.startswith("text-embedding") and settings.openai_api_key:
        embedder = OpenAIEmbedder(
            api_key=settings.openai_api_key,
            base_url=settings.openai_base_url,
            model_name=payload.embedding_model,
            dimensions=settings.ai_embedding_dimension,
        )
    else:
        embedder = DeterministicHashEmbedder(
            dimensions=settings.ai_embedding_dimension,
            model_name="hash-384",
        )

    vectors = await embedder.embed_texts(chunks_text) if chunks_text else []

    chunk_outputs = [
        ChunkOutput(
            chunk_index=idx,
            content=chunk_content,
            token_count=estimate_token_count(chunk_content),
            vector=vectors[idx],
            metadata={
                **payload.metadata,
                "filename": payload.filename,
                "organization_id": payload.organization_id,
                "knowledge_source_id": payload.knowledge_source_id,
                "document_id": payload.document_id,
                "chunk_index": idx,
            },
        )
        for idx, chunk_content in enumerate(chunks_text)
    ]

    elapsed_ms = max(1, int((time.perf_counter() - start_time) * 1000))
    return DocumentIngestResponse(
        organization_id=payload.organization_id,
        document_id=payload.document_id,
        sha256_hash=sha256_hash,
        extracted_text_length=len(extracted_text),
        chunk_count=len(chunk_outputs),
        embedding_model=embedder.model_name,
        embedding_dimensions=embedder.dimensions,
        chunks=chunk_outputs,
        processing_ms=elapsed_ms,
    )
