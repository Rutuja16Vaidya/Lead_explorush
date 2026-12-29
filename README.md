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

## History & Reports architecture

The current application uses a persistent SQLite-backed process ledger. The tracking service in `server/process-tracker.js` is the single write path for execution history and creates:

- `process_runs` for immutable process identity, status, timestamps, configuration, retry links and counters.
- `process_stages` for real stage start/completion events and durations.
- `process_events` for timestamped operational logs with credential-key redaction.
- `process_record_results` and `process_errors` for per-record outcomes.
- `process_reports` for stable `EXR-YYYYMMDD-XXXXXXXX` report IDs.
- `process_artifacts` for export records.

Dataset preview/confirmation, campaign generation, personalized email generation, and email sending all create reports. The History & Reports view uses server-side pagination, search, status/category filters, sorting, detail views, retry references, and PDF/XLSX/CSV/JSON exports from stored records.

## New intelligence pipeline endpoints

The first implementation slice now includes:

- `POST /api/discovery/osm` — queues Nominatim + Overpass discovery. Poll `GET /api/jobs/:id` for status and report information.
- `POST /api/intelligence/crawl` — queues safe crawling and evidence-bound audit generation for stored websites.
- `GET /api/businesses/:id/intelligence` and `GET /api/businesses/:id/audits` — retrieve persisted crawl, scoring, classification, and audit data.
- `POST /api/campaigns/generate-bulk` — creates one domain campaign linked to multiple businesses through `campaign_businesses`.
- `GET /api/ollama/models` — detects locally installed Ollama models.
- `GET /api/email/gmail/connect` and `/api/email/gmail/callback` — Gmail OAuth foundation.
- `/api/auth/register`, `/api/auth/login`, `/api/auth/me`, and `/api/auth/logout` — session-based authentication foundation.

The local worker is a persistent SQLite queue fallback. It is isolated behind `automation_jobs` so Redis/BullMQ or Celery can replace it without changing the process-report contract. The PostgreSQL migration foundation is in `database/postgres-schema.sql`.

### Implementation plan

The foundation is intentionally incremental: process tracking and reporting are established before adding more workers. The next integrations should use `createProcessRun`, `startStage`, `recordResult`, `recordError`, and `finishProcessRun` for OSM discovery, website crawling, audits, scoring, domain classification, lead generation, and bulk automation. Those workers can later move behind a Redis/Celery or equivalent queue without changing the History API or data model.

### Environment

The existing `.env.example` remains the source of server configuration. `OLLAMA_URL` and `OLLAMA_MODEL` are read only by the backend; email credentials are never returned to the browser. Process logs redact keys whose names contain password, secret, token, authorization, cookie, or API-key markers. PostgreSQL/Redis deployment is not silently emulated by this compact baseline; migrate the same relational entities when the worker/API split is introduced.
