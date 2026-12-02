# DATABASE_DESIGN.md — AgentSphere PostgreSQL Schema

## Overview

AgentSphere uses a normalized PostgreSQL schema managed by Prisma (`backend/prisma/schema.prisma`) with two SQL migrations:
1. `0001_init/migration.sql`: Creates all 42 tables, enums, foreign keys, unique constraints, and tenant-scoped indexes.
2. `0002_rls_and_pgvector/migration.sql`: Conditionally enables the `pgvector` extension + HNSW cosine index on `embeddings`, and enables PostgreSQL Row-Level Security (`tenant_isolation_policy`) on all tenant-owned tables.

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
    organizations ||--o{ api_keys : issues

    organizations ||--o{ agents : owns
    agents ||--o{ agent_versions : versions
    organizations ||--o{ prompts : owns
    prompts ||--o{ prompt_versions : versions
    prompts ||--o{ agents : configures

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
    executions ||--o{ execution_steps : records
    executions ||--o{ execution_traces : traces
    executions ||--o{ execution_tool_calls : invokes
    executions ||--o{ approval_requests : pauses_for
    approval_requests ||--o{ approval_events : logs

    organizations ||--o{ provider_configs : configures
    provider_configs ||--o{ provider_health : monitors
    subscription_plans ||--o{ subscriptions : defines
    organizations ||--o{ subscriptions : subscribes
    organizations ||--|| usage_limits : enforces
    organizations ||--o{ usage_records : accounts
    organizations ||--o{ billing_events : logs
    organizations ||--o{ audit_logs : audits
    organizations ||--o{ background_jobs : queues
    organizations ||--o{ evaluation_datasets : evaluates
    evaluation_datasets ||--o{ evaluation_results : produces
```

## Security & Integrity Controls

- **Encrypted Secrets**: `encrypted_tool_credentials` and `provider_configs.encrypted_api_key` store AES-256-GCM ciphertext, IV, and authentication tag — never plaintext.
- **Soft Deletion**: `organizations`, `users`, `organization_members`, `agents`, `prompts`, `tool_registry`, `knowledge_sources`, `documents`, `workflows`, and `provider_configs` include `deleted_at`.
- **Idempotency**: `executions` enforces `@@unique([organizationId, idempotencyKey])`; `documents` enforces `@@unique([organizationId, sha256Hash])`.
