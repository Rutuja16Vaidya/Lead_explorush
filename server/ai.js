import 'dotenv/config';

const servicePillars = ['Website and Application Development', 'Content Creation', 'Digital Branding and Creative Services', 'Marketing and Digital Growth'];

function requireKey() {
  if (!process.env.GEMINI_API_KEY) {
    const error = new Error('Gemini is not configured. Add GEMINI_API_KEY to the server environment to enable AI generation.');
    error.code = 'INTEGRATION_REQUIRED'; throw error;
  }
}

async function generate(prompt, schemaHint, maxOutputTokens = 700) {
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase();
  if (provider === 'ollama') {
    const response = await fetch(`${process.env.OLLAMA_URL || 'http://localhost:11434'}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ model: process.env.OLLAMA_MODEL || 'llama3.2', prompt: `${prompt}\n\nReturn only valid JSON. Shape: ${schemaHint}`, stream: false, format: 'json', keep_alive: '5m', options: { temperature: 0.4, num_predict: maxOutputTokens, num_ctx: 4096 } })
    });
    if (!response.ok) { const detail = await response.text(); const error = new Error(`Ollama request failed (${response.status}). Start Ollama and confirm the model is installed.`); error.detail = detail.slice(0, 500); throw error; }
    const payload = await response.json();
    try { return JSON.parse(payload.response || ''); } catch { const error = new Error('Ollama returned an invalid structured response.'); error.code = 'INVALID_AI_RESPONSE'; throw error; }
  }
  requireKey();
  const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash';
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(process.env.GEMINI_API_KEY)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120000), body: JSON.stringify({ contents: [{ parts: [{ text: `${prompt}\n\nReturn only valid JSON. Shape: ${schemaHint}` }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0.6, maxOutputTokens } })
  });
  if (!response.ok) { const detail = await response.text(); const error = new Error(`Gemini request failed (${response.status}).`); error.detail = detail.slice(0, 500); throw error; }
  const payload = await response.json();
  const text = payload.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';
  try { return JSON.parse(text); } catch { const error = new Error('Gemini returned an invalid structured response.'); error.code = 'INVALID_AI_RESPONSE'; throw error; }
}

export async function generateStructured(prompt, schemaHint, maxOutputTokens = 900) {
  return generate(prompt, schemaHint, maxOutputTokens);
}

export async function ollamaModels() {
  const base = process.env.OLLAMA_URL || 'http://localhost:11434';
  const response = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Ollama model discovery failed (${response.status}).`);
  const payload = await response.json();
  return (payload.models || []).map((model) => model.name).filter(Boolean);
}

export async function generateCampaign(lead) {
  const context = JSON.stringify({ business: lead.businessName, domain: lead.category, subcategory: lead.subcategory, location: [lead.locality, lead.city, lead.state, lead.country].filter(Boolean).join(', '), website: lead.websiteStatus, websiteUrl: lead.websiteUrl || null, contactAvailable: { email: lead.emailStatus, phone: lead.phoneStatus }, verifiedFacts: { businessName: lead.businessName, category: lead.category, address: lead.fullAddress, city: lead.city, state: lead.state, websiteUrl: lead.websiteUrl || null, emailAvailable: lead.emailStatus, phoneAvailable: lead.phoneStatus, source: lead.source } });
  return generate(`You are Explorush's collaboration strategist. Use verified lead fields only as facts; label all other inferences as hypotheses. Explorush services are limited to: ${servicePillars.join('; ')}. Create a specific, human collaboration proposal without guaranteed outcomes or generic website-selling language. Lead context: ${context}`, '{"analysis":{"summary":"","targetAudience":"","digitalPresence":"","improvementAreas":[],"verifiedFacts":[],"hypotheses":[]},"proposal":{"title":"","objective":"","problemOpportunity":"","collaboration":"","deliverables":[],"approach":"","expectedValue":"","callToAction":""},"content":{"description":"","intro":"","proposal":"","whatsapp":"","emailIntroduction":"","followUp":""}}');
}

export async function generateEmail(lead, campaign) {
  return generate(`Write a concise, professional, collaborative email for Explorush. Do not exaggerate, invent facts, or use spammy claims. Business facts: ${JSON.stringify({ name: lead.businessName, domain: lead.category, location: [lead.city, lead.state].filter(Boolean).join(', '), recipient: lead.email || null })}. Campaign: ${JSON.stringify(campaign)}`, '{"subject":"","greeting":"","body":"","closing":""}', 350);
}
