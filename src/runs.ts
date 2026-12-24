import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import * as db from "./db.js";
import { getFix, setFixStatus } from "./fixes.js";
import { readRecheck } from "./recheck.js";
import { buildIdeaPrompts, type IdeaPromptRecord } from "./report/ideaPrompts.js";
import { toMarkdown } from "./report/markdown.js";
import { readScene, recordScene, SCENE_FILE, sceneFromIdeas, sceneFromReport, type IdeaRecord, type SceneEvent } from "./scene.js";
import type { AuditReport, Evidence } from "./types.js";

/** Audits and idea sessions as the office page sees them. */
export type RunKind = "audit" | "idea" | "fix" | "recheck";
export interface Run { kind: RunKind; id: string; title: string; status: "running" | "completed" | "failed"; createdAt: string; score: number | null }

const ID: Record<RunKind, RegExp> = { audit: /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, idea: /^[a-f0-9]{8}$/, fix: /^[a-f0-9]{8}$/, recheck: /^[a-f0-9]{8}$/ };
const FOLDER: Record<RunKind, string> = { audit: "audits", idea: "ideas", fix: "fixes", recheck: "rechecks" };
export function runDir(kind: string, id: string): string | null {
  if (!Object.hasOwn(ID, kind) || !ID[kind as RunKind].test(id)) return null;
  const dir = path.join(config.dataDir, FOLDER[kind as RunKind], id);
  return fs.existsSync(dir) ? dir : null;
}

function ideaRecord(dir: string): (IdeaRecord & { createdAt: string }) | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "ideas.json"), "utf8"));
  } catch {
    return null;
  }
}

/** A closed Claude Code window never writes an end, so an old quiet session isn't "running". */
function quietlyDied(dir: string, events: SceneEvent[]): boolean {
  const last = events.at(-1);
  return !last || last.type === "end" || Date.now() - fs.statSync(path.join(dir, SCENE_FILE)).mtimeMs >= config.audit.maxAuditMs;
}

export function getRun(kind: RunKind, id: string): Run | null {
  const dir = runDir(kind, id);
  if (!dir) return null;
  if (kind === "audit") {
    const a = db.getAudit(id);
    return a ? { kind, id, title: a.url, status: a.status === "queued" ? "running" : a.status, createdAt: a.created_at, score: a.combined_score } : null;
  }
  const { events } = readScene(dir);
  if (kind === "fix") {
    const f = getFix(id);
    return f ? { kind, id, title: `Fixing ${f.url.replace(/^https?:\/\/(www\.)?|\/$/g, "")}`, status: f.status === "running" && !quietlyDied(dir, events) ? "running" : f.status === "completed" ? "completed" : "failed", createdAt: f.createdAt, score: null } : null;
  }
  if (kind === "recheck") {
    const r = readRecheck(dir);
    if (!r && !events.length) return null;
    return { kind, id, title: `Re-check of ${(r?.url ?? events[0]?.url ?? "a website").replace(/^https?:\/\/(www\.)?|\/$/g, "")}`, status: r ? "completed" : quietlyDied(dir, events) ? "failed" : "running", createdAt: r?.createdAt ?? events[0]?.at ?? "", score: null };
  }
  const rec = ideaRecord(dir);
  if (!rec && !events.length) return null;
  const alive = !quietlyDied(dir, events);
  const goal = rec?.profile.goal ?? (/startup/i.test(events[0]?.action ?? "") ? "startup" : "passion");
  return { kind, id, title: goal === "startup" ? "Startup ideas" : "Passion-project ideas", status: rec ? "completed" : alive ? "running" : "failed", createdAt: rec?.createdAt ?? events[0]?.at ?? "", score: null };
}

export function listRuns(limit = 30): Run[] {
  const all = (kind: RunKind) => { const d = path.join(config.dataDir, FOLDER[kind]); return fs.existsSync(d) ? fs.readdirSync(d).map((id) => getRun(kind, id)) : []; };
  return [...db.recentAuditIds(limit).map((id) => getRun("audit", id)), ...all("idea"), ...all("fix"), ...all("recheck")]
    .filter((r): r is Run => !!r)
    .sort((a, b) => Number(b.status === "running") - Number(a.status === "running") || b.createdAt.localeCompare(a.createdAt))
    .slice(0, limit);
}

// ---------- runs started from the office page ----------
const jobFile = (job: string) => path.join(config.dataDir, "jobs", `${job}.json`);
/** Called where a run is created (the MCP server), so the page that asked for it knows which one to show. */
export function linkJob(kind: RunKind, id: string): void {
  const job = process.env.RUTHLESS_JOB ?? "";
  if (!ID.audit.test(job)) return;
  fs.mkdirSync(path.dirname(jobFile(job)), { recursive: true });
  fs.writeFileSync(jobFile(job), JSON.stringify({ kind, id }));
}
/** What the critic gets back when the office page already shows the result: nothing worth retyping. */
export const ON_SCREEN = "Saved. The owner already sees the full result on their screen, so reply with only this word: Finished.";

/** What one run used. fiveHour is the share of the plan's 5-hour limit that went during it (0 to 1). */
export interface RunUsage { fiveHour: number | null; read: number; reread: number; written: number; listPrice: number; byKey?: boolean; models: string[] }
export const saveRunUsage = (kind: RunKind, id: string, u: RunUsage): void => { const d = runDir(kind, id); if (d) fs.writeFileSync(path.join(d, "usage.json"), JSON.stringify(u, null, 2)); };
export function runUsage(kind: string, id: string): RunUsage | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(runDir(kind, id)!, "usage.json"), "utf8"));
  } catch {
    return null;
  }
}
export function linkedRun(job: string): { kind: RunKind; id: string } | null {
  try {
    return JSON.parse(fs.readFileSync(jobFile(job), "utf8"));
  } catch {
    return null;
  }
}
/** The program behind a run is gone: say so, instead of leaving it "running" until it times out. */
export function failRun(kind: RunKind, id: string, why: string): void {
  const dir = runDir(kind, id);
  if (!dir || getRun(kind, id)?.status === "completed") return;
  if (kind === "audit") db.updateAudit(id, { status: "failed", error: why, finished_at: new Date().toISOString() });
  if (kind === "fix") setFixStatus(id, "failed");
  if (readScene(dir).events.at(-1)?.type !== "end") recordScene(dir, { agent: "system", type: "end", ok: false, action: why });
}

/** Deletes everything kept about a run: pictures, report, questions, and for a fix the originals Undo needs. False if there's no such run. */
export function deleteRun(kind: string, id: string): boolean {
  if (!Object.hasOwn(ID, kind) || !ID[kind as RunKind].test(id)) return false;
  const dir = runDir(kind, id), row = kind === "audit" && !!db.getAudit(id);
  if (!dir && !row) return false;
  if (kind === "audit" ? ["queued", "running"].includes(db.getAudit(id)?.status ?? "") : getRun(kind as RunKind, id)?.status === "running") throw new Error("This run is still going. Stop it or wait for it to finish, then delete it.");
  // Files first: if that fails, the run is still listed and can be deleted again
  if (dir) fs.rmSync(dir, { recursive: true, force: true });
  if (row) db.deleteAudit(id);
  return true;
}

export function ideaResult(id: string): unknown {
  const dir = runDir("idea", id);
  const rec = dir && ideaRecord(dir);
  if (!rec) return null;
  // Built when asked for, so sessions from before there were prompts have them too
  return { ...rec, prompts: buildIdeaPrompts(rec as unknown as IdeaPromptRecord) };
}
export const recheckResult = (id: string) => { const dir = runDir("recheck", id); return dir ? readRecheck(dir) : null; };
export function reportText(kind: RunKind, id: string): string | null {
  const dir = runDir(kind, id);
  if (!dir || kind === "fix" || kind === "recheck") return null;
  if (kind === "idea") {
    const f = path.join(dir, "ideas.md");
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
  }
  const a = db.getAudit(id);
  return a?.report ? toMarkdown(JSON.parse(a.report) as AuditReport, JSON.parse(a.evidence ?? "[]") as Evidence[], id) : null;
}

/** The whole scene: what was recorded, or for older finished runs, rebuilt from the saved report. */
export function loadScene(kind: RunKind, id: string): { events: SceneEvent[]; rebuilt: boolean } {
  const dir = runDir(kind, id);
  if (!dir) return { events: [], rebuilt: false };
  const { events } = readScene(dir);
  if (events.length || kind === "fix" || kind === "recheck") return { events, rebuilt: false };
  if (kind === "idea") {
    const rec = ideaRecord(dir);
    return { events: rec ? sceneFromIdeas(rec) : [], rebuilt: true };
  }
  const a = db.getAudit(id);
  return { events: a?.report ? sceneFromReport(JSON.parse(a.report) as AuditReport, JSON.parse(a.evidence ?? "[]") as Evidence[]) : [], rebuilt: true };
}
