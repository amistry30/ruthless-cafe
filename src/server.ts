import express, { type NextFunction, type Request, type Response } from "express";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { config } from "./config.js";
import * as db from "./db.js";
import { providerStatus } from "./providers/index.js";
import { enqueueAudit, events, queueState } from "./queue.js";
import { buildFixPrompts, fixPromptsMarkdown } from "./report/fixPrompts.js";
import { shareName, toShareable } from "./report/share.js";
import { ideaShareName, ideaToShare } from "./report/shareIdea.js";
import { toMarkdown } from "./report/markdown.js";
import { ask, auditPrompt, chat, currentJob, findClaude, findReason, ideaPrompt, JobError, lastUsage, planWeek, retest, shutdownJobs, startFix, startJob, stopAsking, stopJob } from "./jobs.js";
import { applyFix, canPick, changes, FixError, getFix, pickFolder, undoFix } from "./fixes.js";
import { pay, setPay } from "./pay.js";
import { activePlan, dayOf, filledIn, saveSheet, Sheet } from "./plan.js";
import { canReason, MAX_KNOWS, readReason } from "./reason.js";
import { MAX_HAPPENED } from "./retest.js";
import { allIdeas, deleteRun, getRun, ideaResult, listRuns, loadScene, recheckResult, runDir, runUsage, type RunKind } from "./runs.js";
import { readScene } from "./scene.js";
import { BlockedUrlError, validateAuditTarget } from "./security/urlGuard.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));

app.use((_req, res, next) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  next();
});

// On a cafe only this computer can reach, a website that points its own name at 127.0.0.1 (DNS
// rebinding) still sends that name as the Host. Without this it could read past reports.
const LOOPBACK = ["127.0.0.1", "localhost", "::1"];
const onlyMe = LOOPBACK.includes(config.host);
const myHosts = [`127.0.0.1:${config.port}`, `localhost:${config.port}`, `[::1]:${config.port}`];
app.use((req, res, next) => {
  if (onlyMe && !myHosts.includes(req.headers.host ?? "")) return void res.status(403).json({ error: `refused: open the cafe at http://${myHosts[0]}/` });
  next();
});

// ---------- optional access token (set APP_ACCESS_TOKEN when deploying) ----------
const tokenHash = config.accessToken ? crypto.createHash("sha256").update(config.accessToken).digest() : null;
function tokenOk(t: string | undefined): boolean {
  if (!tokenHash) return true;
  if (!t) return false;
  return crypto.timingSafeEqual(crypto.createHash("sha256").update(t).digest(), tokenHash);
}
function readCookie(req: Request, name: string): string | undefined {
  const m = (req.headers.cookie ?? "").split(";").map((s) => s.trim()).find((s) => s.startsWith(`${name}=`));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : undefined;
}
function requireAuth(req: Request, res: Response, next: NextFunction) {
  const bearer = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (tokenOk(bearer) || tokenOk(readCookie(req, "ruthless_token"))) return next();
  res.status(401).json({ error: "unauthorized" });
}
app.post("/api/login", (req, res) => {
  const t = String(req.body?.token ?? "");
  if (!tokenOk(t)) return void res.status(401).json({ error: "wrong token" });
  res.setHeader("Set-Cookie", `ruthless_token=${encodeURIComponent(t)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${req.secure ? "; Secure" : ""}`);
  res.json({ ok: true });
});
app.get("/api/auth", (req, res) => res.json({ required: !!tokenHash, ok: tokenOk(req.headers.authorization?.replace(/^Bearer\s+/i, "")) || tokenOk(readCookie(req, "ruthless_token")) }));

app.use("/api", requireAuth);
app.use("/files", requireAuth);

// ---------- simple per-IP rate limit on audit creation ----------
const hits = new Map<string, number[]>();
function rateLimit(req: Request, res: Response, next: NextFunction) {
  const ip = req.ip ?? "unknown";
  const nowMs = Date.now();
  const list = (hits.get(ip) ?? []).filter((t) => nowMs - t < 60 * 60 * 1000);
  if (list.length >= 30) return void res.status(429).json({ error: "Too many audits from this address in the last hour." });
  list.push(nowMs);
  hits.set(ip, list);
  next();
}

// ---------- API ----------
app.get("/api/config", (_req, res) => res.json({ ...providerStatus(), queue: queueState() }));

const NewAudit = z.object({
  url: z.string().min(3).max(2000),
  competitorUrls: z.array(z.string().max(2000)).max(5).optional(),
  customTasks: z.array(z.string().max(300)).max(5).optional(),
});

app.post("/api/audits", rateLimit, async (req, res) => {
  const parsed = NewAudit.safeParse(req.body);
  if (!parsed.success) return void res.status(400).json({ error: "Invalid request", details: parsed.error.issues.map((i) => i.message) });
  try {
    const url = await validateAuditTarget(parsed.data.url);
    const competitorUrls: string[] = [];
    for (const c of parsed.data.competitorUrls ?? []) {
      if (!c.trim()) continue;
      competitorUrls.push(await validateAuditTarget(c));
    }
    const customTasks = (parsed.data.customTasks ?? []).map((t) => t.trim()).filter(Boolean);
    res.status(202).json(enqueueAudit(url, { customTasks, competitorUrls }));
  } catch (e) {
    if (e instanceof BlockedUrlError) return void res.status(400).json({ error: `That address can't be audited: ${e.reason}` });
    res.status(400).json({ error: (e as Error).message });
  }
});

function auditPayload(id: string) {
  const a = db.getAudit(id);
  if (!a) return null;
  const site = db.getSite(a.site_id);
  return {
    id: a.id,
    siteId: a.site_id,
    origin: site?.origin,
    url: a.url,
    status: a.status,
    stage: a.stage,
    createdAt: a.created_at,
    finishedAt: a.finished_at,
    error: a.error,
    log: JSON.parse(a.log),
    report: a.report ? JSON.parse(a.report) : null,
    evidence: a.evidence ? JSON.parse(a.evidence) : [],
  };
}

app.get("/api/audits/:id", (req, res) => {
  const p = auditPayload(req.params.id);
  if (!p) return void res.status(404).json({ error: "There's no such report. It may have been deleted." });
  res.json({ ...p, canReason: canReason(p.report), reason: readReason(runDir("audit", p.id)) });
});

app.get("/api/audits/:id/report.md", (req, res) => {
  const p = auditPayload(req.params.id);
  if (!p?.report) return void res.status(404).send("There's no such report. It may have been deleted.");
  res.type("text/markdown").setHeader("Content-Disposition", `attachment; filename="ruthless-${p.id.slice(0, 8)}.md"`);
  res.send(toMarkdown(p.report, p.evidence, p.id));
});

app.get("/api/audits/:id/share", (req, res) => {
  const p = auditPayload(req.params.id);
  if (!p?.report) return void res.status(404).send("There's no such report. It may have been deleted.");
  res.type("text/html").setHeader("Content-Disposition", `attachment; filename="${shareName(p.report)}"`);
  res.send(toShareable(p.report, p.evidence, db.auditDir(p.id)));
});

app.get("/api/audits/:id/prompts", (req, res) => {
  const p = auditPayload(req.params.id);
  if (!p?.report) return void res.status(404).json({ error: "There's no such report. It may have been deleted." });
  res.json(buildFixPrompts(p.report, p.evidence, p.id));
});

app.get("/api/audits/:id/prompts.md", (req, res) => {
  const p = auditPayload(req.params.id);
  if (!p?.report) return void res.status(404).send("There's no such report. It may have been deleted.");
  res.type("text/markdown").setHeader("Content-Disposition", `attachment; filename="ruthless-fix-prompts-${p.id.slice(0, 8)}.md"`);
  res.send(fixPromptsMarkdown(buildFixPrompts(p.report, p.evidence, p.id)));
});

app.get("/api/audits/:id/events", (req, res) => {
  const a = db.getAudit(req.params.id);
  if (!a) return void res.status(404).end();
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  for (const entry of JSON.parse(a.log)) send(entry);
  if (a.status === "completed" || a.status === "failed") {
    send({ stage: a.status === "completed" ? "done" : "failed", message: a.error ?? "complete", done: true });
    return void res.end();
  }
  const key = `audit:${a.id}`;
  const listener = (entry: { done?: boolean }) => {
    send(entry);
    if (entry.done) cleanup();
  };
  const ping = setInterval(() => res.write(": ping\n\n"), 15000);
  const cleanup = () => {
    clearInterval(ping);
    events.off(key, listener);
    res.end();
  };
  events.on(key, listener);
  req.on("close", cleanup);
});

app.get("/api/sites", (_req, res) => res.json(db.listSites()));

app.get("/api/sites/:id", (req, res) => {
  const site = db.getSite(Number(req.params.id));
  if (!site) return void res.status(404).json({ error: "There's no such site. It may have been deleted." });
  const audits = db.listAuditsForSite(site.id).map((a) => {
    const row = a as Record<string, unknown>;
    return { ...row, persona_scores: row.persona_scores ? JSON.parse(String(row.persona_scores)) : null };
  });
  res.json({ id: site.id, origin: site.origin, customTasks: JSON.parse(site.custom_tasks), competitorUrls: JSON.parse(site.competitor_urls), audits });
});

// ---------- the office: watch agents live or replay them ----------
app.get("/api/ideas", (_req, res) => res.json(allIdeas()));

// The page asks for everything once, then only looks for what's new
app.get("/api/runs", (req, res) => res.json(listRuns(req.query.all ? 100_000 : 30)));

app.get("/api/runs/:kind/:id/scene", (req, res) => {
  const { kind, id } = req.params;
  const run = runDir(kind, id) && getRun(kind as RunKind, id);
  if (!run) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  res.json({ ...run, ...loadScene(run.kind, id) });
});

app.get("/api/runs/:kind/:id/live", (req, res) => {
  const { kind, id } = req.params;
  const dir = runDir(kind, id);
  if (!dir || !getRun(kind as RunKind, id)) return void res.status(404).end();
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  // Skip what the page already has: ?from=N, or after a dropped connection the last id it saw
  let skip = Math.max(0, Number(req.headers["last-event-id"] ?? req.query.from) || 0);
  let offset = 0, seq = 0, idle = 0;
  const stop = () => { clearInterval(timer); res.end(); };
  const poll = () => {
    const next = readScene(dir, offset);
    offset = next.offset;
    for (const e of next.events) {
      seq++;
      if (seq <= skip) { if (e.type !== "end") continue; }
      res.write(`id: ${seq}\ndata: ${JSON.stringify(e)}\n\n`);
      if (e.type === "end") return stop();
    }
    if (next.events.length) idle = 0;
    else if (++idle % 10 === 0) {
      res.write(": ping\n\n");
      // The program running it died without saying so
      const run = getRun(kind as RunKind, id);
      if (run?.status !== "running") { res.write(`data: ${JSON.stringify({ agent: "system", type: "end", ok: run?.status === "completed", action: run?.status === "completed" ? "Finished" : "This run stopped" })}\n\n`); stop(); }
    }
  };
  const timer = setInterval(poll, 500);
  req.on("close", () => clearInterval(timer));
  poll();
});

app.get("/api/runs/:kind/:id/result", (req, res) => {
  const { kind, id } = req.params;
  const r = kind === "idea" ? ideaResult(id) : kind === "recheck" ? recheckResult(id) : null;
  if (!r) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  res.json(r);
});

// ---------- starting agents from the page ----------
// This starts a program on the computer, using the person's own Claude plan. So it only exists on a
// dashboard nobody else can reach, and only for this page: a website open in another tab can send
// requests to 127.0.0.1 too, but it can't fake the Origin header.
function localOnly(req: Request, res: Response, next: NextFunction) {
  const { host, origin } = req.headers;
  const site = req.headers["sec-fetch-site"];
  if (!onlyMe) return void res.status(404).json({ error: "This only works on the computer Ruthless runs on." });
  if (!myHosts.includes(host ?? "") || (origin && origin !== `http://${host}`) || (site && site !== "same-origin" && site !== "none")) return void res.status(403).json({ error: "refused: this request didn't come from the Ruthless page" });
  next();
}
const jobFail = (res: Response, e: unknown) => {
  if (e instanceof BlockedUrlError) return void res.status(400).json({ error: `That address can't be audited: ${e.reason}` });
  res.status(e instanceof JobError ? 409 : 400).json({ error: (e as Error).message });
};
const Short = z.string().max(600).optional();
const BOXES: Record<string, string> = { ownIdea: "What's your idea?", interests: "What are you interested in?", skills: "What can you do?", time: "How much time do you have?", constraints: "Anything else?" };
const tooLong = (e: z.ZodError) => { const i = e.issues.find((x) => x.code === "too_big" && BOXES[String(x.path[0])]); return i && `“${BOXES[String(i.path[0])]}” is too long. Keep it under ${(i as { maximum?: number }).maximum?.toLocaleString("en")} characters.`; };
const NewJob = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("audit"), url: z.string().min(3).max(2000), tasks: z.array(z.string().max(300)).max(5).optional(), fresh: z.boolean().optional() }),
  z.object({ kind: z.literal("recheck"), auditId: z.string().uuid() }),
  z.object({ kind: z.literal("idea"), goal: z.enum(["startup", "passion"]), interests: z.string().trim().min(3).max(1500).optional(), ownIdea: z.string().trim().min(15).max(1500).optional(), skills: Short, time: Short, constraints: Short }).refine((d) => d.ownIdea || d.interests),
]);

app.get("/api/runs/idea/:id/share/:ideaId", (req, res) => {
  const d = ideaResult(String(req.params.id)) as Parameters<typeof ideaToShare>[0] | null, html = d && ideaToShare(d, String(req.params.ideaId));
  if (!html) return void res.status(404).send("There's no such run. It may have been deleted.");
  res.type("text/html").setHeader("Content-Disposition", `attachment; filename="${ideaShareName(d, String(req.params.ideaId))}"`);
  res.send(html);
});
app.get("/api/runs/:kind/:id/usage", (req, res) => res.json(runUsage(String(req.params.kind), String(req.params.id))));

app.get("/api/jobs/current", (_req, res) => res.json({ enabled: onlyMe, installed: onlyMe && !!findClaude(), canPick: onlyMe && canPick, job: onlyMe ? currentJob() : null, usage: lastUsage(), pay: onlyMe ? pay() : null }));

app.post("/api/pay", localOnly, (req, res) => {
  const p = z.object({ with: z.enum(["plan", "key"]), key: z.string().max(400).optional(), forget: z.boolean().optional() }).safeParse(req.body);
  if (!p.success) return void res.status(400).json({ error: "Choose how to pay first." });
  try { res.json(setPay(p.data)); } catch (e) { res.status(400).json({ error: (e as Error).message }); }
});

app.post("/api/jobs", localOnly, async (req, res) => {
  const p = NewJob.safeParse(req.body);
  if (!p.success) return void res.status(400).json({ error: req.body?.kind !== "idea" ? "Enter a website address first." : tooLong(p.error) ?? ("ownIdea" in req.body ? "Describe your idea first, in a sentence or two." : "Tell the agents what you're interested in first.") });
  try {
    if (p.data.kind === "idea") return void res.status(202).json(startJob("idea", p.data.ownIdea ? "Your idea" : p.data.goal === "startup" ? "Startup ideas" : "Passion-project ideas", ideaPrompt(p.data), undefined, p.data));
    if (p.data.kind === "recheck") {
      const a = db.getAudit(p.data.auditId);
      if (!a?.report) return void res.status(404).json({ error: "That audit has no result to re-check." });
      return void res.status(202).json(startJob("recheck", a.url, `AUDIT ID: ${a.id}`));
    }
    const url = await validateAuditTarget(p.data.url);
    res.status(202).json(startJob("audit", url, auditPrompt(url, (p.data.tasks ?? []).filter((t) => t.trim()), p.data.fresh)));
  } catch (e) {
    jobFail(res, e);
  }
});

app.post("/api/jobs/:id/stop", localOnly, (req, res) => {
  if (!stopJob(String(req.params.id))) return void res.status(409).json({ error: "That run has already ended." });
  res.json({ ok: true });
});

// ---------- fixing a website's code: on a copy, reviewed here, then applied ----------
let picking = false;
app.post("/api/folder", localOnly, async (_req, res) => {
  if (!canPick) return void res.status(404).json({ error: "Paste the folder's path instead." });
  if (picking) return void res.status(409).json({ error: "A folder window is already open. It may be behind this one." });
  picking = true;
  try { res.json({ folder: await pickFolder() }); } finally { picking = false; }
});

app.post("/api/fixes", localOnly, (req, res) => {
  const p = z.object({ auditId: z.string(), folder: z.string().max(2000) }).safeParse(req.body);
  const a = p.success && runDir("audit", p.data.auditId) ? db.getAudit(p.data.auditId) : null;
  if (!p.success || !a?.report) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  try {
    const { combined } = buildFixPrompts(JSON.parse(a.report), JSON.parse(a.evidence ?? "[]"), a.id);
    res.status(202).json(startFix({ id: a.id, url: a.url, prompt: combined.prompt }, p.data.folder));
  } catch (e) {
    res.status(e instanceof JobError ? 409 : e instanceof FixError ? 400 : 500).json({ error: e instanceof JobError || e instanceof FixError ? e.message : `The folder couldn't be copied: ${(e as Error).message}` });
  }
});

/** Shows the person's own code, so it's as private as starting a run. */
app.get("/api/fixes/:id", localOnly, (req, res) => {
  const id = String(req.params.id);
  const fix = runDir("fix", id) && getFix(id);
  if (!fix) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  const { applied: _applied, ...rest } = fix;
  res.json({ ...rest, changes: fix.status === "completed" ? changes(id) : [] });
});
for (const [what, run] of [["apply", (id: string, files: string[]) => applyFix(id, files)], ["undo", (id: string) => undoFix(id)]] as const) {
  app.post(`/api/fixes/:id/${what}`, localOnly, (req, res) => {
    const id = String(req.params.id), files = z.array(z.string()).max(5000).catch([]).parse(req.body?.files);
    if (!runDir("fix", id)) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
    try { res.json(run(id, files)); } catch (e) { res.status(e instanceof FixError ? 409 : 500).json({ error: (e as Error).message }); }
  });
}

app.delete("/api/runs/:kind/:id", localOnly, (req, res) => {
  // A re-check or a fix may be reading the very run being deleted
  if (currentJob()?.status === "running") return void res.status(409).json({ error: "Something is still running. Wait for it to finish, then delete this." });
  try {
    if (!deleteRun(String(req.params.kind), String(req.params.id))) return void res.status(404).json({ error: "This run was already deleted." });
    res.json({ ok: true });
  } catch (e) {
    res.status(409).json({ error: (e as Error).message });
  }
});

app.get("/api/runs/:kind/:id/chat", (req, res) => {
  const { kind, id } = req.params;
  res.json(runDir(kind, id) ? chat(kind as RunKind, id) : []);
});

app.post("/api/runs/:kind/:id/ask", localOnly, async (req, res) => {
  const { kind, id } = req.params as { kind: string; id: string };
  const q = z.string().trim().min(2).max(1000).safeParse(req.body?.question);
  if (!q.success) return void res.status(400).json({ error: "Type a question first." });
  if (!runDir(kind, id)) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  // One JSON object per line: {text} as it's written, then {done} or {error}
  const send = (o: unknown) => { if (!res.headersSent) res.writeHead(200, { "Content-Type": "application/x-ndjson", "Cache-Control": "no-cache" }); res.write(`${JSON.stringify(o)}\n`); };
  let over = false;
  res.on("close", () => { if (!over) stopAsking(); });
  try {
    const answer = await ask(kind as RunKind, id, q.data, (text) => send({ text }));
    send({ done: answer });
  } catch (e) {
    send({ error: (e as Error).message });
  }
  over = true;
  res.end();
});

app.post("/api/audits/:id/reason", localOnly, async (req, res) => {
  const p = auditPayload(String(req.params.id)), knows = z.string().trim().max(MAX_KNOWS).default("").safeParse(req.body?.knows);
  if (!p?.report) return void res.status(404).json({ error: "There's no such report. It may have been deleted." });
  if (!knows.success) return void res.status(400).json({ error: `Keep it under ${MAX_KNOWS} characters.` });
  let over = false;
  res.on("close", () => { if (!over) stopAsking(); });
  try { res.json(await findReason(p.id, p.report, knows.data)); } catch (e) { jobFail(res, e); }
  over = true;
});

const IdeaId = z.string().regex(/^I\d{1,2}$/);
app.post("/api/runs/idea/:id/plans", localOnly, async (req, res) => {
  const id = String(req.params.id), ideaId = IdeaId.safeParse(req.body?.ideaId), dir = runDir("idea", id);
  if (!dir || !ideaId.success) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  const now = activePlan(dir, ideaId.data);
  if (now && filledIn(now)) return void res.status(409).json({ error: "You've already written results on this week's sheet. Get a new score first, then plan the next week." });
  let over = false;
  res.on("close", () => { if (!over) stopAsking(); });
  try { const p = await planWeek(id, ideaId.data); res.json({ ...p, day: dayOf(p.at) }); } catch (e) { jobFail(res, e); }
  over = true;
});
app.put("/api/runs/idea/:id/plans/:ideaId", localOnly, (req, res) => {
  const dir = runDir("idea", String(req.params.id)), sheet = Sheet.safeParse(req.body);
  if (!dir) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  if (!sheet.success) return void res.status(400).json({ error: "That's more than fits on the sheet, so it wasn't saved. Keep each note under 300 characters." });
  if (!saveSheet(dir, String(req.params.ideaId), sheet.data)) return void res.status(409).json({ error: "This week is over. Reload the page." });
  res.json({ ok: true });
});

app.post("/api/runs/idea/:id/tests", localOnly, async (req, res) => {
  const id = String(req.params.id), dir = runDir("idea", id);
  if (!dir) return void res.status(404).json({ error: "There's no such run. It may have been deleted." });
  const plan = IdeaId.safeParse(req.body?.ideaId).success ? activePlan(dir, req.body.ideaId) : undefined;
  const p = z.object({ ideaId: IdeaId, happened: z.string().trim().min(plan && filledIn(plan) ? 0 : 10).max(MAX_HAPPENED) }).safeParse(req.body);
  if (!p.success) return void res.status(400).json({ error: String(req.body?.happened ?? "").length > MAX_HAPPENED ? `Keep it under ${MAX_HAPPENED.toLocaleString("en")} characters.` : "Say what you did, how many people you asked and what they did." });
  let over = false;
  res.on("close", () => { if (!over) stopAsking(); });
  try { res.json(await retest(id, p.data.ideaId, p.data.happened)); } catch (e) { jobFail(res, e); }
  over = true;
});

app.get("/files/:kind/:id/:file", (req, res) => {
  const dir = ["idea", "recheck"].includes(req.params.kind) ? runDir(req.params.kind, req.params.id) : null;
  if (!dir || !/^[\w.-]+\.jpg$/.test(req.params.file)) return void res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.sendFile(path.resolve(dir, req.params.file), (err) => { if (err && !res.headersSent) res.status(404).end(); });
});

app.get("/files/:auditId/:file", (req, res) => {
  const { auditId, file } = req.params;
  if (!/^[a-f0-9-]{36}$/.test(auditId) || !/^[\w.-]+\.jpg$/.test(file)) return void res.status(400).end();
  const p = path.join(config.dataDir, "audits", auditId, file);
  if (!fs.existsSync(p)) return void res.status(404).end();
  res.setHeader("Cache-Control", "private, max-age=86400");
  res.sendFile(p);
});

app.use(express.static(path.join(here, "..", "public"), { index: "index.html" }));

db.markInterruptedAudits();
const cafe = `http://${onlyMe ? "127.0.0.1" : config.host}:${config.port}/`;
const openPage = () => {
  if (!process.argv.includes("--open")) return;
  const [cmd, args] = process.platform === "darwin" ? ["open", [cafe]] : process.platform === "win32" ? ["explorer", [cafe]] : ["xdg-open", [cafe]];
  spawn(cmd as string, args as string[], { stdio: "ignore", detached: true }).on("error", () => {}).unref();
};
const listening = app.listen(config.port, config.host, () => {
  const s = providerStatus();
  console.log(`Ruthless running at http://${config.host}:${config.port}`);
  console.log(`Ruthless Cafe is open: ${cafe}`);
  console.log(`AI provider: ${s.provider}${s.model ? ` (${s.model})` : ""} — mode: ${s.mode}`);
  if (s.originality !== "web-search") console.warn(`Originality scoring: ${s.originalityNote}`);
  if (config.security.allowPrivateHosts.length) console.warn(`WARNING: private-network allowlist active for ${config.security.allowPrivateHosts.join(", ")} (development only)`);
  if (!tokenHash && config.host !== "127.0.0.1" && config.host !== "localhost") console.warn("WARNING: listening publicly without APP_ACCESS_TOKEN — anyone can start audits.");
  openPage();
});
listening.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code !== "EADDRINUSE") throw e;
  console.error(`Port ${config.port} is already in use. If Ruthless is already running in another window, just open ${cafe}`);
  openPage();
  setTimeout(() => process.exit(1), 300);
});
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => void shutdownJobs().finally(() => process.exit(0)));
