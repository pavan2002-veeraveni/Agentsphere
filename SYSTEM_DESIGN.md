# SYSTEM_DESIGN.md — AgentSphere Architecture

## 1. Service Boundaries & Ownership

AgentSphere enforces a strict separation of responsibilities across four layers:

1. **Frontend (Next.js App Router)**: Presentation, routing, form validation (React Hook Form + Zod), theme management, visual workflow editing (React Flow), and role-aware navigation. Never holds provider secrets or enforces authoritative authorization.
2. **Core Backend (Express.js + TypeScript)**: Single source of truth for authentication, JWT/refresh-token rotation, scoped API keys, RBAC, tenant resolution, agent/prompt/workflow/tool/billing state, bounded execution orchestration, human approval gates, and audit logging.
3. **Python AI Service (FastAPI)**: Stateless/bounded AI compute plane responsible for untrusted document parsing (PDF/DOCX/TXT/MD/CSV), chunking, embedding generation, cosine vector similarity scoring, and normalized AI provider gateway calls (with retries, timeouts, fallback, and honest usage reporting). Authenticated via `X-Internal-Token`.
4. **Data & Infrastructure (PostgreSQL + pgvector + Redis)**: PostgreSQL stores all authoritative relational state and vector embeddings; Redis powers caching and BullMQ background job queues.

## 2. Multi-Tenant Isolation Model

- **Application-Layer Enforcement**: Every request resolves `req.auth.organizationId` strictly from the authenticated user's active `OrganizationMember` record (or `ApiKey.organizationId`). Client-supplied `organizationId` fields in request bodies or headers are never trusted blindly; cross-tenant `X-Organization-Id` overrides fail closed with `403 TENANT_ACCESS_DENIED` and emit a `TENANT_ISOLATION_VIOLATION` audit log.
- **Database-Layer Defense in Depth**: `0002_rls_and_pgvector/migration.sql` enables PostgreSQL Row-Level Security (`ROW LEVEL SECURITY`) across all tenant-owned tables keyed by `app.current_organization_id` via `withTenantContext()`.
- **RAG Retrieval Isolation**: Knowledge retrieval queries filter `document_chunks` by `organization_id` in PostgreSQL before passing candidates to the FastAPI retriever, which independently verifies `organization_id` and blocks `metadata_filters.organization_id` spoofing. Retrieved snippets are wrapped in `UNTRUSTED_RETRIEVED_DOCUMENT` markers to prevent prompt injection.

## 3. Bounded Execution State Machine & Human Approvals

```
CREATED -> VALIDATING -> QUEUED -> RUNNING -> COMPLETED
                                      |
                                      +--> WAITING_FOR_APPROVAL -> (Approve) -> RUNNING -> COMPLETED
                                      |                         -> (Reject)  -> CANCELLED
                                      |                         -> (Expire)  -> TIMED_OUT
                                      +--> FAILED / CANCELLED / TIMED_OUT
```

- Quota checks (`usage_limits`) execute before every run.
- High-risk tool calls or `HUMAN_APPROVAL` workflow nodes atomically persist an `ApprovalRequest` + `stateCheckpoint` and pause the execution.
- Concurrent or duplicate approval attempts are prevented using an atomic conditional `UPDATE ... WHERE status = 'PENDING'` inside a database transaction.

## 4. Tool Sandbox & SSRF Defense

`backend/src/services/safe-http-tool.ts` validates every outbound tool URL at registration and execution time:
- Enforces HTTPS (`TOOL_REQUIRE_HTTPS=true`).
- Rejects `localhost`, `.local`, `.internal`, loopback, RFC1918 private networks, CGNAT, and `169.254.0.0/16` cloud metadata IPs.
- Performs DNS resolution prior to HTTP dispatch to block DNS-rebinding into private ranges.
- Enforces per-tool and global domain allowlists.
