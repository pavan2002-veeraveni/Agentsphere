-- ============================================================================
-- AgentSphere Migration 0003:
-- Foreign keys, idempotency unique index, query indexes, SQL CHECK constraints,
-- and FORCE ROW LEVEL SECURITY across tenant-owned tables.
-- ============================================================================

-- 1. Missing foreign keys & indexes
ALTER TABLE "prompt_versions"
  ADD CONSTRAINT "prompt_versions_created_by_id_fkey"
  FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "evaluation_results"
  ADD CONSTRAINT "evaluation_results_agent_id_fkey"
  FOREIGN KEY ("agent_id") REFERENCES "agents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX IF NOT EXISTS "execution_tool_calls_execution_id_idempotency_key_key"
  ON "execution_tool_calls"("execution_id", "idempotency_key");

CREATE INDEX IF NOT EXISTS "execution_tool_calls_tool_id_created_at_idx"
  ON "execution_tool_calls"("tool_id", "created_at");

CREATE INDEX IF NOT EXISTS "usage_records_organization_id_execution_id_idx"
  ON "usage_records"("organization_id", "execution_id");

CREATE INDEX IF NOT EXISTS "audit_logs_organization_id_resource_type_created_at_idx"
  ON "audit_logs"("organization_id", "resource_type", "created_at");

-- 2. Integrity CHECK constraints (non-negative counters, valid bounds)
ALTER TABLE "usage_limits"
  ADD CONSTRAINT "chk_usage_limits_positive"
  CHECK ("monthly_token_limit" > 0 AND "monthly_spend_cap_usd" >= 0 AND "max_concurrent_runs" > 0 AND "alert_threshold_pct" BETWEEN 1 AND 100);

ALTER TABLE "executions"
  ADD CONSTRAINT "chk_executions_non_negative"
  CHECK ("max_steps" > 0 AND "max_retries" >= 0 AND "retry_count" >= 0 AND "prompt_tokens" >= 0 AND "completion_tokens" >= 0 AND "total_tokens" >= 0 AND "estimated_cost_usd" >= 0);

ALTER TABLE "usage_records"
  ADD CONSTRAINT "chk_usage_records_non_negative"
  CHECK ("prompt_tokens" >= 0 AND "completion_tokens" >= 0 AND "total_tokens" >= 0 AND "estimated_cost_usd" >= 0);

ALTER TABLE "evaluation_results"
  ADD CONSTRAINT "chk_evaluation_results_bounds"
  CHECK ("score" >= 0 AND "score" <= 1 AND "passed_cases" >= 0 AND "total_cases" >= 0);

-- 3. Create least-privilege non-superuser role for RLS enforcement & FORCE ROW LEVEL SECURITY
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'agentsphere_app') THEN
    CREATE ROLE agentsphere_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
  GRANT USAGE ON SCHEMA public TO agentsphere_app;
  GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO agentsphere_app;
  GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO agentsphere_app;
EXCEPTION
  WHEN insufficient_privilege THEN
    RAISE NOTICE 'Skipping agentsphere_app role setup due to managed Postgres privilege limits; FORCE ROW LEVEL SECURITY remains active.';
END $$;

DO $$
DECLARE
  tbl text;
  tenant_tables text[] := ARRAY[
    'organization_members',
    'organization_invitations',
    'api_keys',
    'prompts',
    'agents',
    'tool_registry',
    'tool_permissions',
    'encrypted_tool_credentials',
    'knowledge_sources',
    'documents',
    'document_chunks',
    'embeddings',
    'workflows',
    'executions',
    'approval_requests',
    'provider_configs',
    'subscriptions',
    'usage_limits',
    'usage_records',
    'billing_events',
    'evaluation_datasets',
    'evaluation_results'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
  END LOOP;
END $$;
