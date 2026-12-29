export const fieldAliases = {
  businessName: ['business name', 'business_name', 'company', 'company name', 'name', 'organization', 'restaurant', 'firm'],
  category: ['category', 'domain', 'industry', 'business category', 'type'],
  subcategory: ['subcategory', 'sub category', 'speciality', 'specialty'],
  country: ['country', 'nation'], state: ['state', 'province'], district: ['district'], city: ['city', 'town'],
  locality: ['locality', 'area', 'neighborhood', 'neighbourhood'], pincode: ['pincode', 'pin code', 'postal code', 'zip'],
  fullAddress: ['full address', 'address', 'location', 'street address'], websiteUrl: ['website', 'website url', 'url', 'site'],
  email: ['email', 'email address', 'e-mail'], phone: ['phone', 'phone number', 'mobile', 'contact number'],
  mapsUrl: ['google maps', 'maps url', 'map', 'google map'], source: ['source', 'source name', 'provider'],
  sourceRecordId: ['source id', 'record id', 'id', 'place id'], sourceConfidence: ['confidence', 'confidence score', 'source confidence']
};

export const domains = ['Architecture', 'Construction', 'Interior Design', 'Food & Restaurants', 'Hospitality', 'Healthcare', 'Education', 'Real Estate', 'Retail', 'Technology', 'Manufacturing', 'Professional Services', 'Other'];
export const FIXED_SCORE = 60;

export function normalized(value) { return String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' '); }
export function clean(value) { return String(value ?? '').trim(); }
export function pick(row, mapping, key) { return clean(row[mapping[key]]); }
export function autoMap(headers) {
  const lower = new Map(headers.map((h) => [normalized(h), h]));
  const mapping = {};
  for (const [key, aliases] of Object.entries(fieldAliases)) {
    mapping[key] = headers.find((h) => aliases.includes(normalized(h))) || headers.find((h) => aliases.some((a) => normalized(h).includes(a))) || '';
    if (key === 'source' && /source.*id|record.*id/i.test(mapping[key])) mapping[key] = '';
  }
  return mapping;
}
export function classifyDomain(value) {
  const v = normalized(value);
  if (!v) return 'Other';
  const found = domains.find((d) => normalized(d) === v);
  if (found) return found;
  if (/architect/.test(v)) return 'Architecture';
  if (/construct|builder|civil|contractor/.test(v)) return 'Construction';
  if (/interior|decor/.test(v)) return 'Interior Design';
  if (/restaurant|cafe|food|bakery|bar|hotel|cater/.test(v)) return 'Food & Restaurants';
  if (/hospital|resort|travel|guest/.test(v)) return 'Hospitality';
  if (/doctor|clinic|health|dental|medical|pharma/.test(v)) return 'Healthcare';
  if (/school|college|education|training|academy/.test(v)) return 'Education';
  if (/real estate|property|broker|developer/.test(v)) return 'Real Estate';
  if (/retail|shop|store|fashion|jewel/.test(v)) return 'Retail';
  if (/tech|software|it |digital|app/.test(v)) return 'Technology';
  if (/manufactur|factory|industrial/.test(v)) return 'Manufacturing';
  if (/consult|legal|account|agency|service/.test(v)) return 'Professional Services';
  return clean(value) || 'Other';
}
export function websiteStatus(value) { return clean(value) ? 'available' : 'missing'; }
export function emailStatus(value) { return /\S+@\S+\.\S+/.test(clean(value)) ? 'available' : 'missing'; }
export function phoneStatus(value) { return clean(value) ? 'available' : 'missing'; }
export function scoreOpportunity(lead) {
  return FIXED_SCORE;
  /* Retained below as the original evidence-based scoring reference. */
  let score = 0;
  if (lead.websiteStatus === 'missing') score += 35;
  if (lead.emailStatus === 'missing') score += 15;
  if (lead.phoneStatus === 'missing') score += 10;
  if (lead.category && lead.category !== 'Other') score += 10;
  if (lead.city || lead.state || lead.country) score += 10;
  const complete = ['businessName', 'fullAddress', 'category', 'city', 'state'].filter((key) => lead[key]).length;
  score += Math.round((complete / 5) * 20);
  return Math.min(100, score);
}
export function normalizedKey(lead) { return [lead.businessName, lead.city, lead.state, lead.email || lead.phone].map(normalized).join('|'); }
export function parseConfidence(value) { const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(100, n <= 1 ? n * 100 : n)) : 0; }

export function mapRow(row, mapping) {
  const rawCategory = pick(row, mapping, 'category');
  const lead = {
    businessName: pick(row, mapping, 'businessName') || 'Unnamed business', category: classifyDomain(rawCategory), subcategory: pick(row, mapping, 'subcategory'),
    country: pick(row, mapping, 'country') || 'India', state: pick(row, mapping, 'state'), district: pick(row, mapping, 'district'), city: pick(row, mapping, 'city'),
    locality: pick(row, mapping, 'locality'), pincode: pick(row, mapping, 'pincode'), fullAddress: pick(row, mapping, 'fullAddress'), websiteUrl: pick(row, mapping, 'websiteUrl'),
    email: pick(row, mapping, 'email'), phone: pick(row, mapping, 'phone'), mapsUrl: pick(row, mapping, 'mapsUrl'), source: pick(row, mapping, 'source') || 'Uploaded dataset',
    sourceRecordId: pick(row, mapping, 'sourceRecordId'), sourceConfidence: FIXED_SCORE
  };
  lead.websiteStatus = websiteStatus(lead.websiteUrl); lead.emailStatus = emailStatus(lead.email); lead.phoneStatus = phoneStatus(lead.phone);
  lead.verificationStatus = 'needs_verification'; lead.leadStatus = 'new'; lead.explorushOpportunityScore = scoreOpportunity(lead);
  lead.socialUrls = [];
  for (const [key, value] of Object.entries(row)) if (/instagram|facebook|linkedin|social/i.test(key) && clean(value)) lead.socialUrls.push({ label: key, url: clean(value) });
  return lead;
}
