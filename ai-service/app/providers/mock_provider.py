import json
import time
import uuid
from app.providers.base import AIProviderAdapter
from app.schemas.providers import (
    GenerateRequest,
    GenerateResponse,
    NormalizedToolCall,
    ProviderHealthCheckResponse,
    UsageInfo,
)


class MockAIProvider(AIProviderAdapter):
    """
    Deterministic mock provider for testing, local development, and reproducible demos.
    Supports structured tool-call triggering when tools are provided and prompt asks to invoke one.
    """

    provider_name = "mock"

    async def generate(self, request: GenerateRequest) -> GenerateResponse:
        start = time.perf_counter()
        last_user = ""
        for msg in reversed(request.messages):
            if msg.role == "user":
                last_user = msg.content
                break

        tool_calls: list[NormalizedToolCall] = []
        lower_prompt = last_user.lower()

        if request.tools:
            for tool in request.tools:
                t_name = str(tool.get("name", ""))
                if t_name and (f"use tool {t_name.lower()}" in lower_prompt or f"call {t_name.lower()}" in lower_prompt):
                    tool_calls.append(
                        NormalizedToolCall(
                            id=f"call_{uuid.uuid4().hex[:10]}",
                            name=t_name,
                            arguments={"query": last_user[:120]},
                        )
                    )
                    break

        if tool_calls:
            content = json.dumps(
                {
                    "summary": f"Requesting execution of tool '{tool_calls[0].name}'.",
                    "tool_call": tool_calls[0].model_dump(),
                }
            )
            finish_reason = "tool_calls"
        else:
            system_hint = next((m.content for m in request.messages if m.role == "system"), "")
            has_context = "UNTRUSTED_RETRIEVED_DOCUMENT" in "\n".join(m.content for m in request.messages)
            context_note = " Grounded with tenant-isolated knowledge context." if has_context else ""
            content = (
                f"[AgentSphere Mock:{request.model}] Processed request: \"{last_user[:160]}\".{context_note} "
                f"Policy compliance verified against tenant instructions ({len(system_hint)} chars)."
            )
            finish_reason = "stop"

        prompt_tokens = max(12, sum(len(m.content.split()) for m in request.messages))
        completion_tokens = max(8, len(content.split()))
        latency_ms = max(2, int((time.perf_counter() - start) * 1000))

        return GenerateResponse(
            provider_used="mock",
            model=request.model,
            content=content,
            tool_calls=tool_calls,
            finish_reason=finish_reason,
            usage=UsageInfo(
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=prompt_tokens + completion_tokens,
                usage_reported_by_provider=True,
                is_estimated_usage=False,
            ),
            latency_ms=latency_ms,
        )

    async def health_check(
        self, api_key: str | None = None, base_url: str | None = None
    ) -> ProviderHealthCheckResponse:
        return ProviderHealthCheckResponse(
            provider_type="mock",
            status="HEALTHY",
            latency_ms=1,
            detail="Deterministic mock provider is online",
        )
