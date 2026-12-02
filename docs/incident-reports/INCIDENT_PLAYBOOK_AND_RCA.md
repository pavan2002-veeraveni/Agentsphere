# AI Incident Simulation Playbook & RCA Reports (Assessment 15)

## Incident 1: Token-Cost Spike
- **Symptom**: Organization monthly token consumption and estimated USD spend surged abnormally during automated batch runs.
- **Root Cause**: Unbounded agent invocations without pre-flight quota gates.
- **Resolution & Prevention**:
  - `checkQuotaBeforeRun()` in `backend/src/services/orchestration-engine.ts` checks `usage_limits.monthly_token_limit` and `monthly_spend_cap_usd` before moving an execution to `RUNNING`.
  - Exceeding limits fails closed (`TOKEN_QUOTA_EXCEEDED` / `SPEND_CAP_EXCEEDED`).
  - **Regression Test**: `backend/tests/safety-and-reliability.test.ts`.

## Incident 2: Runaway Agent Loop
- **Symptom**: An agent repeatedly triggered tool steps without converging.
- **Root Cause**: Unrestricted `while (true)` orchestration loop without step or wall-clock bounds.
- **Resolution & Prevention**:
  - Replaced free loops with a bounded state machine (`maxSteps`, `maxRetries`, 120s `deadlineMs` -> `TIMED_OUT`, and `POST /api/v1/executions/:id/cancel`).
  - **Regression Test**: `backend/tests/safety-and-reliability.test.ts` (cancellation + `MAX_RETRIES_EXCEEDED`).

## Incident 3: AI Provider Outage
- **Symptom**: Upstream OpenAI endpoint returned `503` / timeout errors, causing unhandled 500 crashes.
- **Root Cause**: Missing retry backoff, fallback routing, and error normalization.
- **Resolution & Prevention**:
  - `ai-service/app/providers/registry.py` (`execute_with_retry_and_fallback`) retries transient failures, routes to `fallback_provider` when configured, and reports `UNCONFIGURED`/`UNAVAILABLE` explicitly.
  - Backend catches provider failures, marks execution `FAILED`, records redacted trace, and never leaks stack traces.
  - **Regression Tests**: `ai-service/tests/test_providers.py`, `backend/tests/safety-and-reliability.test.ts`.

## Incident 4: Cross-Tenant Retrieval Attempt
- **Symptom**: Tenant B attempted to retrieve Tenant A knowledge chunks by supplying Tenant A's `knowledgeSourceId` and `metadata_filters.organization_id`.
- **Root Cause**: Relying solely on caller-supplied filter parameters.
- **Resolution & Prevention**:
  - `knowledge.routes.ts` and `orchestration-engine.ts` scope Prisma queries strictly by `req.auth.organizationId` + PostgreSQL RLS (`0002_rls_and_pgvector/migration.sql`).
  - `ai-service/app/retrieval/retriever.py` ignores `metadata_filters.organization_id` and enforces tenant parity.
  - **Regression Tests**: `ai-service/tests/test_retrieval_isolation.py`, `backend/tests/security-and-isolation.test.ts`.

## Incident 5: Unauthorized / Unsafe Tool Execution
- **Symptom**: Prompt injection inside a retrieved document attempted to coerce the LLM into invoking an unpermitted or internal-network HTTP tool (`169.254.169.254`).
- **Root Cause**: Treating retrieved text as trusted instructions and missing SSRF/tool policy checks.
- **Resolution & Prevention**:
  - Retrieved chunks are wrapped in `UNTRUSTED_RETRIEVED_DOCUMENT` tags.
  - `orchestration-engine.ts` verifies tool membership in `agent.allowedToolIds`, enforces `approvalPolicy` (`WAITING_FOR_APPROVAL`), and `safe-http-tool.ts` blocks HTTP, private/metadata IPs, DNS rebinding, and non-allowlisted domains.
  - **Regression Tests**: `backend/tests/security-and-isolation.test.ts`, `backend/tests/safety-and-reliability.test.ts`.
