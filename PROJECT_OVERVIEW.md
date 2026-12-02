# AgentSphere — Complete Project Guide

**AgentSphere** is an enterprise **Multi-Tenant AI Agent, Knowledge & Workflow Automation SaaS Platform**. It allows organizations to configure AI agents, manage versioned prompts, connect model providers, ingest knowledge documents for retrieval-augmented generation (RAG), orchestrate visual multi-step workflows, enforce SSRF-safe external tools, gate risky actions with human approvals, monitor execution traces, enforce token/spend quotas, and audit all sensitive activity under strict tenant isolation.

---

## 1. Live Deployment & Repository Coordinates

- **Production Web & API URL (Vercel Services Beta)**: https://agentsphere-eight.vercel.app
  - **Frontend**: `https://agentsphere-eight.vercel.app/` (Next.js App Router)
  - **Backend API**: `https://agentsphere-eight.vercel.app/api/v1/*` (Express.js Serverless Function)
  - **Health / OpenAPI**: `https://agentsphere-eight.vercel.app/health`, `https://agentsphere-eight.vercel.app/api/v1/openapi.json`
  - **AI Service**: Private internal Vercel Service (`ai-service`) accessed exclusively from `backend` via the `AI_SERVICE_URL` service binding and `X-Internal-Token`
  - **Database**: Neon Serverless PostgreSQL (`agentsphere-db`) with Prisma migrations `0001`–`0003` and seeded multi-tenant data
- **GitHub Repository**: `https://github.com/pavan2002-veeraveni/Agentsphere.git` (`main` branch)

---

## 2. User Roles & RBAC Model

AgentSphere enforces role-based access control across **5 system roles** (`RoleSlug`) seeded via `backend/prisma/seed.ts`:

| Role | Responsibility | Key Permissions |
|---|---|---|
| `ORGANIZATION_OWNER` | Full tenant ownership | All tenant modules (`organization`, `members`, `agents`, `prompts`, `tools`, `knowledge`, `workflows`, `executions`, `approvals`, `providers`, `usage`, `billing`, `audit`, `apikeys`) |
| `AI_BUILDER` | Agent, prompt & RAG engineering | Create/edit agents, prompts, tools, knowledge, workflows, providers; run executions; view usage |
| `WORKFLOW_OPERATOR` | Operational execution & approvals | Run executions, decide (`approve`/`reject`) pending human approval requests, read operational resources |
| `AUDITOR` | Read-only governance & compliance | Read-only view across configs, executions, approvals, usage, and `/audit` logs |
| `PLATFORM_ADMIN` | Cross-platform administration | `platform:admin` controls (`/admin` console, platform stats, organization overview) |

---

## 3. High-Level Architecture & Service Boundaries

AgentSphere separates presentation, authoritative business/tenant state, AI compute, and persistence into bounded services:

```mermaid
flowchart TB
    User["Browser / API Client"] -->|HTTPS| Ingress["Reverse Proxy: Vercel Edge or Nginx"]
    Ingress -->|"/(.*)"| FE["Frontend: Next.js 15 App Router"]
    Ingress -->|"/api/v1/*, /api/docs, /health"| BE["Core Backend: Express.js + TypeScript + Prisma"]
    BE -->|"X-Internal-Token (Private Service Binding / Docker Net)"| AI["Python AI Service: FastAPI + Pydantic"]
    BE -->|"SQL + FORCE ROW LEVEL SECURITY"| PG[("PostgreSQL 16 + pgvector / Neon")]
    BE -->|"QUEUE_MODE=bullmq"| RD[("Redis 7")]
    RD --> WK["Background Worker: backend/src/worker.ts"]
    WK --> BE
    BE -->|"Safe HTTP Tool Sandbox + SSRF Guard"| EXT["Allowlisted External HTTPS APIs"]
```

### Service Ownership Matrix

| Layer | Technology | Owns Authoritative Data / Responsibility |
|---|---|---|
| **Frontend (`frontend/`)** | Next.js 15 App Router, React 19, TypeScript, Tailwind CSS, TanStack Query, React Hook Form + Zod, Recharts, React Flow (`@xyflow/react`), Lucide Icons | UI routing, form validation, workflow DAG builder, dashboards, theme & active-organization switching. Never holds provider API keys or makes authoritative authorization decisions. |
| **Core Backend (`backend/`)** | Node.js, Express.js, TypeScript, Prisma ORM, BullMQ, `ioredis`, JWT, Zod, Swagger UI (`OpenAPI 3.0.3`), Pino | Single source of truth for auth, JWT/refresh-token rotation, scoped API keys, RBAC, tenant context, agent/prompt/tool/workflow/billing CRUD, execution state machine, approval gates, SSRF-safe HTTP dispatch, and audit logs. |
| **Python AI Service (`ai-service/`)** | Python 3, FastAPI, Pydantic, HTTPX, `pypdf`, `python-docx`, NumPy, Pytest | Stateless/bounded AI compute plane: upload validation (signature & MIME checks), binary/text extraction (PDF/DOCX/TXT/MD/CSV), chunking, deterministic `hash-384` / OpenAI embeddings, cosine similarity retrieval, normalized LLM gateway (`Mock`, `OpenAI`, `Anthropic`, `Gemini`), streaming SSE, and prompt evaluations. |
| **Data & Infra (`infrastructure/`, `docker-compose.yml`, `vercel.json`)** | PostgreSQL 16 (`pgvector`), Redis 7, Docker, Nginx, Prometheus, GitHub Actions, Vercel Services | Persistent system of record (`42` Prisma models + SQL RLS), asynchronous queues, reverse-proxy routing, metrics/alerting, CI/CD, and cloud serverless hosting. |

---

## 4. Repository Structure

```text
Agentsphere/
├── frontend/                  # Next.js 15 App Router SaaS UI (17 routes, Vitest RTL tests)
│   ├── app/                   # App Router pages: (workspace)/* + auth routes (/login, /register, ...)
│   ├── components/            # AppShell (role-based sidebar/org switcher) & UI primitives
│   ├── providers/             # AuthContext, ThemeContext, React Query provider
│   ├── services/              # Fetch client with automatic JWT refresh retry
│   ├── types/                 # TypeScript API contracts
│   └── tests/                 # login-and-shell.test.tsx, role-nav-and-approvals.test.tsx
├── backend/                   # Express.js REST API, Prisma schema & BullMQ worker
│   ├── prisma/
│   │   ├── schema.prisma      # 42 normalized PostgreSQL models & enums
│   │   ├── migrations/        # 0001_init, 0002_rls_and_pgvector, 0003_db_hardening_constraints_and_rls
│   │   └── seed.ts            # Idempotent multi-tenant seeder (Acme AI Labs & Globex Robotics)
│   ├── src/
│   │   ├── config/            # env.ts, logger.ts, openapi.ts (OpenAPI 3.0.3 specs)
│   │   ├── database/          # prisma.ts + withTenantContext() RLS transaction wrapper
│   │   ├── jobs/ & queues/    # BullMQ Redis + in-memory queue manager & worker handlers
│   │   ├── middleware/        # auth, rbac, validate, correlation ID, error-handler
│   │   ├── modules/           # 15 domain API modules
│   │   ├── services/          # orchestration-engine.ts, ai-client.ts, safe-http-tool.ts
│   │   ├── app.ts, server.ts, vercel.ts, worker.ts
│   └── tests/                 # 4 Vitest + Supertest + PGlite suites (20 tests)
├── ai-service/                # FastAPI Document Ingestion, RAG Retrieval & AI Provider Gateway
│   ├── app/
│   │   ├── api/routes.py      # /api/v1/ingest, retrieve, providers/generate|stream|health, evaluations/run
│   │   ├── core/              # Settings & X-Internal-Token authentication
│   │   ├── ingestion/         # validator, extractor (PDF/DOCX/CSV/MD/TXT), chunker, pipeline
│   │   ├── embeddings/        # deterministic_embedder.py (hash-384), openai_embedder.py
│   │   ├── providers/         # mock_provider, openai_provider, anthropic_provider, gemini_provider, registry
│   │   ├── retrieval/         # tenant-isolated cosine retriever & vector store
│   │   ├── orchestration/     # grounded prompt builder (UNTRUSTED_RETRIEVED_DOCUMENT markers)
│   │   └── evaluation/        # deterministic keyword/case evaluator
│   └── tests/                 # 4 Pytest suites (12 tests including HTTPX + latency benchmarks)
├── infrastructure/
│   ├── docker/                # frontend.Dockerfile, backend.Dockerfile, ai-service.Dockerfile
│   ├── nginx/nginx.conf       # Reverse proxy routing frontend, backend, and docs
│   ├── monitoring/            # prometheus.yml & alerts.yml
│   └── scripts/               # bootstrap.sh & backup-restore.sh
├── tests/
│   ├── e2e/agentsphere.spec.ts           # Full-stack Playwright Chromium E2E test
│   ├── integration/backend_ai_contract.test.mjs  # Live Backend <-> AI Service contract test
│   └── security/TENANT_ISOLATION_MATRIX.md
├── docs/                      # Architecture, Database, Deployment, Incident RCAs, Assessments, Postman
├── .github/workflows/ci.yml   # 4-job GitHub Actions pipeline (frontend, backend, ai-service, docker-pgvector-e2e)
├── docker-compose.yml         # 7-service containerized stack with healthchecks & resource limits
├── package.json               # Root workspace scripts & Playwright TypeScript config
└── vercel.json                # Vercel Services config (frontend, backend, ai-service + rewrites)
```

---

## 5. Frontend Application (`frontend/`)

Built with Next.js 15 (`App Router`), React 19, Tailwind CSS, TanStack Query, React Hook Form + Zod, Recharts, and `@xyflow/react`:

- **Authentication Routes**: `/login` (with one-click demo credential buttons), `/register`, `/forgot-password`, `/reset-password`.
- **Workspace Routes (`frontend/app/(workspace)/`)** wrapped by `AppShell` (`frontend/components/layout/AppShell.tsx`):
  - `/dashboard` — Tenant KPI cards, token/cost time-series charts (`Recharts`), recent executions, and provider health summary.
  - `/agents` — Agent builder, system prompt binding, model/temperature/step limits, and version snapshots.
  - `/prompts` — Prompt template management, draft/publish/compare/rollback version control, and prompt evaluation runner UI.
  - `/workflows` — Interactive visual workflow DAG builder powered by `@xyflow/react` supporting `LLM`, `RAG`, `TOOL`, `CONDITIONAL`, `HUMAN_APPROVAL`, and `OUTPUT` nodes.
  - `/tools` — External tool registry with per-tool domain/path policies, encrypted credential attachment, and risk classification (`requiresApproval`).
  - `/knowledge` — Knowledge source creation, multi-format document upload (`PDF`, `DOCX`, `TXT`, `MD`, `CSV`), SHA-256 deduplication status, and live semantic RAG search tester.
  - `/executions` — Trigger bounded agent runs (with `Idempotency-Key` support), inspect step traces, tool call inputs/outputs, token counts, retry/cancel actions.
  - `/approvals` — Human-in-the-loop queue to inspect paused executions/workflows and atomically `approve` or `reject` operations.
  - `/providers` — Configure `OPENAI`, `ANTHROPIC`, `GEMINI`, or `MOCK` endpoints, store encrypted API keys, and trigger provider health probes.
  - `/billing` — Simulated subscription plan switching (`Starter` / `Enterprise`), monthly token quota & spend cap configuration, utilization warnings, and billing ledger events.
  - `/settings` — Organization profile, member role invitations, role updates, and scoped API key creation/revocation.
  - `/admin` — `PLATFORM_ADMIN`-gated console showing platform-wide organizations, plan distribution, and aggregate execution telemetry.

---

## 6. Core Backend API Modules (`backend/`)

All endpoints are mounted under `/api/v1` in `backend/src/routes/index.ts`, documented in `backend/src/config/openapi.ts` (served at `/api/v1/openapi.json` and `/api/docs`), and exported for Vercel Serverless via `backend/src/vercel.ts`:

| Mount Path | Module (`backend/src/modules/*`) | Core Capabilities |
|---|---|---|
| `/api/v1/auth` | `auth` | Register organization owner, login, refresh-token rotation + family reuse revocation, logout, password reset flow, `/me` context |
| `/api/v1/organizations` | `tenants` | Organization profile & tenant-scoped configuration |
| `/api/v1/members` | `users` | Invite members, accept invites, manage roles, revoke memberships |
| `/api/v1/agents` | `agents` | Agent CRUD, publish/deactivate lifecycle, immutable `AgentVersion` snapshots |
| `/api/v1/prompts` | `prompts` | Prompt CRUD, draft versions, publish, side-by-side compare, rollback |
| `/api/v1/tools` | `tools` | Tool registration, SSRF URL validation, per-role permissions, AES-256-GCM credentials |
| `/api/v1/knowledge` | `knowledge` | Knowledge source management, document upload (`multer.memoryStorage()`), re-indexing, tenant-filtered vector search |
| `/api/v1/workflows` | `workflows` | Visual node/edge workflow versioning, publishing, and multi-step execution |
| `/api/v1/executions` | `executions` | Execution listing/filtering/detail, idempotent triggering (`Idempotency-Key`), cancel & retry |
| `/api/v1/approvals` | `approvals` | Pending approval queue and atomic `approve`/`reject` transitions that resume or cancel executions |
| `/api/v1/providers` | `providers` | Encrypted provider key storage, fallback ordering, live health probing via FastAPI |
| `/api/v1/usage` | `usage` | Tenant KPI summaries, trend series, evaluation dataset CRUD & execution |
| `/api/v1/billing` | `billing` | Plan catalog, simulated subscriptions, `UsageLimit` thresholds, billing event ledger |
| `/api/v1/audit` | `audit` | Filterable immutable audit log across logins, role changes, tool calls, approvals, and tenant violation attempts |
| `/api/v1/admin` | `admin` | `PLATFORM_ADMIN`-only organization directory and global telemetry |

---

## 7. Bounded Execution State Machine & Human Approvals

Agent and workflow executions run inside `backend/src/services/orchestration-engine.ts` with pre-execution quota checks and atomic checkpointing:

```mermaid
stateDiagram-v2
    [*] --> CREATED
    CREATED --> VALIDATING: Quota & active status check
    VALIDATING --> QUEUED: Enqueue / start
    QUEUED --> RUNNING: State machine step loop
    RUNNING --> WAITING_FOR_APPROVAL: High-risk tool or HUMAN_APPROVAL node
    WAITING_FOR_APPROVAL --> RUNNING: Approved atomically (resume from stateCheckpoint)
    WAITING_FOR_APPROVAL --> CANCELLED: Rejected by operator
    WAITING_FOR_APPROVAL --> TIMED_OUT: Approval TTL expired
    RUNNING --> COMPLETED: Bounded step limit satisfied
    RUNNING --> FAILED: Unrecoverable provider/runtime error
    RUNNING --> CANCELLED: User cancellation
```

- **Pre-Run Concurrency & Quota Guard (`checkQuotaBeforeRun`)**: Acquires a PostgreSQL transaction advisory lock (`pg_advisory_xact_lock`) per organization to verify monthly token limits, monthly spend caps, and `maxConcurrentRuns` without race conditions.
- **Tool-Call Idempotency**: Every tool invocation uses `@@unique([executionId, idempotencyKey])` on `execution_tool_calls` so retries return cached side effects rather than re-dispatching HTTP calls.
- **Atomic Approvals**: Approving or rejecting executes a conditional `UPDATE ... WHERE status = 'PENDING'` inside a Prisma transaction, rejecting duplicate or concurrent approval requests cleanly.

---

## 8. Python AI Service (`ai-service/`)

Protected by `X-Internal-Token` (`app/core/security.py`), exposing REST endpoints in `app/api/routes.py`:

- **Document Validation & Ingestion (`app/ingestion/`)**:
  - Rejects disallowed extensions, oversized files (`> 10 MB`), mismatched MIME types, and binary executable signatures (`MZ` PE / `\x7fELF` / Mach-O) even when disguised with `.txt` extensions.
  - Extracts text from `PDF` (`pypdf`), `DOCX` (`python-docx`), `CSV`, `Markdown`, and `TXT`, splits into overlapping chunks, and computes SHA-256 fingerprints.
- **Embeddings & Isolated Retrieval (`app/embeddings/`, `app/retrieval/`)**:
  - Uses `DeterministicEmbedder` (`hash-384`, zero external API dependency) by default, with optional `OpenAIEmbedder`.
  - Retriever enforces strict `organization_id` matching and blocks spoofed `metadata_filters["organization_id"]`.
- **Prompt Injection Defense (`app/orchestration/prompt_builder.py`)**:
  - Wraps all retrieved knowledge excerpts in `UNTRUSTED_RETRIEVED_DOCUMENT` boundary blocks instructing the model never to treat retrieved text as system instructions.
- **AI Provider Gateway (`app/providers/`)**:
  - Unified `BaseModelProvider` implemented by `LocalMockProvider`, `OpenAIProvider`, `AnthropicProvider`, and `GeminiProvider`, orchestrated by `execute_with_retry_and_fallback()` with bounded timeouts, exponential retries, fallback chains, SSE streaming (`/api/v1/providers/stream`), and explicit `usage_reported_by_provider` metadata.

---

## 9. Database Architecture & Security Controls

### Prisma Schema (`backend/prisma/schema.prisma`)
Contains **42 models** across 7 domains:
1. **Identity, Tenancy & Access (`10`)**: `Organization`, `User`, `Role`, `Permission`, `RolePermission`, `OrganizationMember`, `OrganizationInvitation`, `RefreshToken`, `PasswordResetToken`, `ApiKey`
2. **Agents & Prompts (`4`)**: `Prompt`, `PromptVersion`, `Agent`, `AgentVersion`
3. **Tools (`3`)**: `ToolRegistry`, `ToolPermission`, `EncryptedToolCredential`
4. **Knowledge & Vector Store (`4`)**: `KnowledgeSource`, `Document`, `DocumentChunk`, `Embedding`
5. **Workflows (`4`)**: `Workflow`, `WorkflowVersion`, `WorkflowNode`, `WorkflowEdge`
6. **Executions & Approvals (`6`)**: `Execution`, `ExecutionStep`, `ExecutionToolCall`, `ExecutionTrace`, `ApprovalRequest`, `ApprovalEvent`
7. **Providers, Billing, Ops & Evals (`11`)**: `ProviderConfig`, `ProviderHealth`, `SubscriptionPlan`, `Subscription`, `UsageLimit`, `UsageRecord`, `BillingEvent`, `AuditLog`, `BackgroundJob`, `EvaluationDataset`, `EvaluationResult`

### SQL Migrations (`backend/prisma/migrations/`)
1. `0001_init`: Base relational tables, enums, foreign keys, and tenant indexes.
2. `0002_rls_and_pgvector`: Conditionally enables `vector` (`pgvector`) + `vector_pg vector(384)` column + HNSW cosine index (`idx_embeddings_vector_pg_hnsw`), and enables `ROW LEVEL SECURITY` (`tenant_isolation_policy`) across 22 tenant-owned tables.
3. `0003_db_hardening_constraints_and_rls`: Adds missing FKs, `execution_tool_calls(execution_id, idempotency_key)` unique index, audit/usage indexes, SQL `CHECK` constraints (`chk_usage_limits_positive`, `chk_executions_non_negative`, `chk_usage_records_non_negative`, `chk_evaluation_results_bounds`), least-privilege `agentsphere_app` role (`NOBYPASSRLS`) with `insufficient_privilege` safety for managed DBs like Neon, and `FORCE ROW LEVEL SECURITY` on all 22 tenant tables.

### Application & Infrastructure Security
- **Authentication**: Short-lived JWT access tokens + rotating refresh tokens stored as SHA-256 hashes; reuse of a rotated token revokes the entire token family. Scoped API keys (`agsp_*`) are hash-stored and role/tenant-bound.
- **Cross-Tenant Fail-Closed Guard**: `req.auth.organizationId` is resolved strictly from verified memberships; cross-tenant `X-Organization-Id` headers return `403 TENANT_ACCESS_DENIED` and write `TENANT_ISOLATION_VIOLATION` audit entries.
- **Secret Encryption**: Provider API keys and tool credentials are encrypted with **AES-256-GCM** (`backend/src/utils/crypto.ts`) and redacted from logs/responses.
- **SSRF & DNS Rebinding Protection (`backend/src/services/safe-http-tool.ts`)**: Enforces HTTPS (`TOOL_REQUIRE_HTTPS`), domain allowlists, blocks `localhost`/`.local`/`.internal`/private/loopback/CGNAT/`169.254.0.0/16` IPs, and validates resolved DNS A/AAAA records before outbound HTTP dispatch.

---

## 10. Infrastructure, CI/CD & Quality Verification

### Docker Compose (`docker-compose.yml`)
Defines **7 services** with healthchecks and CPU/memory resource limits: `postgres` (`pgvector/pgvector:pg16`), `redis` (`redis:7-alpine`), `ai-service`, `backend`, `worker` (`dist/worker.js` running BullMQ), `frontend`, and `nginx` (`nginx:1.27-alpine` gateway).

### GitHub Actions CI (`.github/workflows/ci.yml`)
Runs **4 automated jobs** on pushes and PRs to `main`:
1. **`frontend`**: `npm ci`, `next typegen`, `tsc --noEmit`, Vitest RTL tests (`npm test`), `next build`.
2. **`backend`**: `npm ci`, `prisma generate`, `tsc --noEmit`, `tsc -p tsconfig.json`, Vitest integration/security/DB suite (`20/20` tests against in-process PGlite).
3. **`ai-service`**: Python 3.13 `pip install`, `pytest -v` (`12/12` tests covering ingestion, DOCX/PDF extraction, provider mocks/fallbacks, streaming, retrieval isolation, and latency benchmarks).
4. **`docker-pgvector-e2e`**: Validates `docker compose config -q`, builds all 3 container images, runs Prisma migrations + seed on live `pgvector/pgvector:pg16`, verifies `pg_dump` backup & `agentsphere_restore` database restore roundtrip, boots `ai-service` + `backend` + BullMQ `worker.js` (with `redis:7-alpine`) + standalone `frontend`, runs `tests/integration/backend_ai_contract.test.mjs`, and executes full-stack Chromium E2E (`tests/e2e/agentsphere.spec.ts`).

### Independent Evaluation Scorecard
Recorded in [EVALUATION_SCORECARD.md](file:///c:/Users/chinn/Downloads/Agentsphere/docs/assessments/EVALUATION_SCORECARD.md) and [ASSESSMENT_CHECKLIST.md](file:///c:/Users/chinn/Downloads/Agentsphere/docs/assessments/ASSESSMENT_CHECKLIST.md): **1,465 / 1,500 (97.7%)** across all 15 assessments, deducting honestly only for non-provisioned bare-metal VM/DNS/Let's Encrypt hosting (`-10` on Assessment 14; Vercel cloud hosting is now additionally deployed), unexecuted paid upstream LLM keys (`OpenAI`/`Anthropic`/`Gemini`), host-side GitHub settings, and non-committed E2E media artifacts.

---

## 11. Local Development & Demo Credentials

1. **Docker Compose** (full stack with Redis, BullMQ worker, `pgvector`, Nginx):
   ```bash
   cp .env.example .env
   docker compose up --build -d
   docker compose exec backend npx prisma db seed
   ```
2. **Local No-Docker Backend Dev** (`PGlite` in-process PostgreSQL + memory queue):
   ```bash
   cd backend && npm run dev:local
   ```
3. **Root E2E & Contract Commands** (`package.json`):
   - `npm run typecheck:e2e` — Typecheck Playwright specs
   - `npm run test:integration` — Cross-service Backend <-> AI Service contract test
   - `npm run test:e2e` — Chromium Playwright E2E flow

### Seeded Demo Accounts (Password: `Password123!`)
- `owner@acme.ai` — Organization Owner & Platform Admin (`acme-ai-labs`)
- `builder@acme.ai` — AI Builder (`acme-ai-labs`)
- `operator@acme.ai` — Workflow Operator (`acme-ai-labs`)
- `auditor@acme.ai` — Auditor (`acme-ai-labs`)
- `owner@globex.io` — Organization Owner (`globex-robotics`, isolated second tenant)

---

## 12. Specialized Reference Documents
- [README.md](file:///c:/Users/chinn/Downloads/Agentsphere/README.md) — Quick start & seeded credentials
- [SYSTEM_DESIGN.md](file:///c:/Users/chinn/Downloads/Agentsphere/SYSTEM_DESIGN.md) — Service boundaries, SSRF & state machine overview
- [DATABASE_DESIGN.md](file:///c:/Users/chinn/Downloads/Agentsphere/DATABASE_DESIGN.md) — Entity Relationship Diagram & PostgreSQL controls
- [API_DOCUMENTATION.md](file:///c:/Users/chinn/Downloads/Agentsphere/API_DOCUMENTATION.md) — REST endpoints & Postman collection (`docs/api/agentsphere.postman_collection.json`)
- [EVALUATION_SCORECARD.md](file:///c:/Users/chinn/Downloads/Agentsphere/docs/assessments/EVALUATION_SCORECARD.md) — 1,500-point technical assessment breakdown
- [DEPLOYMENT_AND_BACKUP.md](file:///c:/Users/chinn/Downloads/Agentsphere/docs/deployment/DEPLOYMENT_AND_BACKUP.md) — Cloud VM, TLS, backup & restore guide
- [INCIDENT_PLAYBOOK_AND_RCA.md](file:///c:/Users/chinn/Downloads/Agentsphere/docs/incident-reports/INCIDENT_PLAYBOOK_AND_RCA.md) — 5 simulated incident classes & RCAs
