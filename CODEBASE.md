# CODEBASE.md — AgentSphere Repository Guide

## Directory Ownership

- `frontend/` — Next.js App Router SaaS dashboard, client validation, TanStack Query API client, React Flow workflow builder, Recharts analytics.
  - `app/login`, `app/register`, `app/forgot-password`, `app/reset-password` — Authentication flows.
  - `app/(workspace)/dashboard` — Operations KPIs, usage trend chart, provider health, recent activity.
  - `app/(workspace)/agents` — Agent creation, tool/knowledge binding, publish/deactivate.
  - `app/(workspace)/prompts` — Prompt editor, variables, draft version authoring, version comparison, rollback, and regression evaluation suites.
  - `app/(workspace)/workflows` — React Flow visual DAG builder, validation, publish, run.
  - `app/(workspace)/tools` — Tool registry, JSON schema, encrypted credentials, safe HTTP adapter testing.
  - `app/(workspace)/knowledge` — Document upload (PDF/DOCX/TXT/MD/CSV), re-indexing, semantic search, deletion.
  - `app/(workspace)/executions` — Run triggers, trace inspection, step breakdown, cancel/retry.
  - `app/(workspace)/approvals` — Human approval queue, approve/reject with reviewer comments.
  - `app/(workspace)/providers` — Model provider configuration, encrypted keys, health checks.
  - `app/(workspace)/billing` — Simulated subscription plans, monthly quotas, spend caps, billing events.
  - `app/(workspace)/settings` — Organization profile, member invitations, RBAC roles, scoped API keys, audit logs.
  - `app/(workspace)/admin` — Platform Administrator cross-tenant overview and system health.
- `backend/` — Express.js + TypeScript authoritative system-of-record backend.
  - `prisma/schema.prisma` — 42 normalized PostgreSQL models (covering all 39+ required entities).
  - `prisma/migrations/0001_init/migration.sql` — DDL schema migration.
  - `prisma/migrations/0002_rls_and_pgvector/migration.sql` — PostgreSQL Row-Level Security (RLS) policies + pgvector HNSW index.
  - `prisma/seed.ts` — Idempotent seed data for two isolated tenants (`Acme AI Labs` and `Globex Robotics`).
  - `src/middleware/` — Correlation ID, JWT/API-key authentication, RBAC permissions, Zod validation, safe error handling.
  - `src/services/orchestration-engine.ts` — Bounded execution state machine & approval pause/resume.
  - `src/services/safe-http-tool.ts` — SSRF-hardened HTTP tool adapter (HTTPS, allowlist, private IP & DNS blocking).
  - `src/modules/` — 15 modular REST API domains mounted under `/api/v1/`.
- `ai-service/` — FastAPI Python AI Service.
  - `app/ingestion/` — File signature/size validator, PDF/DOCX/TXT/MD/CSV extractor, overlapping chunker, pipeline.
  - `app/embeddings/` — `DeterministicHashEmbedder` (384-d) & `OpenAIEmbedder`.
  - `app/retrieval/` — Tenant-partitioned cosine similarity retriever with untrusted-context wrapping.
  - `app/providers/` — Provider gateway (`mock`, `openai`, `openai_compatible`), retries, fallback, health checks.
  - `app/evaluation/` — Keyword-based evaluation runner.
- `infrastructure/` — Dockerfiles, Nginx config, Prometheus monitoring (`monitoring/prometheus.yml`, `monitoring/alerts.yml`), bootstrap & backup/restore scripts.
- `tests/` — Cross-service integration contract test (`integration/backend_ai_contract.test.mjs`), Playwright E2E spec (`e2e/agentsphere.spec.ts`), and security isolation matrix (`security/TENANT_ISOLATION_MATRIX.md`).
- `docs/` — Architecture, database, API (Postman collection), assessment checklist, deployment runbook, and incident RCA reports.
