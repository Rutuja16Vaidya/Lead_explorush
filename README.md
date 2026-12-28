# Explorush Lead Intelligence

A functional lead intelligence and campaign workspace for importing, filtering, segmenting, and working business datasets.

## Run locally

```bash
npm install
copy .env.example .env
npm run dev
```

The dashboard runs at `http://localhost:5173` and the API at `http://localhost:8787`.

## Integrations

AI campaign/email generation supports either Gemini or local Ollama. For Ollama on Windows, install Ollama, run `ollama pull llama3.2`, then set `AI_PROVIDER=ollama`, `OLLAMA_URL=http://localhost:11434`, and `OLLAMA_MODEL=llama3.2` in `.env`. Email sending uses the Resend API and requires `EMAIL_PROVIDER_API_KEY` plus `EMAIL_FROM_ADDRESS`. Keys are never sent to the browser.

## Implemented foundation

- CSV/XLS/XLSX upload with automatic mapping, preview, explicit confirmation, duplicate protection, and persistent SQLite storage.
- Independent region, domain, website, email, phone, opportunity, confidence, and search filters.
- Dynamic region explorer and domain-aware lead feed with detail drawer, audit activity, and lead status updates.
- Persistent campaign proposals with editable facts/hypotheses, content sections, and clear integration setup states.
- Email draft persistence, human approval boundary, Resend send adapter, webhook event storage, and delivery analytics.
- Analytics derived from stored leads, campaigns, and email events.

The database is created at runtime in `data/explorush.sqlite` and is intentionally ignored by Git.
