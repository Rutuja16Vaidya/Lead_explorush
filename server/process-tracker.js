import { db, id, now, safeJson, json } from './db.js';

const SECRET_KEY = /(password|passwd|secret|api[_-]?key|token|authorization|cookie|private[_-]?key)/i;

export function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, SECRET_KEY.test(key) ? '[REDACTED]' : redact(item)]));
}

function reportCode(timestamp, runId) {
  const day = timestamp.slice(0, 10).replaceAll('-', '');
  return `EXR-${day}-${runId.slice(0, 8).toUpperCase()}`;
}

export function createProcessRun({ processType, processName, processCategory = 'automation', initiatedBy = 'system', inputConfig = {}, totalRecords = 0, parentProcessId = null, retryOfProcessId = null, initialStatus = 'Running' } = {}) {
  const runId = id();
  const startedAt = now();
  const reportId = reportCode(startedAt, runId);
  db.prepare(`INSERT INTO process_runs
    (id,process_type,process_name,process_category,status,started_at,initiated_by,input_config_json,parent_process_id,retry_of_process_id,total_records,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(runId, processType || 'unknown', processName || processType || 'Process', processCategory, initialStatus, startedAt, initiatedBy, safeJson(redact(inputConfig)), parentProcessId, retryOfProcessId, Number(totalRecords || 0), startedAt);
  db.prepare(`INSERT INTO process_reports (id,process_run_id,report_id,final_status,summary_json,created_at) VALUES (?,?,?,?,?,?)`).run(id(), runId, reportId, initialStatus, '{}', startedAt);
  logEvent(runId, { stage: 'Process', action: 'Process started', result: 'started' });
  return { id: runId, reportId, startedAt };
}

export function setProcessRunStatus(runId, status) {
  db.prepare('UPDATE process_runs SET status=? WHERE id=?').run(status, runId);
  db.prepare('UPDATE process_reports SET final_status=? WHERE process_run_id=?').run(status, runId);
  logEvent(runId, { stage: 'Process', action: `Process status changed to ${status}`, result: String(status).toLowerCase() });
}

export function startStage(runId, name, sequence = 0, detail = {}) {
  const stageId = id();
  const startedAt = now();
  const stageKey = String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_');
  db.prepare(`INSERT INTO process_stages (id,process_run_id,name,stage_key,sequence,status,started_at,detail_json) VALUES (?,?,?,?,?,?,?,?)`).run(stageId, runId, name, stageKey, sequence, 'Running', startedAt, safeJson(redact(detail)));
  logEvent(runId, { stageId, stage: name, action: 'Stage started', result: 'started' });
  return { id: stageId, startedAt, name };
}

export function finishStage(stageId, runId, status = 'Completed', detail = {}) {
  const stage = db.prepare('SELECT started_at FROM process_stages WHERE id = ?').get(stageId);
  const completedAt = now();
  const duration = stage?.started_at ? Math.max(0, Date.parse(completedAt) - Date.parse(stage.started_at)) : 0;
  db.prepare('UPDATE process_stages SET status=?, completed_at=?, duration_ms=?, detail_json=? WHERE id=?').run(status, completedAt, duration, safeJson(redact(detail)), stageId);
  logEvent(runId, { stageId, stage: detail.stage || 'Process stage', action: 'Stage finished', result: status.toLowerCase(), metadata: detail });
}

export function logEvent(runId, { stage = 'Process', action, result = 'info', errorMessage = null, retryAttempt = 0, businessId = null, recordId = null, stageId = null, metadata = {} } = {}) {
  db.prepare(`INSERT INTO process_events (id,process_run_id,process_stage_id,occurred_at,stage,action,result,error_message,retry_attempt,business_id,record_id,metadata_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id(), runId, stageId, now(), stage, action || 'Event', result, errorMessage ? String(errorMessage).slice(0, 1000) : null, Number(retryAttempt || 0), businessId, recordId, safeJson(redact(metadata)));
}

export function recordResult(runId, { status, stage = null, businessId = null, recordId = null, errorMessage = null, detail = {} } = {}) {
  db.prepare(`INSERT INTO process_record_results (id,process_run_id,business_id,record_id,status,stage,error_message,detail_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)`).run(id(), runId, businessId, recordId, status, stage, errorMessage ? String(errorMessage).slice(0, 1000) : null, safeJson(redact(detail)), now());
}

export function recordError(runId, { stageId = null, message, retryAttempt = 0, businessId = null, recordId = null, detail = {} } = {}) {
  const safeMessage = String(message || 'Unknown process error').slice(0, 1000);
  db.prepare(`INSERT INTO process_errors (id,process_run_id,process_stage_id,occurred_at,message,retry_attempt,business_id,record_id,detail_json) VALUES (?,?,?,?,?,?,?,?,?)`).run(id(), runId, stageId, now(), safeMessage, Number(retryAttempt || 0), businessId, recordId, safeJson(redact(detail)));
  logEvent(runId, { stage: 'Error', action: 'Error recorded', result: 'failed', errorMessage: safeMessage, retryAttempt, businessId, recordId, stageId });
}

function summaryFromRun(runId, override = {}) {
  const counts = db.prepare(`SELECT
    COUNT(*) total,
    SUM(status IN ('succeeded','completed','success')) success,
    SUM(status IN ('failed','error')) failed,
    SUM(status IN ('skipped','cancelled')) skipped,
    SUM(status IN ('duplicate','duplicated')) duplicates,
    SUM(status IN ('succeeded','completed','success') AND business_id IS NOT NULL) newRecords
    FROM process_record_results WHERE process_run_id = ?`).get(runId) || {};
  return { totalRecords: Number(counts.total || 0), processedRecords: Number(counts.total || 0), successRecords: Number(counts.success || 0), failedRecords: Number(counts.failed || 0), skippedRecords: Number(counts.skipped || 0), duplicateRecords: Number(counts.duplicates || 0), newRecords: Number(counts.newRecords || 0), ...redact(override) };
}

export function finishProcessRun(runId, { status, summary = {}, error = null } = {}) {
  const run = db.prepare('SELECT * FROM process_runs WHERE id = ?').get(runId);
  if (!run) return null;
  const calculated = summaryFromRun(runId, summary);
  const finalStatus = status || (calculated.failedRecords && calculated.successRecords ? 'Partially Completed' : calculated.failedRecords ? 'Failed' : 'Completed');
  const completedAt = now();
  const duration = Math.max(0, Date.parse(completedAt) - Date.parse(run.started_at));
  const inputTotal = Math.max(Number(run.total_records || 0), Number(calculated.totalRecords || 0));
  const output = { ...calculated, totalRecords: inputTotal, durationMs: duration };
  db.prepare("UPDATE process_stages SET status = ?, completed_at = ?, duration_ms = CASE WHEN started_at IS NULL THEN 0 ELSE MAX(0, ? - CAST(strftime('%s', started_at) AS INTEGER) * 1000) END WHERE process_run_id = ? AND status = 'Running'").run(finalStatus === 'Failed' ? 'Failed' : finalStatus === 'Cancelled' ? 'Cancelled' : 'Completed', completedAt, Date.parse(completedAt), runId);
  db.prepare(`UPDATE process_runs SET status=?,completed_at=?,duration_ms=?,output_summary_json=?,total_records=?,processed_records=?,success_records=?,failed_records=?,skipped_records=?,duplicate_records=?,new_records=? WHERE id=?`).run(finalStatus, completedAt, duration, safeJson(output), inputTotal, output.processedRecords, output.successRecords, output.failedRecords, output.skippedRecords, output.duplicateRecords, output.newRecords, runId);
  db.prepare('UPDATE process_reports SET final_status=?,summary_json=?,immutable_at=? WHERE process_run_id=?').run(finalStatus, safeJson(output), completedAt, runId);
  if (error) recordError(runId, { message: error });
  logEvent(runId, { stage: 'Process', action: 'Process finished', result: finalStatus.toLowerCase(), errorMessage: error });
  return db.prepare('SELECT * FROM process_runs WHERE id = ?').get(runId);
}

export function addArtifact(runId, { type, fileName, mimeType, storageKey = null }) {
  db.prepare('INSERT INTO process_artifacts (id,process_run_id,artifact_type,file_name,mime_type,storage_key,created_at) VALUES (?,?,?,?,?,?,?)').run(id(), runId, type, fileName, mimeType || null, storageKey, now());
}

export function presentRun(row) {
  if (!row) return null;
  return { ...row, reportId: row.report_id, processType: row.process_type, processName: row.process_name, processCategory: row.process_category, startedAt: row.started_at, completedAt: row.completed_at, durationMs: row.duration_ms, initiatedBy: row.initiated_by, inputConfig: json(row.input_config_json), outputSummary: json(row.output_summary_json) };
}
