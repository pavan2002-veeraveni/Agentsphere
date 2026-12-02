from fastapi.testclient import TestClient
from app.core.config import get_settings
from app.main import app

client = TestClient(app)
HEADERS = {"X-Internal-Token": get_settings().internal_service_token}


def test_mock_provider_and_tool_call():
    res = client.post(
        "/api/v1/providers/generate",
        json={
            "organization_id": "org-1",
            "provider_type": "mock",
            "model": "mock-gpt-4o-mini",
            "messages": [
                {"role": "system", "content": "You are an operations agent."},
                {"role": "user", "content": "Please use tool slack_notify to send status."},
            ],
            "tools": [{"name": "slack_notify", "description": "Notify channel"}],
        },
        headers=HEADERS,
    )
    assert res.status_code == 200
    body = res.json()
    assert body["provider_used"] == "mock"
    assert body["finish_reason"] == "tool_calls"
    assert body["tool_calls"][0]["name"] == "slack_notify"
    assert body["usage"]["usage_reported_by_provider"] is True
    assert body["usage"]["is_estimated_usage"] is False


def test_unconfigured_openai_reports_unavailable_and_can_fallback():
    health = client.post(
        "/api/v1/providers/health",
        json={"provider_type": "openai"},
        headers=HEADERS,
    )
    assert health.status_code == 200
    assert health.json()["status"] == "UNCONFIGURED"

    res = client.post(
        "/api/v1/providers/generate",
        json={
            "organization_id": "org-1",
            "provider_type": "openai",
            "fallback_provider": "mock",
            "model": "gpt-4o-mini",
            "messages": [{"role": "user", "content": "Hello"}],
            "max_retries": 0,
        },
        headers=HEADERS,
    )
    assert res.status_code == 200
    assert res.json()["provider_used"] == "mock"
    assert res.json()["fallback_used"] is True


def test_internal_token_required():
    res = client.post("/api/v1/providers/health", json={"provider_type": "mock"})
    assert res.status_code == 401


def test_anthropic_and_gemini_unconfigured_and_fallback():
    for provider in ("anthropic", "gemini"):
        health = client.post(
            "/api/v1/providers/health",
            json={"provider_type": provider},
            headers=HEADERS,
        )
        assert health.status_code == 200
        assert health.json()["status"] == "UNCONFIGURED"

        fail_no_fallback = client.post(
            "/api/v1/providers/generate",
            json={
                "organization_id": "org-1",
                "provider_type": provider,
                "model": "claude-3-5-sonnet" if provider == "anthropic" else "gemini-2.0-flash",
                "messages": [{"role": "user", "content": "Hello"}],
                "max_retries": 0,
            },
            headers=HEADERS,
        )
        assert fail_no_fallback.status_code == 503

        with_fallback = client.post(
            "/api/v1/providers/generate",
            json={
                "organization_id": "org-1",
                "provider_type": provider,
                "fallback_provider": "mock",
                "model": "test-model",
                "messages": [{"role": "user", "content": "Hello"}],
                "max_retries": 0,
            },
            headers=HEADERS,
        )
        assert with_fallback.status_code == 200
        assert with_fallback.json()["provider_used"] == "mock"
        assert with_fallback.json()["fallback_used"] is True


def test_anthropic_and_gemini_normalized_success(monkeypatch):
    import httpx
    from app.providers import anthropic_provider, gemini_provider

    class FakeAnthropicClient:
        def __init__(self, *args, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            return httpx.Response(
                200,
                json={
                    "model": "claude-3-5-sonnet-20241022",
                    "stop_reason": "end_turn",
                    "content": [{"type": "text", "text": "Anthropic verified response"}],
                    "usage": {"input_tokens": 25, "output_tokens": 12},
                },
                request=httpx.Request("POST", url),
            )

    class FakeGeminiClient:
        def __init__(self, *args, **kwargs): pass
        async def __aenter__(self): return self
        async def __aexit__(self, *args): pass
        async def post(self, url, **kwargs):
            return httpx.Response(
                200,
                json={
                    "candidates": [{"content": {"parts": [{"text": "Gemini verified response"}]}, "finishReason": "STOP"}],
                    "usageMetadata": {"promptTokenCount": 18, "candidatesTokenCount": 9, "totalTokenCount": 27},
                },
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(anthropic_provider.httpx, "AsyncClient", FakeAnthropicClient)
    res_a = client.post(
        "/api/v1/providers/generate",
        json={
            "organization_id": "org-1",
            "provider_type": "anthropic",
            "model": "claude-3-5-sonnet-20241022",
            "api_key": "test-ant-key",
            "messages": [{"role": "user", "content": "Hello"}],
        },
        headers=HEADERS,
    )
    assert res_a.status_code == 200
    assert res_a.json()["content"] == "Anthropic verified response"
    assert res_a.json()["usage"]["total_tokens"] == 37

    monkeypatch.setattr(gemini_provider.httpx, "AsyncClient", FakeGeminiClient)
    res_g = client.post(
        "/api/v1/providers/generate",
        json={
            "organization_id": "org-1",
            "provider_type": "gemini",
            "model": "gemini-2.0-flash",
            "api_key": "test-gem-key",
            "messages": [{"role": "user", "content": "Hello"}],
        },
        headers=HEADERS,
    )
    assert res_g.status_code == 200
    assert res_g.json()["content"] == "Gemini verified response"
    assert res_g.json()["usage"]["total_tokens"] == 27


