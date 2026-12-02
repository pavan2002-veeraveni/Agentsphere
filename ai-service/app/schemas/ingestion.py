from typing import Any
from pydantic import BaseModel, Field


class DocumentIngestRequest(BaseModel):
    organization_id: str = Field(..., min_length=1)
    knowledge_source_id: str = Field(..., min_length=1)
    document_id: str = Field(..., min_length=1)
    filename: str = Field(..., min_length=1, max_length=255)
    mime_type: str = Field(..., min_length=1)
    content_base64: str = Field(..., min_length=1)
    chunk_size: int = Field(default=500, ge=100, le=4000)
    chunk_overlap: int = Field(default=80, ge=0, le=1000)
    embedding_model: str = Field(default="hash-384")
    metadata: dict[str, Any] = Field(default_factory=dict)


class ChunkOutput(BaseModel):
    chunk_index: int
    content: str
    token_count: int
    vector: list[float]
    metadata: dict[str, Any] = Field(default_factory=dict)


class DocumentIngestResponse(BaseModel):
    organization_id: str
    document_id: str
    sha256_hash: str
    extracted_text_length: int
    chunk_count: int
    embedding_model: str
    embedding_dimensions: int
    chunks: list[ChunkOutput]
    processing_ms: int
