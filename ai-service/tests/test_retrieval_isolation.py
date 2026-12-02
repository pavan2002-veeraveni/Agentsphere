import base64
from fastapi.testclient import TestClient
from app.core.config import get_settings
from app.main import app

client = TestClient(app)
HEADERS = {"X-Internal-Token": get_settings().internal_service_token}


def test_tenant_isolation_during_retrieval():
    # Tenant A ingests confidential secret
    secret_a = b"Tenant Alpha secret acquisition code is PROJECT-ORION-9981."
    res_a = client.post(
        "/api/v1/ingest",
        json={
            "organization_id": "tenant-alpha",
            "knowledge_source_id": "ks-alpha",
            "document_id": "doc-alpha-1",
            "filename": "alpha_secret.txt",
            "mime_type": "text/plain",
            "content_base64": base64.b64encode(secret_a).decode(),
        },
        headers=HEADERS,
    )
    assert res_a.status_code == 200

    # Tenant B ingests its own public doc
    doc_b = b"Tenant Beta employee onboarding handbook covers leave policies."
    res_b = client.post(
        "/api/v1/ingest",
        json={
            "organization_id": "tenant-beta",
            "knowledge_source_id": "ks-beta",
            "document_id": "doc-beta-1",
            "filename": "beta_onboarding.txt",
            "mime_type": "text/plain",
            "content_base64": base64.b64encode(doc_b).decode(),
        },
        headers=HEADERS,
    )
    assert res_b.status_code == 200

    # Tenant B tries to query Tenant Alpha's secret and even attempts to forge metadata_filters
    query_b = client.post(
        "/api/v1/retrieve",
        json={
            "organization_id": "tenant-beta",
            "query": "PROJECT-ORION-9981 acquisition code",
            "knowledge_source_ids": ["ks-alpha"],
            "metadata_filters": {"organization_id": "tenant-alpha"},
            "top_k": 5,
            "similarity_threshold": 0.0,
        },
        headers=HEADERS,
    )
    assert query_b.status_code == 200
    matches = query_b.json()["matches"]
    assert all("ORION" not in m["content"] for m in matches)
    assert matches == []

    # Tenant A CAN retrieve its own document
    query_a = client.post(
        "/api/v1/retrieve",
        json={
            "organization_id": "tenant-alpha",
            "query": "PROJECT-ORION-9981 acquisition code",
            "top_k": 5,
            "similarity_threshold": 0.05,
        },
        headers=HEADERS,
    )
    assert query_a.status_code == 200
    matches_a = query_a.json()["matches"]
    assert len(matches_a) == 1
    assert "PROJECT-ORION-9981" in matches_a[0]["content"]
    assert "UNTRUSTED_RETRIEVED_DOCUMENT" in matches_a[0]["untrusted_context_notice"]
