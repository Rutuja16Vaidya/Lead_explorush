import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const dataDir = path.resolve('data');
fs.mkdirSync(dataDir, { recursive: true });

export const db = new DatabaseSync(path.join(dataDir, 'explorush.sqlite'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS datasets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, file_name TEXT, row_count INTEGER DEFAULT 0,
  imported_count INTEGER DEFAULT 0, duplicate_count INTEGER DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS import_jobs (
  id TEXT PRIMARY KEY, file_name TEXT NOT NULL, headers_json TEXT NOT NULL, rows_json TEXT NOT NULL,
  mapping_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'preview', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY, dataset_id TEXT REFERENCES datasets(id), source_record_id TEXT,
  business_name TEXT NOT NULL, category TEXT, subcategory TEXT, country TEXT, state TEXT,
  district TEXT, city TEXT, locality TEXT, pincode TEXT, full_address TEXT, website_url TEXT,
  email TEXT, phone TEXT, social_urls_json TEXT DEFAULT '[]', maps_url TEXT, source TEXT,
  source_confidence REAL DEFAULT 0, explorush_opportunity_score REAL DEFAULT 0,
  website_status TEXT DEFAULT 'missing', email_status TEXT DEFAULT 'missing', phone_status TEXT DEFAULT 'missing',
  verification_status TEXT DEFAULT 'needs_verification', lead_status TEXT DEFAULT 'new',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leads_region ON leads(country, state, district, city);
CREATE INDEX IF NOT EXISTS idx_leads_category ON leads(category);
CREATE INDEX IF NOT EXISTS idx_leads_scores ON leads(explorush_opportunity_score, source_confidence);
CREATE UNIQUE INDEX IF NOT EXISTS idx_leads_source_record ON leads(dataset_id, source_record_id) WHERE source_record_id IS NOT NULL AND source_record_id <> '';
CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id), title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
  objective TEXT, analysis_json TEXT, proposal_json TEXT, content_json TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_campaigns_lead ON campaigns(lead_id);
CREATE TABLE IF NOT EXISTS generated_emails (
  id TEXT PRIMARY KEY, campaign_id TEXT REFERENCES campaigns(id), lead_id TEXT NOT NULL REFERENCES leads(id),
  recipient_email TEXT, subject TEXT, body TEXT, status TEXT NOT NULL DEFAULT 'draft', provider_id TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS email_events (
  id TEXT PRIMARY KEY, generated_email_id TEXT NOT NULL REFERENCES generated_emails(id), event_type TEXT NOT NULL,
  provider_event_id TEXT, payload_json TEXT DEFAULT '{}', occurred_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lead_notes (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id), body TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS lead_activity (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id), activity_type TEXT NOT NULL,
  detail_json TEXT DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS filter_presets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, filters_json TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS process_runs (
  id TEXT PRIMARY KEY, process_type TEXT NOT NULL, process_name TEXT NOT NULL,
  process_category TEXT NOT NULL DEFAULT 'automation', status TEXT NOT NULL DEFAULT 'Queued',
  started_at TEXT NOT NULL, completed_at TEXT, duration_ms INTEGER DEFAULT 0,
  initiated_by TEXT NOT NULL DEFAULT 'system', input_config_json TEXT NOT NULL DEFAULT '{}',
  output_summary_json TEXT NOT NULL DEFAULT '{}', parent_process_id TEXT REFERENCES process_runs(id),
  retry_of_process_id TEXT REFERENCES process_runs(id), total_records INTEGER DEFAULT 0,
  processed_records INTEGER DEFAULT 0, success_records INTEGER DEFAULT 0, failed_records INTEGER DEFAULT 0,
  skipped_records INTEGER DEFAULT 0, duplicate_records INTEGER DEFAULT 0, new_records INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_process_runs_status ON process_runs(status);
CREATE INDEX IF NOT EXISTS idx_process_runs_started ON process_runs(started_at);
CREATE INDEX IF NOT EXISTS idx_process_runs_type ON process_runs(process_type);
CREATE TABLE IF NOT EXISTS process_reports (
  id TEXT PRIMARY KEY, process_run_id TEXT NOT NULL UNIQUE REFERENCES process_runs(id) ON DELETE CASCADE,
  report_id TEXT NOT NULL UNIQUE, final_status TEXT NOT NULL, summary_json TEXT NOT NULL DEFAULT '{}',
  immutable_at TEXT, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_process_reports_report_id ON process_reports(report_id);
CREATE TABLE IF NOT EXISTS process_stages (
  id TEXT PRIMARY KEY, process_run_id TEXT NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, stage_key TEXT NOT NULL, sequence INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Pending', started_at TEXT, completed_at TEXT, duration_ms INTEGER DEFAULT 0,
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_process_stages_run ON process_stages(process_run_id, sequence);
CREATE TABLE IF NOT EXISTS process_events (
  id TEXT PRIMARY KEY, process_run_id TEXT NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  process_stage_id TEXT REFERENCES process_stages(id) ON DELETE SET NULL, occurred_at TEXT NOT NULL,
  stage TEXT NOT NULL, action TEXT NOT NULL, result TEXT NOT NULL DEFAULT 'info',
  error_message TEXT, retry_attempt INTEGER DEFAULT 0, business_id TEXT, record_id TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_process_events_run ON process_events(process_run_id, occurred_at);
CREATE TABLE IF NOT EXISTS process_record_results (
  id TEXT PRIMARY KEY, process_run_id TEXT NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  business_id TEXT, record_id TEXT, status TEXT NOT NULL, stage TEXT, error_message TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_process_record_results_run ON process_record_results(process_run_id, status);
CREATE TABLE IF NOT EXISTS process_errors (
  id TEXT PRIMARY KEY, process_run_id TEXT NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  process_stage_id TEXT REFERENCES process_stages(id) ON DELETE SET NULL, occurred_at TEXT NOT NULL,
  message TEXT NOT NULL, retry_attempt INTEGER DEFAULT 0, business_id TEXT, record_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS idx_process_errors_run ON process_errors(process_run_id, occurred_at);
CREATE TABLE IF NOT EXISTS process_artifacts (
  id TEXT PRIMARY KEY, process_run_id TEXT NOT NULL REFERENCES process_runs(id) ON DELETE CASCADE,
  artifact_type TEXT NOT NULL, file_name TEXT NOT NULL, mime_type TEXT, storage_key TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS automation_jobs (
  id TEXT PRIMARY KEY, job_type TEXT NOT NULL, payload_json TEXT NOT NULL DEFAULT '{}',
  process_run_id TEXT REFERENCES process_runs(id) ON DELETE SET NULL, status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 3, available_at TEXT NOT NULL,
  locked_at TEXT, started_at TEXT, completed_at TEXT, last_error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_automation_jobs_status ON automation_jobs(status, available_at);
CREATE TABLE IF NOT EXISTS business_websites (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE, url TEXT NOT NULL,
  canonical_url TEXT, accessibility_status TEXT NOT NULL DEFAULT 'unknown', http_status INTEGER,
  robots_allowed INTEGER, last_crawled_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS crawled_pages (
  id TEXT PRIMARY KEY, website_id TEXT NOT NULL REFERENCES business_websites(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, url TEXT NOT NULL, status_code INTEGER,
  title TEXT, content_text TEXT NOT NULL DEFAULT '', emails_json TEXT NOT NULL DEFAULT '[]',
  phones_json TEXT NOT NULL DEFAULT '[]', links_json TEXT NOT NULL DEFAULT '[]', fetched_at TEXT NOT NULL,
  UNIQUE(website_id, url)
);
CREATE INDEX IF NOT EXISTS idx_crawled_pages_lead ON crawled_pages(lead_id, fetched_at);
CREATE TABLE IF NOT EXISTS website_audits (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed', summary_json TEXT NOT NULL DEFAULT '{}',
  data_confidence_score REAL DEFAULT 0, opportunity_score REAL DEFAULT 0, created_at TEXT NOT NULL,
  UNIQUE(lead_id, version)
);
CREATE TABLE IF NOT EXISTS audit_findings (
  id TEXT PRIMARY KEY, audit_id TEXT NOT NULL REFERENCES website_audits(id) ON DELETE CASCADE,
  title TEXT NOT NULL, description TEXT NOT NULL, evidence TEXT, affected_page TEXT, severity TEXT,
  suggested_improvement TEXT, recommended_service TEXT, verification_status TEXT NOT NULL DEFAULT 'unverified', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS business_intelligence (
  id TEXT PRIMARY KEY, lead_id TEXT NOT NULL UNIQUE REFERENCES leads(id) ON DELETE CASCADE,
  primary_domain TEXT, secondary_domains_json TEXT NOT NULL DEFAULT '[]', subdomain TEXT,
  classification_confidence REAL DEFAULT 0, classification_explanation TEXT,
  data_confidence_score REAL DEFAULT 0, opportunity_score REAL DEFAULT 0,
  score_breakdown_json TEXT NOT NULL DEFAULT '{}', assessed_at TEXT, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS campaign_businesses (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE, created_at TEXT NOT NULL,
  PRIMARY KEY(campaign_id, lead_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_businesses_lead ON campaign_businesses(lead_id);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, display_name TEXT,
  role TEXT NOT NULL DEFAULT 'viewer', status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_expiry ON auth_sessions(expires_at);
CREATE TABLE IF NOT EXISTS email_accounts (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, email TEXT, access_token_encrypted TEXT,
  refresh_token_encrypted TEXT, expires_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS suppression_records (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, reason TEXT, source TEXT, created_at TEXT NOT NULL
);
`);

export const id = () => crypto.randomUUID();
export const now = () => new Date().toISOString();
export const json = (value, fallback = {}) => {
  try { return value ? JSON.parse(value) : fallback; } catch { return fallback; }
};
export const safeJson = (value) => JSON.stringify(value ?? {});

export function presentLead(row) {
  if (!row) return null;
  return {
    ...row,
    businessName: row.business_name,
    subcategory: row.subcategory,
    country: row.country,
    state: row.state,
    district: row.district,
    city: row.city,
    locality: row.locality,
    pincode: row.pincode,
    fullAddress: row.full_address,
    websiteUrl: row.website_url,
    email: row.email,
    phone: row.phone,
    mapsUrl: row.maps_url,
    source: row.source,
    socialUrls: json(row.social_urls_json, []),
    sourceConfidence: row.source_confidence,
    explorushOpportunityScore: row.explorush_opportunity_score,
    websiteStatus: row.website_status,
    emailStatus: row.email_status,
    phoneStatus: row.phone_status,
    verificationStatus: row.verification_status,
    leadStatus: row.lead_status,
    datasetId: row.dataset_id,
    sourceRecordId: row.source_record_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export function presentCampaign(row) {
  if (!row) return null;
  return { ...row, analysis: json(row.analysis_json), proposal: json(row.proposal_json), content: json(row.content_json), createdAt: row.created_at, updatedAt: row.updated_at };
}
