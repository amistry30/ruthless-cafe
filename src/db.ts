import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import type { AuditReport, CheckResult, Evidence, Finding, PersonaId } from "./types.js";

fs.mkdirSync(config.dataDir, { recursive: true });
const db = new DatabaseSync(path.join(config.dataDir, "ruthless.db"));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA secure_delete = ON;
CREATE TABLE IF NOT EXISTS sites (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  origin TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  custom_tasks TEXT NOT NULL DEFAULT '[]',
  competitor_urls TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS audits (
  id TEXT PRIMARY KEY,
  site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  status TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'queued',
  created_at TEXT NOT NULL,
  finished_at TEXT,
  mode TEXT,
  provider TEXT,
  model TEXT,
  combined_score REAL,
  persona_scores TEXT,
  final_verdict TEXT,
  previous_audit_id TEXT,
  report TEXT,
  evidence TEXT,
  log TEXT NOT NULL DEFAULT '[]',
  error TEXT
);
CREATE INDEX IF NOT EXISTS audits_site ON audits(site_id, created_at);
CREATE TABLE IF NOT EXISTS findings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  audit_id TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  title TEXT NOT NULL,
  severity TEXT NOT NULL,
  certainty TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS findings_audit ON findings(audit_id);
CREATE TABLE IF NOT EXISTS checks (
  audit_id TEXT NOT NULL REFERENCES audits(id) ON DELETE CASCADE,
  check_id TEXT NOT NULL,
  passed INTEGER NOT NULL,
  skipped INTEGER NOT NULL DEFAULT 0,
  data TEXT NOT NULL,
  PRIMARY KEY (audit_id, check_id)
);
`);

export interface SiteRow {
  id: number;
  origin: string;
  created_at: string;
  custom_tasks: string;
  competitor_urls: string;
}
export interface AuditRow {
  id: string;
  site_id: number;
  url: string;
  status: "queued" | "running" | "completed" | "failed";
  stage: string;
  created_at: string;
  finished_at: string | null;
  mode: string | null;
  provider: string | null;
  model: string | null;
  combined_score: number | null;
  persona_scores: string | null;
  final_verdict: string | null;
  previous_audit_id: string | null;
  report: string | null;
  evidence: string | null;
  log: string;
  error: string | null;
}

const now = () => new Date().toISOString();

export function siteKey(url: string): string {
  const u = new URL(url);
  return `${u.protocol}//${u.host.replace(/^www\./, "")}`.toLowerCase();
}

export function upsertSite(url: string, opts: { customTasks?: string[]; competitorUrls?: string[] }): SiteRow {
  const origin = siteKey(url);
  let site = db.prepare("SELECT * FROM sites WHERE origin = ?").get(origin) as SiteRow | undefined;
  if (!site) {
    db.prepare("INSERT INTO sites (origin, created_at) VALUES (?, ?)").run(origin, now());
    site = db.prepare("SELECT * FROM sites WHERE origin = ?").get(origin) as unknown as SiteRow;
  }
  // Remember journeys/competitors so repeat audits run the same tasks (comparability).
  if (opts.customTasks && opts.customTasks.length) {
    db.prepare("UPDATE sites SET custom_tasks = ? WHERE id = ?").run(JSON.stringify(opts.customTasks), site.id);
  }
  if (opts.competitorUrls && opts.competitorUrls.length) {
    db.prepare("UPDATE sites SET competitor_urls = ? WHERE id = ?").run(JSON.stringify(opts.competitorUrls), site.id);
  }
  return db.prepare("SELECT * FROM sites WHERE id = ?").get(site.id) as unknown as SiteRow;
}

export function getSite(id: number): SiteRow | undefined {
  return db.prepare("SELECT * FROM sites WHERE id = ?").get(id) as SiteRow | undefined;
}

export function listSites() {
  return db
    .prepare(
      `SELECT s.id, s.origin, s.created_at,
        (SELECT COUNT(*) FROM audits a WHERE a.site_id = s.id) AS audit_count,
        (SELECT a.id FROM audits a WHERE a.site_id = s.id ORDER BY a.created_at DESC LIMIT 1) AS latest_audit_id,
        (SELECT a.id FROM audits a WHERE a.site_id = s.id AND a.status='completed' ORDER BY a.created_at DESC LIMIT 1) AS graded_audit_id,
        (SELECT a.combined_score FROM audits a WHERE a.site_id = s.id AND a.status='completed' ORDER BY a.created_at DESC LIMIT 1) AS latest_score,
        (SELECT a.final_verdict FROM audits a WHERE a.site_id = s.id AND a.status='completed' ORDER BY a.created_at DESC LIMIT 1) AS latest_verdict,
        (SELECT a.created_at FROM audits a WHERE a.site_id = s.id ORDER BY a.created_at DESC LIMIT 1) AS latest_at
       FROM sites s ORDER BY latest_at DESC`,
    )
    .all();
}

export function createAudit(id: string, siteId: number, url: string): void {
  db.prepare("INSERT INTO audits (id, site_id, url, status, created_at) VALUES (?, ?, ?, 'queued', ?)").run(id, siteId, url, now());
}

export function getAudit(id: string): AuditRow | undefined {
  return db.prepare("SELECT * FROM audits WHERE id = ?").get(id) as AuditRow | undefined;
}

/** Findings and checks go with it. A site nobody has graded any more isn't kept either. */
export function deleteAudit(id: string): void {
  const site = getAudit(id)?.site_id;
  if (site === undefined) return;
  db.prepare("DELETE FROM audits WHERE id = ?").run(id);
  db.prepare("DELETE FROM sites WHERE id = ? AND NOT EXISTS (SELECT 1 FROM audits WHERE site_id = sites.id)").run(site);
}

export function updateAudit(id: string, fields: Partial<Omit<AuditRow, "id">>): void {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sql = `UPDATE audits SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`;
  db.prepare(sql).run(...(keys.map((k) => (fields as Record<string, unknown>)[k] ?? null) as (string | number | null)[]), id);
}

export function appendLog(id: string, entry: { at: string; stage: string; message: string; level?: string }): void {
  const row = db.prepare("SELECT log FROM audits WHERE id = ?").get(id) as { log: string } | undefined;
  if (!row) return;
  const log = JSON.parse(row.log) as unknown[];
  log.push(entry);
  db.prepare("UPDATE audits SET log = ?, stage = ? WHERE id = ?").run(JSON.stringify(log), entry.stage, id);
}

export function listAuditsForSite(siteId: number) {
  return db
    .prepare(
      `SELECT id, url, status, stage, created_at, finished_at, mode, provider, model, combined_score, persona_scores, final_verdict, previous_audit_id, error
       FROM audits WHERE site_id = ? ORDER BY created_at ASC`,
    )
    .all(siteId);
}

/** Most recent completed audit of the same site created before `beforeIso`. */
export function previousCompletedAudit(siteId: number, beforeIso: string, excludeId: string): AuditRow | undefined {
  return db
    .prepare("SELECT * FROM audits WHERE site_id = ? AND status = 'completed' AND created_at < ? AND id != ? ORDER BY created_at DESC LIMIT 1")
    .get(siteId, beforeIso, excludeId) as AuditRow | undefined;
}

export function saveResults(
  auditId: string,
  report: AuditReport,
  evidence: Evidence[],
  checks: CheckResult[],
  findings: Finding[],
): void {
  db.exec("BEGIN");
  try {
    db.prepare("DELETE FROM findings WHERE audit_id = ?").run(auditId);
    db.prepare("DELETE FROM checks WHERE audit_id = ?").run(auditId);
    const insF = db.prepare("INSERT INTO findings (audit_id, key, title, severity, certainty, data) VALUES (?, ?, ?, ?, ?, ?)");
    for (const f of findings) insF.run(auditId, f.key, f.title, f.severity, f.certainty, JSON.stringify(f));
    const insC = db.prepare("INSERT INTO checks (audit_id, check_id, passed, skipped, data) VALUES (?, ?, ?, ?, ?)");
    for (const c of checks) insC.run(auditId, c.id, c.passed ? 1 : 0, c.skipped ? 1 : 0, JSON.stringify(c));
    const personaScores: Record<string, number> = {};
    for (const p of report.personas) personaScores[p.persona] = p.normalized;
    updateAudit(auditId, {
      status: "completed",
      stage: "done",
      finished_at: now(),
      mode: report.mode,
      provider: report.provider,
      model: report.model,
      combined_score: report.combinedScore,
      persona_scores: JSON.stringify(personaScores),
      final_verdict: report.finalVerdict.verdict,
      previous_audit_id: report.progress?.previousAuditId ?? null,
      report: JSON.stringify(report),
      evidence: JSON.stringify(evidence),
    });
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export function getFindings(auditId: string): Finding[] {
  return (db.prepare("SELECT data FROM findings WHERE audit_id = ?").all(auditId) as { data: string }[]).map((r) => JSON.parse(r.data));
}

export function getChecks(auditId: string): CheckResult[] {
  return (db.prepare("SELECT data FROM checks WHERE audit_id = ?").all(auditId) as { data: string }[]).map((r) => JSON.parse(r.data));
}

/**
 * Called when the dashboard starts. Audits it was running itself are gone; a subagent audit belongs to
 * Claude Code, another program, and may well still be going, so it only counts once it's past the limit.
 */
export function markInterruptedAudits(): void {
  const cutoff = new Date(Date.now() - config.audit.maxAuditMs).toISOString();
  db.prepare("UPDATE audits SET status = 'failed', error = 'Interrupted: the program running this audit stopped' WHERE status IN ('queued','running') AND (mode IS NOT 'subagents' OR created_at < ?)").run(cutoff);
}

export function recentAuditIds(limit: number): string[] {
  return (db.prepare("SELECT id FROM audits ORDER BY created_at DESC LIMIT ?").all(limit) as { id: string }[]).map((r) => r.id);
}

export function auditDir(auditId: string): string {
  if (!/^[a-z0-9-]+$/i.test(auditId)) throw new Error("bad audit id");
  const dir = path.join(config.dataDir, "audits", auditId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export type { PersonaId };
