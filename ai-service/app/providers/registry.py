import asyncio
from fastapi import HTTPException, status
from app.providers.anthropic_provider import AnthropicProvider
from app.providers.base import AIProviderAdapter
from app.providers.gemini_provider import GeminiProvider
from app.providers.mock_provider import MockAIProvider
from app.providers.openai_provider import OpenAICompatibleProvider
from app.schemas.providers import GenerateRequest, GenerateResponse, ProviderHealthCheckResponse

_ADAPTERS: dict[str, AIProviderAdapter] = {
    "mock": MockAIProvider(),
    "openai": OpenAICompatibleProvider("openai"),
    "openai_compatible": OpenAICompatibleProvider("openai_compatible"),
    "anthropic": AnthropicProvider(),
    "gemini": GeminiProvider(),
}


def get_provider_adapter(provider_type: str) -> AIProviderAdapter:
    key = provider_type.lower()
    if key not in _ADAPTERS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported provider type '{provider_type}'. Supported: {sorted(_ADAPTERS.keys())}",
        )
    return _ADAPTERS[key]


async def execute_with_retry_and_fallback(request: GenerateRequest) -> GenerateResponse:
    primary = get_provider_adapter(request.provider_type)
    last_error: Exception | None = None

    for attempt in range(request.max_retries + 1):
        try:
            return await primary.generate(request)
        except HTTPException as exc:
            # Do not retry 400 validation errors
            if exc.status_code == status.HTTP_400_BAD_REQUEST:
                raise
            last_error = exc
        except Exception as exc:
            last_error = exc
        if attempt < request.max_retries:
            await asyncio.sleep(min(0.5 * (attempt + 1), 2.0))

    if request.fallback_provider:
        fallback = get_provider_adapter(request.fallback_provider)
        fallback_req = request.model_copy(update={"provider_type": request.fallback_provider})
        response = await fallback.generate(fallback_req)
        response.fallback_used = True
        return response

    if isinstance(last_error, HTTPException):
        raise last_error
    raise HTTPException(
        status_code=status.HTTP_502_BAD_GATEWAY,
        detail=f"Provider '{request.provider_type}' failed after {request.max_retries + 1} attempts: {last_error}",
    )


async def check_provider_health(
    provider_type: str, api_key: str | None = None, base_url: str | None = None
) -> ProviderHealthCheckResponse:
    if provider_type.lower() not in _ADAPTERS:
        return ProviderHealthCheckResponse(
            provider_type=provider_type,
            status="UNCONFIGURED",
            latency_ms=None,
            detail=f"Provider adapter '{provider_type}' is not configured in this deployment",
        )
    adapter = get_provider_adapter(provider_type)
    return await adapter.health_check(api_key=api_key, base_url=base_url)
