import json
import time
import httpx
from fastapi import HTTPException, status
from app.core.config import get_settings
from app.providers.base import AIProviderAdapter
from app.schemas.providers import (
    GenerateRequest,
    GenerateResponse,
    NormalizedToolCall,
    ProviderHealthCheckResponse,
    UsageInfo,
)


class AnthropicProvider(AIProviderAdapter):
    """Anthropic Messages API adapter."""

    provider_name = "anthropic"

    def _resolve(self, request_key: str | None, request_url: str | None) -> tuple[str, str]:
        settings = get_settings()
        api_key = request_key or settings.anthropic_api_key
        base_url = (request_url or "https://api.anthropic.com/v1").rstrip("/")
        return api_key, base_url

    async def generate(self, request: GenerateRequest) -> GenerateResponse:
        api_key, base_url = self._resolve(request.api_key, request.base_url)
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Provider 'anthropic' is unavailable: API key is not configured",
            )

        system_parts = [m.content for m in request.messages if m.role == "system"]
        chat_msgs = [
            {"role": "assistant" if m.role == "assistant" else "user", "content": m.content}
            for m in request.messages
            if m.role != "system"
        ]
        body: dict = {
            "model": request.model,
            "max_tokens": request.max_tokens,
            "temperature": request.temperature,
            "messages": chat_msgs or [{"role": "user", "content": ""}],
        }
        if system_parts:
            body["system"] = "\n\n".join(system_parts)
        if request.tools:
            body["tools"] = [
                {
                    "name": t["name"],
                    "description": t.get("description", ""),
                    "input_schema": t.get("inputSchema", {"type": "object", "properties": {}}),
                }
                for t in request.tools
            ]

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=request.timeout_ms / 1000.0) as client:
            resp = await client.post(
                f"{base_url}/messages",
                headers={
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json=body,
            )
            resp.raise_for_status()
            data = resp.json()

        latency_ms = max(1, int((time.perf_counter() - start) * 1000))
        text_chunks: list[str] = []
        tool_calls: list[NormalizedToolCall] = []
        for block in data.get("content") or []:
            if block.get("type") == "text":
                text_chunks.append(block.get("text", ""))
            elif block.get("type") == "tool_use":
                tool_calls.append(
                    NormalizedToolCall(
                        id=block.get("id", "tool_call"),
                        name=block.get("name", ""),
                        arguments=block.get("input") if isinstance(block.get("input"), dict) else {},
                    )
                )

        raw_usage = data.get("usage")
        if isinstance(raw_usage, dict) and raw_usage.get("input_tokens") is not None:
            in_tok = int(raw_usage.get("input_tokens", 0))
            out_tok = int(raw_usage.get("output_tokens", 0))
            usage = UsageInfo(
                prompt_tokens=in_tok,
                completion_tokens=out_tok,
                total_tokens=in_tok + out_tok,
                usage_reported_by_provider=True,
                is_estimated_usage=False,
            )
        else:
            usage = UsageInfo(usage_reported_by_provider=False, is_estimated_usage=False)

        content = "\n".join(text_chunks) if text_chunks else (json.dumps([tc.model_dump() for tc in tool_calls]) if tool_calls else "")
        return GenerateResponse(
            provider_used="anthropic",
            model=data.get("model", request.model),
            content=content,
            tool_calls=tool_calls,
            finish_reason="tool_calls" if tool_calls else str(data.get("stop_reason") or "stop"),
            usage=usage,
            latency_ms=latency_ms,
        )

    async def health_check(
        self, api_key: str | None = None, base_url: str | None = None
    ) -> ProviderHealthCheckResponse:
        resolved_key, resolved_url = self._resolve(api_key, base_url)
        if not resolved_key:
            return ProviderHealthCheckResponse(
                provider_type="anthropic",
                status="UNCONFIGURED",
                latency_ms=None,
                detail="Anthropic API key is not configured",
            )
        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(
                    f"{resolved_url}/models",
                    headers={"x-api-key": resolved_key, "anthropic-version": "2023-06-01"},
                )
            latency_ms = max(1, int((time.perf_counter() - start) * 1000))
            return ProviderHealthCheckResponse(
                provider_type="anthropic",
                status="HEALTHY" if resp.status_code < 400 else "DEGRADED",
                latency_ms=latency_ms,
                detail=f"Anthropic endpoint responded HTTP {resp.status_code}",
            )
        except Exception as exc:
            return ProviderHealthCheckResponse(
                provider_type="anthropic",
                status="UNAVAILABLE",
                latency_ms=None,
                detail=f"Health check failed: {exc}",
            )
