import dns from 'node:dns/promises';
import { db, id, now, safeJson } from './db.js';
import { classifyDomain, normalized, scoreOpportunity, FIXED_SCORE } from './utils.js';
import { startStage, finishStage, logEvent, recordResult, recordError, finishProcessRun, setProcessRunStatus } from './process-tracker.js';
import { generateAudit } from './intelligence.js';

const OSM_AGENT = process.env.OSM_USER_AGENT || 'ExplorushLeadPlatform/1.0 (internal business intelligence)';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchJson(url, options = {}, attempts = 3) {
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try { const response = await fetch(url, { ...options, signal: AbortSignal.timeout(options.timeout || 45000) }); if (!response.ok) throw new Error(`HTTP ${response.status}`); return await response.json(); } catch (error) { lastError = error; if (attempt + 1 < attempts) await sleep(600 * (attempt + 1)); }
  }
  throw lastError;
}

function queryText(payload) { return [payload.customArea, payload.locality, payload.city, payload.district, payload.state, payload.country, payload.postalCode].filter(Boolean).join(', '); }

async function geocode(payload) {
  const query = queryText(payload); if (!query) throw new Error('Provide a country, state, city, locality, postal code, or custom area.');
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(query)}`;
  const rows = await fetchJson(url, { headers: { 'User-Agent': OSM_AGENT, Accept: 'application/json' } });
  if (!rows.length) throw new Error(`Nominatim could not resolve the selected region: ${query}`);
  const item = rows[0]; return { lat: Number(item.lat), lon: Number(item.lon), displayName: item.display_name, boundingBox: item.boundingbox };
}

function safeRegex(value) { return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function selectors(categories = []) {
  const text = categories.join(' ').toLowerCase();
  if (/restaurant|cafe|food|bakery|bar|catering/.test(text)) return ['nwr["amenity"~"restaurant|cafe|fast_food|bar"]', 'nwr["shop"="bakery"]', 'nwr["craft"="caterer"]'];
  if (/architect|interior|construction|builder|real estate/.test(text)) return ['nwr["office"~"architect|estate_agent|construction_company"]', 'nwr["craft"~"builder|carpenter"]'];
  if (/clinic|doctor|health|dental|medical/.test(text)) return ['nwr["amenity"~"clinic|doctors|dentist|hospital|pharmacy"]'];
  if (/hotel|resort|travel|hospitality/.test(text)) return ['nwr["tourism"~"hotel|guest_house|hostel|resort|travel_agency"]'];
  if (/shop|retail|clothing|furniture|electronics/.test(text)) return ['nwr["shop"]'];
  return ['nwr["name"]'];
}

async function overpass(region, payload) {
  const radius = Math.min(50000, Math.max(1000, Number(payload.radiusMeters || 15000)));
  const categoryList = Array.isArray(payload.categories) ? payload.categories.filter(Boolean) : [payload.category].filter(Boolean);
  const body = `[out:json][timeout:60];(${selectors(categoryList).map((selector) => `${selector}(around:${radius},${region.lat},${region.lon});`).join('')});out center tags;`;
  const endpoint = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter';
  return fetchJson(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': OSM_AGENT }, body: `data=${encodeURIComponent(body)}`, timeout: 75000 });
}

function tagsToLead(element, region) {
  const tags = element.tags || {}; const address = [tags['addr:housenumber'], tags['addr:street'], tags['addr:suburb'], tags['addr:city'], tags['addr:state'], tags['addr:postcode']].filter(Boolean).join(', ');
  const website = tags.website || tags['contact:website'] || null; const email = tags.email || tags['contact:email'] || null; const phone = tags.phone || tags['contact:phone'] || null; const categoryRaw = tags.amenity || tags.shop || tags.office || tags.craft || tags.tourism || 'Other';
  const lead = { businessName: tags.name || 'Unnamed OSM business', category: classifyDomain(categoryRaw), subcategory: categoryRaw, country: tags['addr:country'] || null, state: tags['addr:state'] || null, district: tags['addr:district'] || null, city: tags['addr:city'] || region.displayName?.split(',')[0] || null, locality: tags['addr:suburb'] || tags['addr:neighbourhood'] || null, pincode: tags['addr:postcode'] || null, fullAddress: address || region.displayName, websiteUrl: website, email, phone, mapsUrl: null, source: 'OpenStreetMap', sourceRecordId: `osm:${element.type}/${element.id}`, sourceConfidence: FIXED_SCORE, socialUrls: [] };
  lead.websiteStatus = website ? 'available' : 'missing'; lead.emailStatus = /\S+@\S+\.\S+/.test(email || '') ? 'available' : 'missing'; lead.phoneStatus = phone ? 'available' : 'missing'; lead.verificationStatus = 'needs_verification'; lead.leadStatus = 'new'; lead.explorushOpportunityScore = scoreOpportunity(lead); lead.osmTags = tags; lead.latitude = element.lat || element.center?.lat || null; lead.longitude = element.lon || element.center?.lon || null;
  return lead;
}

function saveBusiness(lead, datasetId, timestamp) {
  const existing = db.prepare('SELECT id FROM leads WHERE source_record_id=? LIMIT 1').get(lead.sourceRecordId);
  if (existing) return { id: existing.id, duplicate: true };
  const leadId = id(); db.prepare(`INSERT INTO leads (id,dataset_id,source_record_id,business_name,category,subcategory,country,state,district,city,locality,pincode,full_address,website_url,email,phone,social_urls_json,maps_url,source,source_confidence,explorush_opportunity_score,website_status,email_status,phone_status,verification_status,lead_status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(leadId, datasetId, lead.sourceRecordId, lead.businessName, lead.category, lead.subcategory, lead.country, lead.state, lead.district, lead.city, lead.locality, lead.pincode, lead.fullAddress, lead.websiteUrl, lead.email, lead.phone, safeJson(lead.socialUrls), lead.mapsUrl, lead.source, lead.sourceConfidence, lead.explorushOpportunityScore, lead.websiteStatus, lead.emailStatus, lead.phoneStatus, lead.verificationStatus, lead.leadStatus, timestamp, timestamp);
  return { id: leadId, duplicate: false };
}

export async function runOsmDiscovery(runId, payload) {
  setProcessRunStatus(runId, 'Running'); const timestamp = now();
  try {
    const geoStage = startStage(runId, 'Nominatim region resolution', 1, { query: queryText(payload) }); const region = await geocode(payload); finishStage(geoStage.id, runId, 'Completed', region);
    const extractionStage = startStage(runId, 'OpenStreetMap Overpass extraction', 2, { categories: payload.categories || [payload.category].filter(Boolean), radiusMeters: payload.radiusMeters || 15000 }); const response = await overpass(region, payload); const elements = Array.isArray(response.elements) ? response.elements : []; finishStage(extractionStage.id, runId, 'Completed', { discovered: elements.length });
    const datasetId = id(); db.prepare('INSERT INTO datasets (id,name,file_name,row_count,imported_count,duplicate_count,created_at) VALUES (?,?,?,?,?,?,?)').run(datasetId, payload.datasetName || `OSM discovery · ${region.displayName}`, null, elements.length, 0, 0, timestamp);
    const saveStage = startStage(runId, 'Business normalization and deduplication', 3); let imported = 0; let duplicates = 0;
    for (const element of elements) { const lead = tagsToLead(element, region); const saved = saveBusiness(lead, datasetId, timestamp); if (saved.duplicate) { duplicates += 1; recordResult(runId, { status: 'duplicate', businessId: saved.id, recordId: lead.sourceRecordId, stage: 'OSM extraction', detail: { businessName: lead.businessName } }); } else { imported += 1; recordResult(runId, { status: 'succeeded', businessId: saved.id, recordId: lead.sourceRecordId, stage: 'OSM extraction', detail: { businessName: lead.businessName, website: Boolean(lead.websiteUrl), email: Boolean(lead.email), phone: Boolean(lead.phone) } }); } }
    db.prepare('UPDATE datasets SET imported_count=?,duplicate_count=? WHERE id=?').run(imported, duplicates, datasetId); finishStage(saveStage.id, runId, 'Completed', { imported, duplicates }); finishProcessRun(runId, { summary: { totalRecords: elements.length, processedRecords: elements.length, successRecords: imported, duplicateRecords: duplicates, newRecords: imported, businessesDiscovered: elements.length, businessesWithWebsites: elements.filter((element) => element.tags?.website || element.tags?.['contact:website']).length } });
    return { datasetId, discovered: elements.length, imported, duplicates, region };
  } catch (error) { recordError(runId, { message: error.message }); finishProcessRun(runId, { status: 'Failed', error: error.message }); throw error; }
}

function privateAddress(address) { return address === '::1' || address === '0.0.0.0' || address.startsWith('127.') || address.startsWith('10.') || address.startsWith('192.168.') || /^172\.(1[6-9]|2\d|3[0-1])\./.test(address) || address.startsWith('169.254.') || address.startsWith('fc') || address.startsWith('fd'); }
async function assertPublicUrl(raw) { const url = new URL(raw); if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only public HTTP(S) website URLs are allowed.'); const records = await dns.lookup(url.hostname, { all: true }); if (!records.length || records.some((record) => privateAddress(record.address))) throw new Error('The website resolves to a private or local network address.'); return url; }
function cleanHtml(html) { return html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim(); }
function extractPage(html, baseUrl) { const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/<[^>]+>/g, ' ').trim() || ''; const text = cleanHtml(html); const emails = [...new Set(text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])]; const phones = [...new Set(text.match(/(?:\+?\d[\d\s().-]{7,}\d)/g) || [])].slice(0, 20); const links = [...html.matchAll(/<a[^>]+href=["']([^"']+)["'][^>]*>/gi)].map((match) => { try { return new URL(match[1], baseUrl).toString(); } catch { return null; } }).filter(Boolean); return { title, text: text.slice(0, 30000), emails, phones, links: [...new Set(links)] }; }
async function fetchPage(url, maxRedirects = 4) { let current = url; for (let attempt = 0; attempt <= maxRedirects; attempt += 1) { const target = await assertPublicUrl(current); const response = await fetch(target, { redirect: 'manual', headers: { 'User-Agent': OSM_AGENT, Accept: 'text/html,application/xhtml+xml' }, signal: AbortSignal.timeout(25000) }); if (response.status >= 300 && response.status < 400 && response.headers.get('location')) { current = new URL(response.headers.get('location'), target).toString(); continue; } const type = response.headers.get('content-type') || ''; if (!type.includes('text/html') && !type.includes('application/xhtml')) return { url: current, statusCode: response.status, html: '' }; return { url: current, statusCode: response.status, html: (await response.text()).slice(0, 1000000) }; } throw new Error('Too many website redirects.'); }
async function robotsAllows(url) { try { const robotsUrl = new URL('/robots.txt', url).toString(); const response = await fetchPage(robotsUrl); if (response.statusCode >= 400 || !response.html) return true; const path = new URL(url).pathname; let applies = false; for (const line of response.html.split(/\r?\n/)) { const value = line.split('#')[0].trim(); if (/^user-agent:\s*\*/i.test(value)) applies = true; if (applies && /^disallow:\s*(\S+)/i.test(value)) { const blocked = value.match(/^disallow:\s*(\S+)/i)[1]; if (blocked !== '/' && path.startsWith(blocked)) return false; if (blocked === '/') return false; } } return true; } catch { return true; } }

export async function runCrawlAndAudit(runId, payload) {
  setProcessRunStatus(runId, 'Running'); const ids = Array.isArray(payload.leadIds) ? payload.leadIds : []; const leads = ids.length ? db.prepare(`SELECT * FROM leads WHERE id IN (${ids.map(() => '?').join(',')}`).all(...ids) : db.prepare("SELECT * FROM leads WHERE website_url IS NOT NULL AND website_url <> '' LIMIT ?").all(Math.min(100, Number(payload.limit || 20))); const crawlStage = startStage(runId, 'Safe website crawling and extraction', 1, { pageLimit: payload.pageLimit || 6 }); let crawled = 0; let failed = 0; let audits = 0;
  for (const lead of leads) {
    try {
      const websiteId = id(); const existing = db.prepare('SELECT * FROM business_websites WHERE lead_id=?').get(lead.id); const site = existing || { id: websiteId }; if (!existing) db.prepare('INSERT INTO business_websites (id,lead_id,url,created_at,updated_at) VALUES (?,?,?,?,?)').run(websiteId, lead.id, lead.website_url, now(), now());
      const home = await assertPublicUrl(lead.website_url); if (!(await robotsAllows(home.toString()))) throw new Error('robots.txt disallows crawling this website.'); const queue = [home.toString()]; const seen = new Set(); const pages = [];
      while (queue.length && pages.length < Math.min(12, Number(payload.pageLimit || 6))) { const url = queue.shift(); if (seen.has(url)) continue; seen.add(url); const page = await fetchPage(url); const parsed = extractPage(page.html, page.url); const pageId = id(); db.prepare(`INSERT INTO crawled_pages (id,website_id,lead_id,url,status_code,title,content_text,emails_json,phones_json,links_json,fetched_at) VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(website_id,url) DO UPDATE SET status_code=excluded.status_code,title=excluded.title,content_text=excluded.content_text,emails_json=excluded.emails_json,phones_json=excluded.phones_json,links_json=excluded.links_json,fetched_at=excluded.fetched_at`).run(pageId, site.id, lead.id, page.url, page.statusCode, parsed.title, parsed.text, safeJson(parsed.emails), safeJson(parsed.phones), safeJson(parsed.links), now()); pages.push({ url: page.url, title: parsed.title, content_text: parsed.text, emails_json: safeJson(parsed.emails), phones_json: safeJson(parsed.phones) }); const internal = parsed.links.filter((link) => { try { const candidate = new URL(link); return candidate.hostname === home.hostname && /about|service|product|contact|portfolio|pricing|faq/i.test(candidate.pathname); } catch { return false; } }); queue.push(...internal); }
      db.prepare('UPDATE business_websites SET canonical_url=?,accessibility_status=?,http_status=?,robots_allowed=?,last_crawled_at=?,updated_at=? WHERE id=?').run(home.toString(), 'accessible', 200, 1, now(), now(), site.id); const audit = await generateAudit(lead.id, { id: site.id }, pages); audits += 1; crawled += 1; recordResult(runId, { status: 'succeeded', stage: 'Website crawling and audit', businessId: lead.id, recordId: audit.auditId, detail: { pages: pages.length, findingCount: audit.findingCount } });
    } catch (error) { failed += 1; recordResult(runId, { status: 'failed', stage: 'Website crawling and audit', businessId: lead.id, errorMessage: error.message }); recordError(runId, { message: error.message, businessId: lead.id }); db.prepare('INSERT INTO lead_activity (id,lead_id,activity_type,detail_json,created_at) VALUES (?,?,?,?,?)').run(id(), lead.id, 'crawl_failed', safeJson({ message: error.message }), now()); }
  }
  finishStage(crawlStage.id, runId, failed && crawled ? 'Partially Completed' : failed ? 'Failed' : 'Completed', { crawled, failed, audits }); finishProcessRun(runId, { status: failed && crawled ? 'Partially Completed' : failed ? 'Failed' : 'Completed', summary: { totalRecords: leads.length, processedRecords: leads.length, successRecords: crawled, failedRecords: failed, websitesCrawled: crawled, auditsGenerated: audits } }); return { crawled, failed, audits };
}
