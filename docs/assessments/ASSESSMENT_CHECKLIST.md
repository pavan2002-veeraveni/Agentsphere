# AgentSphere Technical Assessment Verification Matrix

1. **Modular Service-Oriented Architecture**: Separated `frontend/`, `backend/`, `ai-service/`, `infrastructure/`, `docs/`, `tests/`.
2. **Normalized PostgreSQL Schema (39+ entities) & RLS**: `backend/prisma/schema.prisma` (42 models), `0001_init/migration.sql`, `0002_rls_and_pgvector/migration.sql`, `prisma/seed.ts`.
3. **Authentication, Refresh Rotation & Multi-Tenant RBAC**: `backend/src/modules/auth/`, `backend/src/middleware/auth.ts`, `backend/src/middleware/rbac.ts`, verified by `backend/tests/security-and-isolation.test.ts`.
4. **Frontend Enterprise Dashboard (13 Page Groups)**: `frontend/app/login`, `register`, `forgot-password`, `reset-password`, `(workspace)/dashboard`, `agents`, `prompts`, `workflows`, `tools`, `knowledge`, `executions`, `approvals`, `providers`, `billing`, `settings`, `admin`.
5. **15 Core REST API Modules + OpenAPI**: Mounted in `backend/src/routes/index.ts`, documented in `backend/src/config/openapi.ts` (`/api/docs`).
6. **Python FastAPI Document Processing Pipeline**: `ai-service/app/ingestion/` (PDF, DOCX, TXT, MD, CSV, executable signature blocking, chunking, embeddings), verified by `ai-service/tests/test_ingestion.py`.
7. **RAG & Tenant-Isolated Vector Retrieval**: `ai-service/app/retrieval/retriever.py`, `backend/src/modules/knowledge/knowledge.routes.ts`, verified by `ai-service/tests/test_retrieval_isolation.py` and `backend/tests/security-and-isolation.test.ts`.
8. **AI Provider Gateway**: `ai-service/app/providers/` (`mock`, `openai`, `openai_compatible`, retries, fallback, health checks, honest usage reporting), verified by `ai-service/tests/test_providers.py`.
9. **Bounded Agent Orchestration State Machine**: `backend/src/services/orchestration-engine.ts` (`CREATED` -> `VALIDATING` -> `RUNNING` -> `WAITING_FOR_APPROVAL` -> `COMPLETED`/`CANCELLED`/`FAILED`/`TIMED_OUT`), verified by `backend/tests/orchestration-and-approvals.test.ts`.
10. **Human Approval Engine**: `backend/src/modules/approvals/approvals.routes.ts` (atomic concurrency-safe approve/reject, expiration, audit events, safe resume), verified by `backend/tests/orchestration-and-approvals.test.ts`.
11. **Tool Registry & SSRF-Safe HTTP Adapter**: `backend/src/modules/tools/tools.routes.ts`, `backend/src/services/safe-http-tool.ts` (HTTPS, allowlist, private IP & metadata IP blocking), verified by `backend/tests/security-and-isolation.test.ts`.
12. **Visual Workflow Builder**: `frontend/app/(workspace)/workflows/page.tsx` (`@xyflow/react`) + `backend/src/modules/workflows/workflows.routes.ts`.
13. **Usage, Quotas & Billing Simulation**: `backend/src/modules/usage/usage.routes.ts`, `backend/src/modules/billing/billing.routes.ts`, `frontend/app/(workspace)/billing/page.tsx`.
14. **Audit Logging, Redacted Traces & Platform Admin**: `backend/src/modules/audit/`, `backend/src/utils/redaction.ts`, `backend/src/modules/admin/admin.routes.ts`.
15. **Docker, Nginx, GitHub Actions & Docs**: `docker-compose.yml`, `infrastructure/`, `.github/workflows/ci.yml`, `README.md`, `SYSTEM_DESIGN.md`, `DATABASE_DESIGN.md`, `API_DOCUMENTATION.md`.
