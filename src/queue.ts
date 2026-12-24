import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import * as db from "./db.js";
import { recordScene } from "./scene.js";
import { runAudit, withTimeout, type AuditInput } from "./pipeline.js";

export const events = new EventEmitter();
events.setMaxListeners(200);

const pending: AuditInput[] = [];
let running = 0;

export function enqueueAudit(url: string, opts: { customTasks: string[]; competitorUrls: string[] }): { id: string; siteId: number } {
  if (pending.length >= config.audit.maxQueued) throw new Error("Too many audits queued — try again shortly.");
  const site = db.upsertSite(url, opts);
  // Repeat audits reuse the site's saved tasks and competitors so results stay comparable
  const customTasks = opts.customTasks.length ? opts.customTasks : JSON.parse(site.custom_tasks);
  const competitorUrls = opts.competitorUrls.length ? opts.competitorUrls : JSON.parse(site.competitor_urls);
  const id = randomUUID();
  db.createAudit(id, site.id, url);
  pending.push({ auditId: id, siteId: site.id, url, customTasks, competitorUrls });
  emit(id, "queued", `Queued (${pending.length} in line)`);
  setImmediate(pump);
  return { id, siteId: site.id };
}

function emit(id: string, stage: string, message: string, level = "info") {
  const entry = { at: new Date().toISOString(), stage, message, level };
  db.appendLog(id, entry);
  events.emit(`audit:${id}`, entry);
}

function pump() {
  while (running < config.audit.concurrency && pending.length) {
    const job = pending.shift()!;
    running++;
    db.updateAudit(job.auditId, { status: "running" });
    emit(job.auditId, "starting", "Launching an isolated browser");
    withTimeout(runAudit(job, (stage, msg, level) => emit(job.auditId, stage, msg, level)))
      .then(() => events.emit(`audit:${job.auditId}`, { stage: "done", message: "complete", done: true }))
      .catch((e: Error) => {
        db.updateAudit(job.auditId, { status: "failed", error: e.message.slice(0, 500), finished_at: new Date().toISOString() });
        recordScene(db.auditDir(job.auditId), { agent: "system", type: "end", ok: false, text: e.message, action: "The audit failed" });
        emit(job.auditId, "failed", e.message.slice(0, 500), "error");
        events.emit(`audit:${job.auditId}`, { stage: "failed", message: e.message, done: true });
      })
      .finally(() => {
        running--;
        pump();
      });
  }
}

export function queueState() {
  return { running, queued: pending.length };
}
