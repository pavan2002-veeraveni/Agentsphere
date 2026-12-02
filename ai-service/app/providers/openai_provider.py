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


class OpenAICompatibleProvider(AIProviderAdapter):
    """Real OpenAI / OpenAI-compatible HTTP provider adapter."""

    provider_name = "openai"

    def __init__(self, provider_name: str = "openai") -> None:
        self.provider_name = provider_name

    def _resolve_credentials(self, request_key: str | None, request_url: str | None) -> tuple[str, str]:
        settings = get_settings()
        api_key = request_key or settings.openai_api_key
        base_url = (request_url or settings.openai_base_url or "https://api.openai.com/v1").rstrip("/")
        return api_key, base_url

    async def generate(self, request: GenerateRequest) -> GenerateResponse:
        api_key, base_url = self._resolve_credentials(request.api_key, request.base_url)
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Provider '{self.provider_name}' is unavailable: API key is not configured",
            )

        body: dict = {
            "model": request.model,
            "messages": [{"role": m.role, "content": m.content} for m in request.messages],
            "temperature": request.temperature,
            "max_tokens": request.max_tokens,
        }
        if request.tools:
            body["tools"] = [
                {
                    "type": "function",
                    "function": {
                        "name": t["name"],
                        "description": t.get("description", ""),
                        "parameters": t.get("inputSchema", {"type": "object", "properties": {}}),
                    },
                }
                for t in request.tools
            ]

        start = time.perf_counter()
        timeout_sec = request.timeout_ms / 1000.0
        async with httpx.AsyncClient(timeout=timeout_sec) as client:
            resp = await client.post(
                f"{base_url}/chat/completions",
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
                json=body,
            )
            resp.raise_for_status()
            data = resp.json()

        latency_ms = max(1, int((time.perf_counter() - start) * 1000))
        choice = (data.get("choices") or [{}])[0]
        message = choice.get("message") or {}
        content = message.get("content") or ""
        finish_reason = choice.get("finish_reason") or "stop"

        tool_calls: list[NormalizedToolCall] = []
        for tc in message.get("tool_calls") or []:
            fn = tc.get("function") or {}
            raw_args = fn.get("arguments") or "{}"
            try:
                parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else raw_args
            except Exception:
                parsed_args = {"raw": raw_args}
            tool_calls.append(
                NormalizedToolCall(
                    id=tc.get("id", "call_unknown"),
                    name=fn.get("name", ""),
                    arguments=parsed_args if isinstance(parsed_args, dict) else {},
                )
            )

        raw_usage = data.get("usage")
        if isinstance(raw_usage, dict) and raw_usage.get("total_tokens") is not None:
            usage = UsageInfo(
                prompt_tokens=raw_usage.get("prompt_tokens"),
                completion_tokens=raw_usage.get("completion_tokens"),
                total_tokens=raw_usage.get("total_tokens"),
                usage_reported_by_provider=True,
                is_estimated_usage=False,
            )
        else:
            usage = UsageInfo(
                prompt_tokens=None,
                completion_tokens=None,
                total_tokens=None,
                usage_reported_by_provider=False,
                is_estimated_usage=False,
            )

        return GenerateResponse(
            provider_used=self.provider_name,
            model=data.get("model", request.model),
            content=content,
            tool_calls=tool_calls,
            finish_reason=finish_reason,
            usage=usage,
            latency_ms=latency_ms,
        )

    async def health_check(
        self, api_key: str | None = None, base_url: str | None = None
    ) -> ProviderHealthCheckResponse:
        resolved_key, resolved_url = self._resolve_credentials(api_key, base_url)
        if not resolved_key:
            return ProviderHealthCheckResponse(
                provider_type=self.provider_name,
                status="UNCONFIGURED",
                latency_ms=None,
                detail="API key is not configured",
            )
        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(
                    f"{resolved_url}/models",
                    headers={"Authorization": f"Bearer {resolved_key}"},
                )
            latency_ms = max(1, int((time.perf_counter() - start) * 1000))
            if resp.status_code < 400:
                return ProviderHealthCheckResponse(
                    provider_type=self.provider_name,
                    status="HEALTHY",
                    latency_ms=latency_ms,
                    detail="Provider endpoint reachable",
                )
            return ProviderHealthCheckResponse(
                provider_type=self.provider_name,
                status="DEGRADED",
                latency_ms=latency_ms,
                detail=f"Endpoint returned HTTP {resp.status_code}",
            )
        except Exception as exc:
            return ProviderHealthCheckResponse(
                provider_type=self.provider_name,
                status="UNAVAILABLE",
                latency_ms=None,
                detail=f"Health check failed: {exc}",
            )
