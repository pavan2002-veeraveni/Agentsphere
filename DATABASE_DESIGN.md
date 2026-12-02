# DATABASE_DESIGN.md — AgentSphere PostgreSQL Schema & ER Diagram

## Overview

AgentSphere uses a normalized PostgreSQL schema (42 models) managed by Prisma (`backend/prisma/schema.prisma`) with three SQL migrations:
1. `0001_init/migration.sql`: Creates all 42 tables, enums, foreign keys, unique constraints, and tenant-scoped indexes.
2. `0002_rls_and_pgvector/migration.sql`: Conditionally enables the `pgvector` extension + HNSW cosine index on `embeddings`, and creates PostgreSQL Row-Level Security (`tenant_isolation_policy`) on all 22 tenant-owned tables.
3. `0003_db_hardening_constraints_and_rls/migration.sql`: Adds `prompt_versions.created_by_id` and `evaluation_results.agent_id` foreign keys, `execution_tool_calls(execution_id, idempotency_key)` unique index, query indexes, SQL `CHECK` constraints (`usage_limits`, `executions`, `usage_records`, `evaluation_results`), and `FORCE ROW LEVEL SECURITY` across all 22 tenant-owned tables.

## Entity Relationship Diagram

```mermaid
erDiagram
    organizations ||--o{ organization_members : has
    users ||--o{ organization_members : joins
    roles ||--o{ organization_members : assigns
    roles ||--o{ role_permissions : grants
    permissions ||--o{ role_permissions : defines
    users ||--o{ refresh_tokens : holds
    users ||--o{ password_reset_tokens : requests
    organizations ||--o{ organization_invitations : sends
    roles ||--o{ organization_invitations : assigns
    users ||--o{ organization_invitations : invites
    organizations ||--o{ api_keys : issues
    users ||--o{ api_keys : creates

    organizations ||--o{ prompts : owns
    prompts ||--o{ prompt_versions : versions
    users ||--o{ prompt_versions : authors
    organizations ||--o{ agents : owns
    agents ||--o{ agent_versions : versions
    prompts ||--o{ agents : configures
    prompt_versions ||--o{ agent_versions : snapshots
    provider_configs ||--o{ agents : backs

    organizations ||--o{ tool_registry : registers
    tool_registry ||--o{ tool_permissions : restricts
    tool_registry ||--o{ encrypted_tool_credentials : stores

    organizations ||--o{ knowledge_sources : owns
    knowledge_sources ||--o{ documents : contains
    documents ||--o{ document_chunks : splits
    document_chunks ||--|| embeddings : embeds

    organizations ||--o{ workflows : owns
    workflows ||--o{ workflow_versions : versions
    workflow_versions ||--o{ workflow_nodes : contains
    workflow_versions ||--o{ workflow_edges : connects

    organizations ||--o{ executions : runs
    agents ||--o{ executions : executes
    workflows ||--o{ executions : orchestrates
    users ||--o{ executions : triggers
    executions ||--o{ execution_steps : records
    executions ||--o{ execution_traces : traces
    executions ||--o{ execution_tool_calls : invokes
    tool_registry ||--o{ execution_tool_calls : called_by
    executions ||--o{ approval_requests : pauses_for
    users ||--o{ approval_requests : reviews
    approval_requests ||--o{ approval_events : logs
    users ||--o{ approval_events : records

    organizations ||--o{ provider_configs : configures
    provider_configs ||--o{ provider_health : monitors
    subscription_plans ||--o{ subscriptions : defines
    organizations ||--o{ subscriptions : subscribes
    organizations ||--|| usage_limits : enforces
    organizations ||--o{ usage_records : accounts
    executions ||--o{ usage_records : meters
    organizations ||--o{ billing_events : logs
    organizations ||--o{ audit_logs : audits
    users ||--o{ audit_logs : acts
    organizations ||--o{ background_jobs : queues
    organizations ||--o{ evaluation_datasets : evaluates
    evaluation_datasets ||--o{ evaluation_results : produces
    agents ||--o{ evaluation_results : benchmarked_in
```

## Security, Idempotency & Concurrency Controls

- **Idempotency**:
  - `executions`: `@@unique([organizationId, idempotencyKey])` prevents duplicate runs on client retries.
  - `execution_tool_calls`: `@@unique([executionId, idempotencyKey])` prevents duplicate side-effecting tool dispatches on worker retries.
  - `documents`: `@@unique([organizationId, sha256Hash])` prevents duplicate document ingestion per tenant.
- **Concurrency & Quota Enforcement**:
  - `checkQuotaBeforeRun()` acquires a transaction-scoped PostgreSQL advisory lock (`pg_advisory_xact_lock(hashtext(organizationId))`) inside `withTenantContext` before validating monthly token limits, spend caps, and `maxConcurrentRuns`.
  - `approval_requests` transitions use atomic conditional `updateMany({ where: { id, organizationId, status: 'PENDING' } })` inside a transaction so concurrent approvals cannot race.
- **Secret & Data Privacy**:
  - `encrypted_tool_credentials` and `provider_configs.encrypted_api_key` store AES-256-GCM ciphertext (`encryptedValue`, `iv`, `authTag`) and are excluded from all REST response projections.
  - `refresh_tokens`, `api_keys`, `organization_invitations`, and `password_reset_tokens` store SHA-256 hashes only.
  - `FORCE ROW LEVEL SECURITY` enforces tenant isolation at the PostgreSQL layer even for table-owner sessions when `app.current_organization_id` is set.
