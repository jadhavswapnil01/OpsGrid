-- ═══════════════════════════════════════════════════════════════════════
-- OpsGrid PostgreSQL Schema
-- Run by docker-compose on first start via /docker-entrypoint-initdb.d/
-- ═══════════════════════════════════════════════════════════════════════

-- Enable UUID generation
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ── Tenants ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tenants (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(255) NOT NULL,
    industry    VARCHAR(100) NOT NULL,
    config      JSONB NOT NULL,
    active      BOOLEAN DEFAULT true,
    created_at  TIMESTAMPTZ DEFAULT now(),
    updated_at  TIMESTAMPTZ DEFAULT now()
);

-- ── Workflow Definitions ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workflow_definitions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name           VARCHAR(255) NOT NULL,
    industry       VARCHAR(100) NOT NULL,
    version        VARCHAR(20) NOT NULL DEFAULT '1.0.0',
    dag_definition JSONB NOT NULL,
    prompt_refs    JSONB,
    active         BOOLEAN DEFAULT true,
    created_at     TIMESTAMPTZ DEFAULT now()
);

-- ── Workflow Instances ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS workflow_instances (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id         UUID REFERENCES tenants(id) ON DELETE CASCADE,
    definition_id     UUID REFERENCES workflow_definitions(id),
    workflow_name     VARCHAR(255) NOT NULL,
    status            VARCHAR(50) NOT NULL DEFAULT 'pending',
    trigger_signal    JSONB NOT NULL,
    current_node      VARCHAR(100),
    context           JSONB DEFAULT '{}',
    started_at        TIMESTAMPTZ DEFAULT now(),
    completed_at      TIMESTAMPTZ,
    outcome           JSONB,
    error_log         TEXT,
    total_tokens_in   INTEGER DEFAULT 0,
    total_tokens_out  INTEGER DEFAULT 0,
    total_cost_usd    FLOAT DEFAULT 0.0,
    epi_artifact_path VARCHAR(500)
);

CREATE INDEX IF NOT EXISTS idx_workflow_instances_tenant ON workflow_instances(tenant_id);
CREATE INDEX IF NOT EXISTS idx_workflow_instances_status ON workflow_instances(status);
CREATE INDEX IF NOT EXISTS idx_workflow_instances_started ON workflow_instances(started_at DESC);

-- ── Agent Runs ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS agent_runs (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id     UUID REFERENCES workflow_instances(id) ON DELETE CASCADE,
    agent_type      VARCHAR(100) NOT NULL,
    node_id         VARCHAR(100) NOT NULL,
    input_data      JSONB NOT NULL,
    output_data     JSONB,
    confidence      FLOAT,
    reasoning_chain TEXT,
    tokens_in       INTEGER DEFAULT 0,
    tokens_out      INTEGER DEFAULT 0,
    cost_usd        FLOAT DEFAULT 0.0,
    model_used      VARCHAR(200),
    duration_ms     INTEGER,
    status          VARCHAR(50) DEFAULT 'pending',
    created_at      TIMESTAMPTZ DEFAULT now(),
    completed_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_instance ON agent_runs(instance_id);

-- ── Escalations ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS escalations (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id         UUID REFERENCES workflow_instances(id),
    tenant_id           UUID REFERENCES tenants(id),
    node_id             VARCHAR(100) NOT NULL,
    reason              TEXT NOT NULL,
    context_brief       TEXT NOT NULL,
    recommended_action  TEXT,
    options             JSONB DEFAULT '[]',
    status              VARCHAR(50) DEFAULT 'pending',
    decision            JSONB,
    decided_by          VARCHAR(255),
    decided_at          TIMESTAMPTZ,
    created_at          TIMESTAMPTZ DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_escalations_status ON escalations(status);
CREATE INDEX IF NOT EXISTS idx_escalations_tenant ON escalations(tenant_id);

-- ── Outcomes ─────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS outcomes (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id   UUID REFERENCES workflow_instances(id),
    tenant_id     UUID REFERENCES tenants(id),
    action_taken  VARCHAR(255) NOT NULL,
    action_detail JSONB,
    metric_name   VARCHAR(255),
    metric_value  FLOAT,
    measured_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ DEFAULT now()
);

-- ── Pattern Memory ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS pattern_memory (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID REFERENCES tenants(id) ON DELETE CASCADE,
    pattern_key  VARCHAR(255) NOT NULL,
    pattern_data JSONB NOT NULL,
    success_rate FLOAT,
    sample_size  INTEGER DEFAULT 1,
    last_updated TIMESTAMPTZ DEFAULT now(),
    UNIQUE(tenant_id, pattern_key)
);

CREATE INDEX IF NOT EXISTS idx_pattern_memory_tenant ON pattern_memory(tenant_id);
CREATE INDEX IF NOT EXISTS idx_pattern_memory_key ON pattern_memory(pattern_key);

-- ── Integration Credentials ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS integration_credentials (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id   UUID REFERENCES tenants(id) ON DELETE CASCADE,
    tool_name   VARCHAR(100) NOT NULL,
    credentials JSONB NOT NULL,
    expires_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ DEFAULT now(),
    UNIQUE(tenant_id, tool_name)
);

-- ── Triggers for updated_at ───────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_tenants_updated_at
    BEFORE UPDATE ON tenants
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();
