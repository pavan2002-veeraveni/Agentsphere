import math
from app.core.config import get_settings
from app.embeddings.deterministic_embedder import DeterministicHashEmbedder
from app.retrieval.store import StoredVectorItem, vector_store
from app.schemas.retrieval import RetrievalQueryRequest, RetrievalQueryResponse, RetrievedContextItem


def cosine_similarity(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    dot = sum(x * y for x, y in zip(a, b))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(y * y for y in b))
    if norm_a == 0.0 or norm_b == 0.0:
        return 0.0
    return max(0.0, min(1.0, dot / (norm_a * norm_b)))


def _matches_metadata(item_meta: dict, filters: dict) -> bool:
    for key, expected in filters.items():
        # Never allow caller metadata filters to override tenant scope
        if key == "organization_id":
            continue
        if item_meta.get(key) != expected:
            return False
    return True


async def query_tenant_knowledge(request: RetrievalQueryRequest) -> RetrievalQueryResponse:
    settings = get_settings()
    embedder = DeterministicHashEmbedder(dimensions=settings.ai_embedding_dimension)
    query_vec = (await embedder.embed_texts([request.query]))[0]

    candidates: list[StoredVectorItem] = []
    if request.chunks is not None:
        # Candidates supplied by backend DB query: strictly enforce organization_id in metadata if present
        for c in request.chunks:
            meta_org = c.metadata.get("organization_id")
            if meta_org is not None and meta_org != request.organization_id:
                continue
            candidates.append(
                StoredVectorItem(
                    organization_id=request.organization_id,
                    chunk_id=c.chunk_id,
                    document_id=c.document_id,
                    knowledge_source_id=c.knowledge_source_id,
                    filename=c.filename,
                    chunk_index=c.chunk_index,
                    content=c.content,
                    vector=c.vector,
                    metadata=c.metadata,
                )
            )
    else:
        candidates = vector_store.list_org_items(request.organization_id)

    allowed_sources = set(request.knowledge_source_ids)
    scored: list[tuple[float, StoredVectorItem]] = []

    for item in candidates:
        if item.organization_id != request.organization_id:
            continue
        if allowed_sources and item.knowledge_source_id not in allowed_sources:
            continue
        if request.metadata_filters and not _matches_metadata(item.metadata, request.metadata_filters):
            continue

        sim = cosine_similarity(query_vec, item.vector)
        if sim >= request.similarity_threshold:
            scored.append((sim, item))

    scored.sort(key=lambda pair: pair[0], reverse=True)
    top_matches = scored[: request.top_k]

    return RetrievalQueryResponse(
        organization_id=request.organization_id,
        query=request.query,
        total_candidates=len(candidates),
        matches=[
            RetrievedContextItem(
                chunk_id=item.chunk_id,
                document_id=item.document_id,
                knowledge_source_id=item.knowledge_source_id,
                filename=item.filename,
                chunk_index=item.chunk_index,
                similarity=round(sim, 4),
                content=item.content,
                metadata=item.metadata,
            )
            for sim, item in top_matches
        ],
    )
