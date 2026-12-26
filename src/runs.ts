import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import * as db from "./db.js";
import { getFix, setFixStatus } from "./fixes.js";
import { readRecheck } from "./recheck.js";
import { buildIdeaPrompts, type IdeaPromptRecord } from "./report/ideaPrompts.js";
import { toMarkdown } from "./report/markdown.js";
import { RUBRICS, type IdeaGoal } from "./ideas.js";
import { dayOf, readPlans, testing } from "./plan.js";
import { readTests, testsMarkdown } from "./retest.js";
import { readScene, recordScene, SCENE_FILE, sceneFromIdeas, sceneFromReport, type IdeaRecord, type SceneEvent } from "./scene.js";
import type { AuditReport, Evidence } from "./types.js";

/** Audits and idea sessions as the office page sees them. */
export type RunKind = "audit" | "idea" | "fix" | "recheck";
export interface Run { kind: RunKind; id: string; title: string; status: "running" | "completed" | "failed"; createdAt: string; score: number | null; /** For a brainstorm: its best idea. */ best?: { title: string; total: number }; /** For an idea somebody brought: how that one did. */ own?: { total: number; picked: boolean }; /** An idea being tried out with real people this week. */ testing?: { ideaId: string; title: string; day: number; asked: number } }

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
  const week = rec && testing(dir), trying = week ? { testing: { ...week, title: rec.ideas.find((i) => i.id === week.ideaId)?.title ?? "" } } : {};
  const goal = rec?.profile.goal ?? (/startup/i.test(events[0]?.action ?? "") ? "startup" : "passion");
  if (rec?.profile.ownIdea) {
    const total = ideaTotals(dir, rec)("I1");
    return { kind, id, title: `${goal === "startup" ? "Startup idea" : "Passion project"}: ${rec.ideas[0]?.title ?? ""}`, status: "completed", createdAt: rec.createdAt, score: null, own: { total, picked: rec.verdict.picks.some((p) => p.idea_id === "I1") }, ...trying };
  }
  const about = String(rec?.profile.interests ?? "").replace(/\s+/g, " ").trim(), name = /^Judging/.test(events[0]?.action ?? "") ? (goal === "startup" ? "Your startup idea" : "Your passion project") : goal === "startup" ? "Startup ideas" : "Passion-project ideas";
  return { kind, id, title: about ? `${name}: ${about.length > 60 ? `${about.slice(0, 60).replace(/\s+\S*$/, "").replace(/[.,;:]+$/, "")}…` : about}` : name, status: rec ? "completed" : alive ? "running" : "failed", createdAt: rec?.createdAt ?? events[0]?.at ?? "", score: null, ...(rec ? { best: bestIdea(dir, rec) } : {}), ...trying };
}

/** An idea's score, counting what was reported about its test. */
function ideaTotals(dir: string, rec: IdeaRecord) {
  const tests = readTests(dir);
  return (id: string) => tests.filter((t) => t.ideaId === id).at(-1)?.total ?? rec.verdict.ratings?.find((r) => r.idea_id === id)?.total ?? 0;
}
/** The highest score among the ideas worth testing. */
function bestIdea(dir: string, rec: IdeaRecord): Run["best"] {
  const total = ideaTotals(dir, rec);
  const all = rec.verdict.picks.map((p) => ({ title: rec.ideas.find((i) => i.id === p.idea_id)?.title ?? "", total: total(p.idea_id) }));
  return all.sort((a, b) => b.total - a.total)[0];
}

/** One idea on the "Your ideas" page. */
export interface ShelfIdea { runId: string; ideaId: string; title: string; pitch: string; goal: IdeaGoal; /** Something they thought of themselves. */ own: boolean; total: number; state: "testing" | "worth" | "cut"; day?: number; /** The critic's decision after the last test. */ decision?: string; next?: string; at: string }
/** Every idea from every finished brainstorm, best first. Made from what's already saved. */
export function allIdeas(): ShelfIdea[] {
  const root = path.join(config.dataDir, FOLDER.idea), out: ShelfIdea[] = [];
  for (const runId of fs.existsSync(root) ? fs.readdirSync(root) : []) {
    const dir = runDir("idea", runId), rec = dir && ideaRecord(dir);
    if (!rec) continue;
    const total = ideaTotals(dir, rec), tests = readTests(dir), plans = readPlans(dir).filter((p) => !p.judgedAt);
    for (const i of rec.ideas) {
      const last = tests.filter((t) => t.ideaId === i.id).at(-1), plan = plans.find((p) => p.ideaId === i.id);
      // A test with real people outranks what the critic guessed before it
      const alive = last ? last.decision !== "stop" : rec.verdict.picks.some((p) => p.idea_id === i.id);
      out.push({ runId, ideaId: i.id, title: i.title, pitch: i.pitch, goal: rec.profile.goal as IdeaGoal, own: !!rec.profile.ownIdea && i.id === "I1", total: total(i.id), state: plan ? "testing" : alive ? "worth" : "cut", ...(plan ? { day: dayOf(plan.at) } : {}), ...(last ? { decision: last.decision, next: last.next } : {}), at: rec.createdAt });
    }
  }
  return out.sort((a, b) => b.total - a.total || b.at.localeCompare(a.at));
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
/** What the person typed, handed to the MCP server as it was, so it doesn't depend on the coordinator copying it out right. */
const formFile = (job: string) => path.join(config.dataDir, "jobs", `${job}.form.json`);
export function saveForm(job: string, form: object): void {
  fs.mkdirSync(path.dirname(formFile(job)), { recursive: true });
  fs.writeFileSync(formFile(job), JSON.stringify(form), { mode: 0o600 });
}
export function readForm(): Record<string, string> | null {
  const job = process.env.RUTHLESS_JOB ?? "";
  try {
    return ID.audit.test(job) ? JSON.parse(fs.readFileSync(formFile(job), "utf8")) : null;
  } catch {
    return null;
  }
}
export const dropForm = (job: string): void => fs.rmSync(formFile(job), { force: true });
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
  const tests = readTests(dir);
  return { ...rec, criteria: RUBRICS[rec.profile.goal as IdeaGoal]?.map(({ id, label }) => ({ id, label })) ?? [], tests, plans: readPlans(dir).filter((p) => !p.judgedAt).map((p) => ({ ...p, day: dayOf(p.at) })), prompts: buildIdeaPrompts(rec as unknown as IdeaPromptRecord, tests) };
}
export const recheckResult = (id: string) => { const dir = runDir("recheck", id); return dir ? readRecheck(dir) : null; };
export function reportText(kind: RunKind, id: string): string | null {
  const dir = runDir(kind, id);
  if (!dir || kind === "fix" || kind === "recheck") return null;
  if (kind === "idea") {
    const f = path.join(dir, "ideas.md");
    return fs.existsSync(f) ? fs.readFileSync(f, "utf8") + testsMarkdown(ideaRecord(dir) ?? { ideas: [] }, readTests(dir)) : null;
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
