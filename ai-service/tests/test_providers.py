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
