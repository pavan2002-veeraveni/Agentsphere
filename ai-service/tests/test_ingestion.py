import base64
from fastapi.testclient import TestClient
from app.core.config import get_settings
from app.main import app

client = TestClient(app)
HEADERS = {"X-Internal-Token": get_settings().internal_service_token}


def test_ingest_markdown_and_csv():
    md_bytes = b"# AgentSphere Handbook\n\nAgentSphere enforces strict tenant isolation across all vector indexes."
    payload = {
        "organization_id": "org-a",
        "knowledge_source_id": "ks-1",
        "document_id": "doc-1",
        "filename": "handbook.md",
        "mime_type": "text/markdown",
        "content_base64": base64.b64encode(md_bytes).decode(),
        "chunk_size": 200,
        "chunk_overlap": 20,
    }
    res = client.post("/api/v1/ingest", json=payload, headers=HEADERS)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["organization_id"] == "org-a"
    assert body["chunk_count"] >= 1
    assert body["embedding_dimensions"] == 384
    assert len(body["chunks"][0]["vector"]) == 384

    csv_bytes = b"role,permission\nowner,all\nauditor,read_only\n"
    csv_res = client.post(
        "/api/v1/ingest",
        json={
            "organization_id": "org-a",
            "knowledge_source_id": "ks-1",
            "document_id": "doc-csv",
            "filename": "roles.csv",
            "mime_type": "text/csv",
            "content_base64": base64.b64encode(csv_bytes).decode(),
        },
        headers=HEADERS,
    )
    assert csv_res.status_code == 200
    assert csv_res.json()["chunk_count"] == 1


def test_reject_executable_file_even_with_txt_extension():
    exe_bytes = b"MZ\x90\x00\x03\x00\x00\x00This is a PE executable masquerading as txt"
    res = client.post(
        "/api/v1/ingest",
        json={
            "organization_id": "org-a",
            "knowledge_source_id": "ks-1",
            "document_id": "doc-bad",
            "filename": "malicious.txt",
            "mime_type": "text/plain",
            "content_base64": base64.b64encode(exe_bytes).decode(),
        },
        headers=HEADERS,
    )
    assert res.status_code == 400
    assert "prohibited" in res.json()["detail"].lower()


def test_reject_unsupported_extension():
    res = client.post(
        "/api/v1/ingest",
        json={
            "organization_id": "org-a",
            "knowledge_source_id": "ks-1",
            "document_id": "doc-sh",
            "filename": "script.sh",
            "mime_type": "text/plain",
            "content_base64": base64.b64encode(b"#!/bin/sh\necho hi").decode(),
        },
        headers=HEADERS,
    )
    assert res.status_code == 400
