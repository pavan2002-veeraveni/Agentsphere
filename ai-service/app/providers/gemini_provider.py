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


class GeminiProvider(AIProviderAdapter):
    """Google Gemini Generative Language REST API adapter."""

    provider_name = "gemini"

    def _resolve(self, request_key: str | None, request_url: str | None) -> tuple[str, str]:
        settings = get_settings()
        api_key = request_key or settings.gemini_api_key
        base_url = (request_url or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
        return api_key, base_url

    async def generate(self, request: GenerateRequest) -> GenerateResponse:
        api_key, base_url = self._resolve(request.api_key, request.base_url)
        if not api_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Provider 'gemini' is unavailable: API key is not configured",
            )

        system_parts = [m.content for m in request.messages if m.role == "system"]
        contents = [
            {
                "role": "model" if m.role == "assistant" else "user",
                "parts": [{"text": m.content}],
            }
            for m in request.messages
            if m.role != "system"
        ]
        body: dict = {
            "contents": contents or [{"role": "user", "parts": [{"text": ""}]}],
            "generationConfig": {
                "temperature": request.temperature,
                "maxOutputTokens": request.max_tokens,
            },
        }
        if system_parts:
            body["systemInstruction"] = {"parts": [{"text": "\n\n".join(system_parts)}]}
        if request.tools:
            body["tools"] = [
                {
                    "functionDeclarations": [
                        {
                            "name": t["name"],
                            "description": t.get("description", ""),
                            "parameters": t.get("inputSchema", {"type": "object", "properties": {}}),
                        }
                        for t in request.tools
                    ]
                }
            ]

        start = time.perf_counter()
        async with httpx.AsyncClient(timeout=request.timeout_ms / 1000.0) as client:
            resp = await client.post(
                f"{base_url}/models/{request.model}:generateContent",
                headers={"x-goog-api-key": api_key, "Content-Type": "application/json"},
                json=body,
            )
            resp.raise_for_status()
            data = resp.json()

        latency_ms = max(1, int((time.perf_counter() - start) * 1000))
        candidate = (data.get("candidates") or [{}])[0]
        parts = ((candidate.get("content") or {}).get("parts")) or []
        text_chunks: list[str] = []
        tool_calls: list[NormalizedToolCall] = []
        for idx, part in enumerate(parts):
            if "text" in part:
                text_chunks.append(part["text"])
            if "functionCall" in part:
                fc = part["functionCall"]
                tool_calls.append(
                    NormalizedToolCall(
                        id=f"gemini_call_{idx}",
                        name=fc.get("name", ""),
                        arguments=fc.get("args") if isinstance(fc.get("args"), dict) else {},
                    )
                )

        meta = data.get("usageMetadata")
        if isinstance(meta, dict) and meta.get("totalTokenCount") is not None:
            usage = UsageInfo(
                prompt_tokens=meta.get("promptTokenCount"),
                completion_tokens=meta.get("candidatesTokenCount"),
                total_tokens=meta.get("totalTokenCount"),
                usage_reported_by_provider=True,
                is_estimated_usage=False,
            )
        else:
            usage = UsageInfo(usage_reported_by_provider=False, is_estimated_usage=False)

        return GenerateResponse(
            provider_used="gemini",
            model=request.model,
            content="\n".join(text_chunks),
            tool_calls=tool_calls,
            finish_reason="tool_calls" if tool_calls else str(candidate.get("finishReason") or "stop").lower(),
            usage=usage,
            latency_ms=latency_ms,
        )

    async def health_check(
        self, api_key: str | None = None, base_url: str | None = None
    ) -> ProviderHealthCheckResponse:
        resolved_key, resolved_url = self._resolve(api_key, base_url)
        if not resolved_key:
            return ProviderHealthCheckResponse(
                provider_type="gemini",
                status="UNCONFIGURED",
                latency_ms=None,
                detail="Gemini API key is not configured",
            )
        start = time.perf_counter()
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(
                    f"{resolved_url}/models",
                    headers={"x-goog-api-key": resolved_key},
                )
            latency_ms = max(1, int((time.perf_counter() - start) * 1000))
            return ProviderHealthCheckResponse(
                provider_type="gemini",
                status="HEALTHY" if resp.status_code < 400 else "DEGRADED",
                latency_ms=latency_ms,
                detail=f"Gemini endpoint responded HTTP {resp.status_code}",
            )
        except Exception as exc:
            return ProviderHealthCheckResponse(
                provider_type="gemini",
                status="UNAVAILABLE",
                latency_ms=None,
                detail=f"Health check failed: {exc}",
            )
