# Schema Design, Transactions & Concurrency Controls

1. **Multi-Record Atomicity**:
   - User registration + initial organization + owner membership + default provider + usage limits run inside `prisma.$transaction`.
   - Agent/Prompt/Workflow version creation & publishing update the parent pointer and version record atomically.
   - Document indexing deletes stale chunks and writes new chunks + embeddings inside a single transaction.
2. **Optimistic / Atomic Concurrency Controls**:
   - **Duplicate Executions**: Enforced at database level via `@@unique([organizationId, idempotencyKey])` on `executions`.
   - **Duplicate Document Uploads**: Enforced via `@@unique([organizationId, sha256Hash])` on `documents`.
   - **Concurrent Approval Race Conditions**: `approvals.routes.ts` executes an atomic conditional `updateMany({ where: { id, organizationId, status: 'PENDING' } })` inside a transaction; a second concurrent approver receives `409 APPROVAL_ALREADY_DECIDED`.
   - **Refresh Token Reuse**: Presenting a previously rotated refresh token revokes the entire `familyId` in `refresh_tokens`.
3. **Defense-in-Depth RLS**:
   - `0002_rls_and_pgvector/migration.sql` enables PostgreSQL Row-Level Security across 22 tenant-scoped tables using `current_setting('app.current_organization_id', true)`.
