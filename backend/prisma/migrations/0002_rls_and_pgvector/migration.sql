-- ============================================================================
-- AgentSphere Defense-in-Depth Migration: PostgreSQL Row-Level Security (RLS)
-- and pgvector extension + similarity index support.
-- ============================================================================

-- Enable pgvector when available (safe conditional block for environments with pgvector installed)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector') THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    ALTER TABLE embeddings ADD COLUMN IF NOT EXISTS vector_pg vector(384);
    CREATE INDEX IF NOT EXISTS idx_embeddings_vector_pg_hnsw
      ON embeddings USING hnsw (vector_pg vector_cosine_ops);
  END IF;
END $$;

-- Tenant context helper function: reads current_setting('app.current_organization_id', true)
CREATE OR REPLACE FUNCTION agentsphere_current_org_id() RETURNS uuid AS $$
DECLARE
  org_val text;
BEGIN
  org_val := current_setting('app.current_organization_id', true);
  IF org_val IS NULL OR org_val = '' THEN
    RETURN NULL;
  END IF;
  RETURN org_val::uuid;
END;
$$ LANGUAGE plpgsql STABLE;

-- Enable Row-Level Security on tenant-scoped tables.
-- Note: In PostgreSQL, table owners bypass RLS unless FORCE ROW LEVEL SECURITY is applied.
-- Policies ensure that when app.current_organization_id is set on a session/transaction,
-- only rows belonging to that organization are visible or modifiable.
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
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I
       USING (
         agentsphere_current_org_id() IS NULL
         OR organization_id = agentsphere_current_org_id()
       )
       WITH CHECK (
         agentsphere_current_org_id() IS NULL
         OR organization_id = agentsphere_current_org_id()
       )',
      tbl
    );
  END LOOP;
END $$;
