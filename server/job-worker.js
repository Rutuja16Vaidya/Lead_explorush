import { db, id, now, json, safeJson } from './db.js';
import { runOsmDiscovery, runCrawlAndAudit } from './discovery.js';
import { logEvent, recordError } from './process-tracker.js';

let timer;
let busy = false;

export function enqueueJob({ type, payload = {}, processRunId, maxAttempts = 3 }) {
  const jobId = id(); const timestamp = now();
  db.prepare('INSERT INTO automation_jobs (id,job_type,payload_json,process_run_id,status,attempts,max_attempts,available_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(jobId, type, safeJson(payload), processRunId || null, 'queued', 0, maxAttempts, timestamp, timestamp, timestamp);
  if (processRunId) logEvent(processRunId, { stage: 'Queue', action: 'Job queued', result: 'queued', metadata: { jobId, type } });
  return jobId;
}

async function processOne() {
  if (busy) return; busy = true;
  try {
    const staleAt = new Date(Date.now() - 30 * 60 * 1000).toISOString(); db.prepare("UPDATE automation_jobs SET status='queued', locked_at=NULL, updated_at=? WHERE status='running' AND locked_at < ?").run(now(), staleAt);
    const job = db.prepare("SELECT * FROM automation_jobs WHERE status='queued' AND available_at <= ? ORDER BY created_at LIMIT 1").get(now()); if (!job) return;
    const lockedAt = now(); db.prepare("UPDATE automation_jobs SET status='running', locked_at=?, started_at=?, attempts=attempts+1, updated_at=? WHERE id=? AND status='queued'").run(lockedAt, lockedAt, lockedAt, job.id);
    const claimed = db.prepare("SELECT * FROM automation_jobs WHERE id=? AND status='running'").get(job.id); if (!claimed) return;
    try {
      const payload = json(claimed.payload_json, {}); if (claimed.job_type === 'osm_discovery') await runOsmDiscovery(claimed.process_run_id, payload); else if (claimed.job_type === 'crawl_audit') await runCrawlAndAudit(claimed.process_run_id, payload); else throw new Error(`Unknown automation job type: ${claimed.job_type}`);
      db.prepare("UPDATE automation_jobs SET status='completed',completed_at=?,updated_at=? WHERE id=?").run(now(), now(), claimed.id);
    } catch (error) {
      const updated = db.prepare('SELECT attempts,max_attempts FROM automation_jobs WHERE id=?').get(claimed.id); const retry = updated && updated.attempts < updated.max_attempts;
      db.prepare(`UPDATE automation_jobs SET status='failed',available_at=?,last_error=?,completed_at=?,updated_at=? WHERE id=?`).run(new Date(Date.now() + 1500 * (updated?.attempts || 1)).toISOString(), String(error.message || error).slice(0, 1000), now(), now(), claimed.id);
      if (claimed.process_run_id) recordError(claimed.process_run_id, { message: error.message, detail: { jobId: claimed.id, retrying: retry } });
    }
  } finally { busy = false; }
}

export function startJobWorker() {
  if (timer) return;
  const timestamp = now();
  db.prepare("UPDATE process_runs SET status='Cancelled',completed_at=?,output_summary_json=? WHERE status='Queued' AND retry_of_process_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM automation_jobs WHERE automation_jobs.process_run_id=process_runs.id)").run(timestamp, JSON.stringify({ reason: 'Retry was created before a worker job was attached.' }));
  db.prepare("UPDATE process_reports SET final_status='Cancelled',immutable_at=? WHERE final_status='Queued' AND process_run_id IN (SELECT id FROM process_runs WHERE status='Cancelled')").run(timestamp);
  timer = setInterval(() => { processOne().catch(() => {}); }, 1000); processOne().catch(() => {});
}

export function stopJobWorker() { if (timer) clearInterval(timer); timer = null; }
