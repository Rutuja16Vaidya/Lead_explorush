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
