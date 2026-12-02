# Tenant Isolation & Security Verification Matrix

| Attack Vector | Layer Enforcing Defense | Automated Test Evidence |
|---|---|---|
| Forged `X-Organization-Id` header | `backend/src/middleware/auth.ts` (`authenticateRequest`) | `backend/tests/security-and-isolation.test.ts` |
| Cross-tenant agent read/execute | `agents.routes.ts` / `executions.routes.ts` (`organizationId` scope) + PostgreSQL RLS | `backend/tests/security-and-isolation.test.ts` |
| Cross-tenant RAG metadata filter spoof | `knowledge.routes.ts` DB filter + `ai-service/app/retrieval/retriever.py` | `ai-service/tests/test_retrieval_isolation.py` |
| Role escalation (`AUDITOR` creating/approving) | `backend/src/middleware/rbac.ts` (`requirePermission`) | `backend/tests/security-and-isolation.test.ts` |
| Refresh token reuse after rotation | `backend/src/modules/auth/auth.service.ts` (family revocation) | `backend/tests/security-and-isolation.test.ts` |
| API key scope bypass / cross-org use | `authenticateRequest` + `requirePermission` | `backend/tests/security-and-isolation.test.ts` |
| SSRF (`169.254.169.254`, `127.0.0.1`, DNS rebinding) | `backend/src/services/safe-http-tool.ts` (`validateSafeOutboundUrl`) | `backend/tests/security-and-isolation.test.ts` |
| Malicious executable upload disguised as `.txt` | `ai-service/app/ingestion/validator.py` | `ai-service/tests/test_ingestion.py` |
| Prompt injection via retrieved chunk | `ai-service/app/orchestration/prompt_builder.py` | `ai-service/tests/test_httpx_and_benchmark.py` |
| Model requesting unpermitted tool | `backend/src/services/orchestration-engine.ts` | `backend/tests/safety-and-reliability.test.ts` |
| Token / Spend cap exceeded | `orchestration-engine.ts` (`checkQuotaBeforeRun`) | `backend/tests/safety-and-reliability.test.ts` |
