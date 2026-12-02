from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any


@dataclass
class StoredVectorItem:
    organization_id: str
    chunk_id: str
    document_id: str
    knowledge_source_id: str
    filename: str
    chunk_index: int
    content: str
    vector: list[float]
    metadata: dict[str, Any] = field(default_factory=dict)


class TenantVectorStore:
    """
    Tenant-partitioned vector store used by the AI service for fast similarity search
    and testing, mirroring PostgreSQL/pgvector tenant-scoped storage.
    """

    def __init__(self) -> None:
        self._by_org: dict[str, dict[str, StoredVectorItem]] = defaultdict(dict)

    def upsert_document_chunks(self, organization_id: str, items: list[StoredVectorItem]) -> int:
        if not organization_id:
            raise ValueError("organization_id is required for vector upsert")
        bucket = self._by_org[organization_id]
        count = 0
        for item in items:
            if item.organization_id != organization_id:
                raise PermissionError("Cross-tenant vector upsert blocked")
            bucket[item.chunk_id] = item
            count += 1
        return count

    def delete_document(self, organization_id: str, document_id: str) -> int:
        bucket = self._by_org.get(organization_id, {})
        to_delete = [cid for cid, item in bucket.items() if item.document_id == document_id]
        for cid in to_delete:
            del bucket[cid]
        return len(to_delete)

    def list_org_items(self, organization_id: str) -> list[StoredVectorItem]:
        if not organization_id:
            return []
        return list(self._by_org.get(organization_id, {}).values())


vector_store = TenantVectorStore()
