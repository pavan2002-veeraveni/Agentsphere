from typing import Any
from pydantic import BaseModel, Field


class ChatMessage(BaseModel):
    role: str = Field(..., pattern="^(system|user|assistant|tool)$")
    content: str


class GenerateRequest(BaseModel):
    organization_id: str = Field(..., min_length=1)
    provider_type: str = Field(default="mock")
    model: str = Field(default="mock-gpt-4o-mini")
    messages: list[ChatMessage] = Field(..., min_length=1)
    temperature: float = Field(default=0.2, ge=0.0, le=2.0)
    max_tokens: int = Field(default=1024, ge=1, le=32768)
    timeout_ms: int = Field(default=30000, ge=500, le=120000)
    max_retries: int = Field(default=2, ge=0, le=5)
    fallback_provider: str | None = None
    api_key: str | None = None
    base_url: str | None = None
    tools: list[dict[str, Any]] = Field(default_factory=list)
    stream: bool = False


class NormalizedToolCall(BaseModel):
    id: str
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


class UsageInfo(BaseModel):
    prompt_tokens: int | None = None
    completion_tokens: int | None = None
    total_tokens: int | None = None
    usage_reported_by_provider: bool
    is_estimated_usage: bool


class GenerateResponse(BaseModel):
    provider_used: str
    model: str
    content: str
    tool_calls: list[NormalizedToolCall] = Field(default_factory=list)
    finish_reason: str = "stop"
    usage: UsageInfo
    latency_ms: int
    fallback_used: bool = False


class ProviderHealthCheckRequest(BaseModel):
    provider_type: str
    model: str | None = None
    api_key: str | None = None
    base_url: str | None = None


class ProviderHealthCheckResponse(BaseModel):
    provider_type: str
    status: str  # HEALTHY | DEGRADED | UNAVAILABLE | UNCONFIGURED
    latency_ms: int | None = None
    detail: str
