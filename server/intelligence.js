import { db, id, now, json, safeJson, presentLead } from './db.js';
import { classifyDomain, scoreOpportunity, FIXED_SCORE } from './utils.js';
import { generateStructured } from './ai.js';

const opportunityWeights = { websiteImprovement: 25, businessFit: 20, missingFunctionality: 15, usability: 15, contactability: 15, evidenceQuality: 10 };
const clamp = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

export function dataConfidence(lead, website = null, pages = []) {
  return FIXED_SCORE;
  /* Retained below as the original evidence-based scoring reference. */
  let score = 0;
  if (lead.business_name) score += 20;
  if (lead.category && lead.category !== 'Other') score += 10;
  if (lead.city || lead.state || lead.full_address) score += 10;
  if (lead.website_url) score += website?.accessibility_status === 'accessible' ? 20 : 8;
  if (lead.email || pages.some((page) => json(page.emails_json, []).length)) score += 15;
  if (lead.phone || pages.some((page) => json(page.phones_json, []).length)) score += 10;
  if (lead.source === 'OpenStreetMap') score += 10;
  if (pages.length) score += 5;
  return clamp(score);
}

export function opportunityScore(lead, audit = null, pages = []) {
  const content = pages.map((page) => page.content_text || '').join(' ').toLowerCase();
  const contactability = (lead.email ? 8 : 0) + (lead.phone ? 4 : 0) + (lead.website_url ? 3 : 0);
  const websiteImprovement = lead.website_url ? (audit?.findings?.length ? Math.min(25, 8 + audit.findings.length * 3) : 8) : 25;
  const fit = lead.category && lead.category !== 'Other' ? 16 : 8;
  const missingFunctionality = lead.website_url ? (/contact|inquiry|booking|cart|shop|service/.test(content) ? 8 : 15) : 15;
  const usability = lead.website_url ? (pages.length ? (content.length < 400 ? 13 : 8) : 15) : 15;
  const evidence = pages.length || lead.source === 'OpenStreetMap' ? 9 : 4;
  const breakdown = { websiteImprovement: clamp(websiteImprovement), businessFit: clamp(fit), missingFunctionality: clamp(missingFunctionality), usability: clamp(usability), contactability: clamp(contactability), evidenceQuality: clamp(evidence) };
  const weighted = Object.entries(breakdown).reduce((sum, [key, value]) => sum + (value / 25) * opportunityWeights[key], 0);
  return { score: FIXED_SCORE, breakdown, reasons: [lead.website_url ? 'Website evidence is available for review.' : 'The business has no website recorded and may need a digital presence.', lead.email || lead.phone ? 'At least one public contact channel is available.' : 'Contactability is limited in the stored data.'] };
}

export function classifyLead(lead, ai = null) {
  const raw = [lead.category, lead.subcategory, lead.business_name].filter(Boolean).join(' ');
  const primary = ai?.primaryDomain || classifyDomain(raw);
  return { primaryDomain: primary || 'Other', secondaryDomains: Array.isArray(ai?.secondaryDomains) ? ai.secondaryDomains.slice(0, 5) : [], subdomain: ai?.subdomain || lead.subcategory || null, confidence: clamp(ai?.confidence ?? (primary === 'Other' ? 45 : 72)), explanation: ai?.explanation || `Classified from the stored business category and name: ${raw || 'no classification evidence'}.` };
}

export async function classifyWithOllama(lead) {
  if ((process.env.AI_PROVIDER || '').toLowerCase() !== 'ollama') return null;
  try { return await generateStructured(`Classify this business using only the supplied facts. Do not invent facts. Business: ${JSON.stringify({ name: lead.business_name, category: lead.category, subcategory: lead.subcategory, address: lead.full_address, city: lead.city, state: lead.state })}`, '{"primaryDomain":"","secondaryDomains":[],"subdomain":"","confidence":0,"explanation":""}', 300); } catch { return null; }
}

export async function auditWithOllama(lead, pages) {
  if ((process.env.AI_PROVIDER || '').toLowerCase() !== 'ollama' || !pages.length) return null;
  const evidence = pages.map((page) => ({ url: page.url, title: page.title, content: String(page.content_text || '').slice(0, 5000) }));
  try { return await generateStructured(`You are an evidence-bound website analyst. Use only the supplied page content. Mark uncertain observations as unverified and never invent a flaw. Business facts: ${JSON.stringify({ name: lead.business_name, category: lead.category, website: lead.website_url })}. Pages: ${JSON.stringify(evidence)}`, '{"summary":"","findings":[{"title":"","description":"","evidence":"","affectedPage":"","severity":"low","suggestedImprovement":"","recommendedService":"","verificationStatus":"unverified"}]}', 1000); } catch { return null; }
}

export async function saveIntelligence(leadId, { website = null, pages = [], audit = null, classification = null } = {}) {
  const lead = db.prepare('SELECT * FROM leads WHERE id=?').get(leadId); if (!lead) throw new Error('Business not found.');
  const confidence = dataConfidence(lead, website, pages); const opportunity = opportunityScore(lead, audit, pages); const domain = classifyLead(lead, classification);
  const timestamp = now();
  db.prepare(`INSERT INTO business_intelligence (id,lead_id,primary_domain,secondary_domains_json,subdomain,classification_confidence,classification_explanation,data_confidence_score,opportunity_score,score_breakdown_json,assessed_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(lead_id) DO UPDATE SET primary_domain=excluded.primary_domain,secondary_domains_json=excluded.secondary_domains_json,subdomain=excluded.subdomain,classification_confidence=excluded.classification_confidence,classification_explanation=excluded.classification_explanation,data_confidence_score=excluded.data_confidence_score,opportunity_score=excluded.opportunity_score,score_breakdown_json=excluded.score_breakdown_json,assessed_at=excluded.assessed_at,updated_at=excluded.updated_at`).run(id(), leadId, domain.primaryDomain, safeJson(domain.secondaryDomains), domain.subdomain, domain.confidence, domain.explanation, confidence, opportunity.score, safeJson({ ...opportunity.breakdown, reasons: opportunity.reasons, weights: opportunityWeights }), timestamp, timestamp);
  db.prepare('UPDATE leads SET source_confidence=?, explorush_opportunity_score=?, category=?, updated_at=? WHERE id=?').run(confidence, opportunity.score, domain.primaryDomain, timestamp, leadId);
  return { lead: presentLead(db.prepare('SELECT * FROM leads WHERE id=?').get(leadId)), dataConfidenceScore: confidence, opportunityScore: opportunity.score, breakdown: opportunity.breakdown, reasons: opportunity.reasons, classification: domain };
}

export async function generateAudit(leadId, website, pages) {
  const lead = db.prepare('SELECT * FROM leads WHERE id=?').get(leadId); if (!lead) throw new Error('Business not found.');
  const ai = await auditWithOllama(lead, pages); const findings = Array.isArray(ai?.findings) ? ai.findings : [];
  if (!findings.length && !lead.website_url) findings.push({ title: 'No website recorded', description: 'No public website is stored for this business in the current dataset.', evidence: 'Business record has no website URL.', affectedPage: null, severity: 'medium', suggestedImprovement: 'Validate whether a website exists before outreach.', recommendedService: 'Website and Application Development', verificationStatus: 'confirmed' });
  const version = Number(db.prepare('SELECT COALESCE(MAX(version),0)+1 version FROM website_audits WHERE lead_id=?').get(leadId).version); const intelligence = await saveIntelligence(leadId, { website, pages, audit: { findings }, classification: pages.length ? await classifyWithOllama(lead) : null });
  const auditId = id(); const timestamp = now(); db.prepare('INSERT INTO website_audits (id,lead_id,version,status,summary_json,data_confidence_score,opportunity_score,created_at) VALUES (?,?,?,?,?,?,?,?)').run(auditId, leadId, version, 'completed', safeJson({ summary: ai?.summary || 'Evidence-based website audit generated from stored crawl pages.', pages: pages.length }), intelligence.dataConfidenceScore, intelligence.opportunityScore, timestamp);
  const insert = db.prepare('INSERT INTO audit_findings (id,audit_id,title,description,evidence,affected_page,severity,suggested_improvement,recommended_service,verification_status,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
  for (const finding of findings) insert.run(id(), auditId, String(finding.title || 'Observation'), String(finding.description || ''), finding.evidence || null, finding.affectedPage || null, finding.severity || 'low', finding.suggestedImprovement || null, finding.recommendedService || null, finding.verificationStatus || 'unverified', timestamp);
  return { auditId, version, ...intelligence, findingCount: findings.length };
}

export function backfillIntelligence(limit = 500) {
  const rows = db.prepare(`SELECT l.* FROM leads l LEFT JOIN business_intelligence bi ON bi.lead_id=l.id WHERE bi.id IS NULL LIMIT ?`).all(limit);
  for (const lead of rows) saveIntelligence(lead.id);
  return rows.length;
}
