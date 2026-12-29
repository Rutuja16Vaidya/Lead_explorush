-- Explorush PostgreSQL migration foundation.
-- Apply with pgcrypto enabled. The SQLite baseline remains the local fallback;
-- these tables are deliberately relational and preserve the same process IDs.
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), email text NOT NULL UNIQUE,
  password_hash text NOT NULL, display_name text, role text NOT NULL DEFAULT 'viewer',
  status text NOT NULL DEFAULT 'active', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS businesses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_name text NOT NULL, category text,
  subcategory text, country text, state text, district text, city text, locality text,
  postal_code text, full_address text, website_url text, email text, phone text,
  source text, source_record_id text, source_confidence numeric(5,2) DEFAULT 0,
  opportunity_score numeric(5,2) DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS businesses_source_record_uidx ON businesses(source, source_record_id) WHERE source_record_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS process_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), process_type text NOT NULL, process_name text NOT NULL,
  process_category text NOT NULL, status text NOT NULL, started_at timestamptz NOT NULL,
  completed_at timestamptz, duration_ms bigint DEFAULT 0, initiated_by uuid REFERENCES users(id),
  input_config jsonb NOT NULL DEFAULT '{}', output_summary jsonb NOT NULL DEFAULT '{}',
  parent_process_id uuid REFERENCES process_runs(id), retry_of_process_id uuid REFERENCES process_runs(id),
  total_records integer DEFAULT 0, processed_records integer DEFAULT 0, success_records integer DEFAULT 0,
  failed_records integer DEFAULT 0, skipped_records integer DEFAULT 0, duplicate_records integer DEFAULT 0,
  new_records integer DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS process_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), process_run_id uuid NOT NULL UNIQUE REFERENCES process_runs(id),
  report_id text NOT NULL UNIQUE, final_status text NOT NULL, summary jsonb NOT NULL DEFAULT '{}',
  immutable_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS process_stages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), process_run_id uuid NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  name text NOT NULL, stage_key text NOT NULL, sequence integer NOT NULL, status text NOT NULL,
  started_at timestamptz, completed_at timestamptz, duration_ms bigint DEFAULT 0, detail jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS process_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), process_run_id uuid NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  process_stage_id uuid REFERENCES process_stages(id), occurred_at timestamptz NOT NULL DEFAULT now(),
  stage text NOT NULL, action text NOT NULL, result text NOT NULL, error_message text,
  retry_attempt integer DEFAULT 0, business_id uuid REFERENCES businesses(id), record_id text, metadata jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS process_record_results (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), process_run_id uuid NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  business_id uuid REFERENCES businesses(id), record_id text, status text NOT NULL, stage text,
  error_message text, detail jsonb NOT NULL DEFAULT '{}', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS process_errors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), process_run_id uuid NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  process_stage_id uuid REFERENCES process_stages(id), occurred_at timestamptz NOT NULL DEFAULT now(),
  message text NOT NULL, retry_attempt integer DEFAULT 0, business_id uuid REFERENCES businesses(id), record_id text, detail jsonb NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS automation_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), job_type text NOT NULL, payload jsonb NOT NULL DEFAULT '{}',
  process_run_id uuid REFERENCES process_runs(id), status text NOT NULL DEFAULT 'queued', attempts integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3, available_at timestamptz NOT NULL DEFAULT now(), locked_at timestamptz,
  started_at timestamptz, completed_at timestamptz, last_error text, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS business_websites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL UNIQUE REFERENCES businesses(id) ON DELETE CASCADE,
  url text NOT NULL, canonical_url text, accessibility_status text NOT NULL DEFAULT 'unknown', http_status integer,
  robots_allowed boolean, last_crawled_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS crawled_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), website_id uuid NOT NULL REFERENCES business_websites(id) ON DELETE CASCADE,
  business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE, url text NOT NULL, status_code integer,
  title text, content_text text NOT NULL DEFAULT '', emails jsonb NOT NULL DEFAULT '[]', phones jsonb NOT NULL DEFAULT '[]', links jsonb NOT NULL DEFAULT '[]', fetched_at timestamptz NOT NULL DEFAULT now(), UNIQUE(website_id,url)
);
CREATE TABLE IF NOT EXISTS website_audits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), business_id uuid NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  version integer NOT NULL, status text NOT NULL, summary jsonb NOT NULL DEFAULT '{}', data_confidence_score numeric(5,2) DEFAULT 0,
  opportunity_score numeric(5,2) DEFAULT 0, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(business_id,version)
);
CREATE TABLE IF NOT EXISTS audit_findings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), audit_id uuid NOT NULL REFERENCES website_audits(id) ON DELETE CASCADE,
  title text NOT NULL, description text NOT NULL, evidence text, affected_page text, severity text,
  suggested_improvement text, recommended_service text, verification_status text NOT NULL DEFAULT 'unverified', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS process_runs_status_idx ON process_runs(status);
CREATE INDEX IF NOT EXISTS process_runs_started_idx ON process_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS process_events_run_idx ON process_events(process_run_id, occurred_at);
CREATE INDEX IF NOT EXISTS crawled_pages_business_idx ON crawled_pages(business_id, fetched_at DESC);
