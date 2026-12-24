import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type http from "node:http";

/**
 * Tests for the Claude Code subagent tools (src/mcp/tools.ts) and the agent definitions, run
 * against the local sample sites. Plays the part of the subagents by calling the tools directly.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-mcp-"));
process.env.DATA_DIR = dataDir;
process.env.ALLOW_PRIVATE_HOSTS = "127.0.0.1:4200,127.0.0.1:4201,127.0.0.1:4202,127.0.0.1:4203";
const postsLog = path.join(here, "sample-site", ".posts.log");

const { startSampleSite } = await import("./sample-site/serve.js");
const tools = await import("../src/mcp/tools.js");
const db = await import("../src/db.js");
const { allAgentFiles } = await import("../src/agents/templates.js");

const SITE = "http://127.0.0.1:4200/";
let servers: http.Server[] = [];
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");

const evaluation = (evidence: string[], originality: number | null) => ({
  first_impression: "A dog-walking service with prices up front.",
  verdict: "might use" as const,
  would_recommend: false,
  summary: "Clear, but thin on proof.",
  scores: {
    understanding: { points: 16, rationale: "Plain headline.", evidence },
    navigation: { points: 15, rationale: "Menu works.", evidence },
    accessibility: { points: 14, rationale: "Good focus outlines.", evidence },
    purpose: { points: 12, rationale: "Obvious.", evidence },
    trust: { points: 6, rationale: "One review only.", evidence },
    originality: { points: originality, rationale: "Many dog walkers exist.", evidence: [] },
  },
  findings: [
    { key: "thin-proof", title: "Only one testimonial", what_happened: "One review shown.", why_confusing: "Hard to trust.", visitor_thought: "Is that real?", abandonment_risk: "low" as const, fix: "Show 3-5 dated reviews.", fix_benefit: "Trust.", severity: "medium" as const, problem_type: "cognitive" as const, certainty: "observed" as const, evidence: [...evidence, "E999"], url: null, related_checks: [] },
    { key: "made-up", title: "Invented claim", what_happened: "No evidence at all.", why_confusing: "-", visitor_thought: "", abandonment_risk: "none" as const, fix: "-", fix_benefit: "-", severity: "low" as const, problem_type: "practical" as const, certainty: "observed" as const, evidence: ["E12345"], url: null, related_checks: ["not.a.real.check"] },
  ],
  abandonment_points: [],
});

const synthesis = (keys: string[], prev: string[] = []) => ({
  first_impressions: "Clear purpose.",
  biggest_problems: [...keys.slice(0, 3), "no-such-key"],
  accessibility: { technical: ["t"], practical: ["p"], cognitive: ["c"] },
  recommendations: { critical: [], high: [{ title: "Add reviews", solution: "Show reviews", benefit: "Trust", related_findings: ["thin-proof", "no-such-key"] }], medium: [], low: [] },
  final_verdict: "Excellent" as const,
  final_explanation: "Pretty good.",
  previous_findings_review: prev.map((k) => ({ key: k, status: "fixed-verified" as const, how: "the critic says so" })),
  progress_narrative: prev.length ? { improved: ["x"], worse: [], remaining: [], easier_to_use: "Yes", next_steps: ["y"] } : null,
});

before(async () => {
  fs.rmSync(postsLog, { force: true });
  servers = [await startSampleSite(4200, "v2"), await startSampleSite(4201, "v1")];
});
after(async () => {
  await tools.shutdownAll();
  servers.forEach((s) => s.close());
});

test("start_audit refuses private and metadata addresses", async () => {
  for (const u of ["http://169.254.169.254/", "http://localhost:3000/", "http://10.1.2.3/", "file:///etc/passwd"]) {
    await assert.rejects(tools.startAudit({ url: u }), u);
  }
});

test("full subagent audit: browse, refuse unsafe clicks, save, research, finalize, compare", { timeout: 300_000 }, async () => {
  // lead
  const start = await tools.startAudit({ url: SITE, customTasks: ["Find the price of a 60-minute walk"] });
  const auditId = start.auditId;
  assert.match(textOf(start), /AUDIT ID: /);
  assert.match(textOf(tools.getAuditContext({ auditId, role: "visitor", persona: "skeptical" })), /Find the price of a 60-minute walk/);
  assert.throws(() => tools.getAuditContext({ auditId, role: "visitor" }), /persona is required/);

  // skeptical visitor browses
  const open = await tools.openSession({ auditId, persona: "skeptical" });
  assert.ok(open.content.some((c) => c.type === "image"), "first screen comes with a screenshot");
  const first = Buffer.from((open.content.find((c) => c.type === "image") as { data: string }).data, "base64");
  const sof = first.indexOf(Buffer.from([0xff, 0xc0]));
  assert.ok(sof > 0 && first.readUInt16BE(sof + 7) < 1100, "the visitor gets a smaller picture than the report, which costs less to look at");
  const sid = open.sessionId;
  const l1 = textOf(await tools.look({ sessionId: sid }));
  const contact = /\[(r\d+)\] link "Contact"/.exec(l1)?.[1];
  assert.ok(contact, "element list includes the Contact link with an id");
  const a1 = await tools.act({ sessionId: sid, action: "click", elementId: contact, observation: "A dog walking site.", thought: "Who runs this?", confusion: null, confidence: 4 });
  assert.match(textOf(a1), /now on .*contact/);
  await assert.rejects(tools.act({ sessionId: sid, action: "scroll_down", observation: "o", thought: "t", confidence: 3 }), /look first/, "must look again after every action");
  const l2 = textOf(await tools.look({ sessionId: sid }));
  const send = /\[(r\d+)\] button "Send message"/.exec(l2)?.[1];
  assert.ok(send, "contact form's send button is listed");
  const a2 = await tools.act({ sessionId: sid, action: "click", elementId: send, observation: "A contact form.", thought: "Let me send a message.", confusion: "Will a real person get this?", confidence: 2 });
  assert.match(textOf(a2), /NOT CLICKED \(safety\)/, "sending a message to real people is refused");
  await tools.look({ sessionId: sid });
  const a3 = await tools.act({ sessionId: sid, action: "done", observation: "Found contact details.", thought: "Good enough.", confusion: null, confidence: 4 });
  assert.match(textOf(a3), /session closed/);
  await assert.rejects(tools.look({ sessionId: sid }), /closed session/);

  // skeptical saves scores; fabricated evidence is stripped
  const stepEvidence = ["E1"];
  const saved = textOf(tools.savePersonaResult({ auditId, persona: "skeptical", evaluation: evaluation(stepEvidence, 14) }));
  assert.match(saved, /Removed evidence IDs that don't exist: .*E999/);
  assert.match(saved, /1 marked unverified/);

  // researcher
  const v1 = await tools.visitSite({ auditId, url: "http://127.0.0.1:4201/", name: "SynergyPets", foundVia: "web-search", whatItOffers: "Pet care", source: "https://search.example/result" });
  assert.ok(v1.content.some((c) => c.type === "image"));
  const v2 = await tools.visitSite({ auditId, url: "http://127.0.0.1:4202/", name: "GhostWalk", foundVia: "web-search", whatItOffers: "Dog walks", source: "https://search.example/2" });
  assert.match(textOf(v2), /NOT verified/);
  await assert.rejects(tools.visitSite({ auditId, url: SITE, name: "self", foundVia: "web-search", whatItOffers: "-", source: "-" }), /audited site itself/);
  const rep = textOf(tools.saveCompetitorReport({
    auditId, problemSolved: "Booking dog walkers", method: "web search for dog walking Bristol",
    analysis: {
      relevance: [{ competitor: "SynergyPets", is_genuine_alternative: true, reason: "Same service" }, { competitor: "GhostWalk", is_genuine_alternative: true, reason: "-" }],
      comparison: [{ competitor: "SynergyPets", ease_of_use: "worse", accessibility: "worse", functionality: "same", clarity: "worse", differentiation: "none", value_proposition: "unclear" }],
      differentiation: "Clearer than the alternative.", underserved_audience: null, necessity_verdict: "Has an edge in clarity.", reason_to_exist: "weak",
      originality_points: 6, originality_rationale: "Same service as SynergyPets, explained more clearly.", facts: ["SynergyPets has a pop-up (observed)."], opinions: ["Clarity is a real edge."],
    },
  }));
  assert.match(rep, /Saved 1 verified alternatives \(SynergyPets\)/, "unreachable site dropped even though it was called relevant");
  assert.match(rep, /Originality anchor: 6\/15/);

  // critic
  const ctx = tools.getAuditContext({ auditId, role: "critic" });
  const ctxText = textOf(ctx);
  assert.ok(ctx.content.some((c) => c.type === "image"), "critic sees the homepage");
  assert.match(ctxText, /Persona results missing \(heuristic fallback will be used\): inexperienced, impatient/);
  const keys = [...ctxText.matchAll(/^([a-z0-9:.-]+) \| (?:critical|high|medium|low) \|/gm)].map((m) => m[1]);
  assert.ok(keys.includes("thin-proof"));
  const fin = await tools.finalizeAudit({ auditId, synthesis: synthesis(keys) });
  assert.match(textOf(fin), /FINAL: /);
  assert.ok(fs.existsSync(fin.reportPath) && fs.existsSync(fin.promptsPath));
  assert.throws(() => tools.getAuditContext({ auditId, role: "critic" }), /Unknown or already finished/);

  const row = db.getAudit(auditId)!;
  assert.equal(row.status, "completed");
  const report = JSON.parse(row.report!);
  assert.equal(report.mode, "subagents");
  const sk = report.personas.find((p: { persona: string }) => p.persona === "skeptical");
  assert.equal(sk.scores.originality.points, 9, "visitor's 14 pulled within ±3 of the researcher's anchor (6)");
  assert.ok(report.personas.every((p: { scores: { originality: { points: number | null } } }) => p.scores.originality.points !== null), "originality filled for heuristic-fallback visitors too");
  assert.ok(report.limitations.some((l: string) => /impatient visitor subagent did not save/.test(l)));
  assert.equal(report.journeys.find((j: { persona: string }) => j.persona === "skeptical").outcome, "succeeded");
  assert.equal(report.journeys.find((j: { persona: string }) => j.persona === "skeptical").steps.length, 3);
  assert.ok(!report.biggestProblems.includes("no-such-key"), "critic can't rank keys that don't exist");
  assert.notEqual(report.finalVerdict.verdict, "Excellent", "over-generous verdict corrected by the score");
  assert.ok(report.safetyStops.some((s: string) => /Send message/.test(s)));
  assert.ok(report.findings.find((f: { key: string }) => f.key === "made-up").certainty === "unverified");
  assert.deepEqual(report.findings.find((f: { key: string }) => f.key === "made-up").relatedChecks, []);
  assert.match(textOf(tools.getFixPrompts({})), /You're working in the codebase for my website http:\/\/127\.0\.0\.1:4200\//);
  assert.match(textOf(tools.getFixPrompts({ auditId, key: "thin-proof" })), /Only one testimonial/);

  // second audit of the same site gets a verified progress comparison
  const s2 = await tools.startAudit({ url: SITE });
  assert.match(textOf(s2), /Previous audit of this site/);
  assert.match(textOf(s2), /Custom tasks for the visitors: Find the price/, "saved tasks reused for comparability");
  // and reuses the research, with evidence that still leads somewhere
  assert.match(textOf(s2), /do NOT run competitor-researcher/);
  await assert.rejects(tools.visitSite({ auditId: s2.auditId, url: "http://127.0.0.1:4201/", name: "x", foundVia: "web-search", whatItOffers: "-", source: "-" }), /already has competitor research/);
  const prevKeys = report.findings.map((f: { key: string }) => f.key);
  const fin2 = await tools.finalizeAudit({ auditId: s2.auditId, synthesis: synthesis([], prevKeys) });
  assert.match(textOf(fin2), /Since the previous audit/);
  const r2 = JSON.parse(db.getAudit(s2.auditId)!.report!);
  assert.equal(r2.progress.previousAuditId, auditId);
  const [was, now] = [report, r2].map((x) => x.competitors);
  assert.deepEqual([now.originality, now.checkedAt, now.competitors.length], [was.originality, was.checkedAt, 1]);
  const seen = JSON.parse(db.getAudit(s2.auditId)!.evidence!).find((e: { id: string }) => e.id === now.competitors[0].observed.evidence);
  assert.match(seen.title, /^Similar site: SynergyPets \(seen \d{4}-\d\d-\d\d\)$/);
  assert.equal(seen.screenshot, now.competitors[0].observed.screenshot);
  assert.ok(fs.existsSync(path.join(db.auditDir(s2.auditId), seen.screenshot)));
  assert.ok(now.facts.some((f: string) => f.includes(`(evidence ${seen.id})`)));
  assert.ok(r2.limitations.some((l: string) => /research was reused/.test(l)));

  // but not when it no longer applies
  const { reuseResearch } = await import("../src/research/competitors.js");
  const { EvidenceLog } = await import("../src/engine/collect.js");
  const [title, h1, metaDescription] = [r2.competitors.pitch.split(" | ")].flat();
  const site = (over = {}) => ({ home: { snap: { title, h1s: [h1], metaDescription, ...over } } }) as never;
  const reuse = (over: object, r = site(), urls: string[] = []) => reuseResearch({ report: { competitors: { ...now, ...over } }, evidence: [] }, "/none", r, urls, new EvidenceLog(dataDir));
  assert.ok(reuse({}), "the control case is reused");
  const ago = (days: number) => ({ checkedAt: new Date(Date.now() - days * 86_400_000).toISOString() });
  assert.ok(reuse(ago(13)));
  for (const [what, r] of Object.entries({ old: reuse(ago(15)), undated: reuse({ checkedAt: undefined }), unscored: reuse({ originality: undefined }), limited: reuse({ limitation: "x" }), "new headline": reuse({}, site({ h1s: ["Now for cats"] })), "new competitor": reuse({}, site(), ["https://other.example/"]) })) assert.equal(r, null, what);
  const checkVerified = r2.progress.previousFindings.filter((p: { how: string }) => p.how.startsWith("Re-ran automated check"));
  assert.ok(checkVerified.every((p: { status: string }) => p.status === "fixed-verified"));
  assert.ok(!fs.existsSync(postsLog), "no form was ever submitted");
});

test("quick re-check: checks settle what they can, one visitor the rest, and nothing is fixed without proof", async () => {
  const url = "http://127.0.0.1:4203/";
  let site = await startSampleSite(4203, "v1");
  const { auditId } = await tools.startAudit({ url });
  const f = (key: string, related_checks: string[]) => ({ ...evaluation(["E1"], 5).findings[0], key, title: key, evidence: ["E1"], related_checks });
  tools.savePersonaResult({ auditId, persona: "skeptical", evaluation: { ...evaluation(["E1"], 5), findings: [f("vague-headline", []), f("no-prices", []), f("odd-wording", []), f("hides-in-a-pass", ["home.load-time"])] } });
  await tools.finalizeAudit({ auditId, synthesis: { ...synthesis([]), biggest_problems: ["vague-headline", "no-prices", "odd-wording"] } });
  const before = db.getAudit(auditId)!;
  site.closeAllConnections(); site.close();
  site = await startSampleSite(4203, "v2");
  try {
    const start = await tools.startRecheck({ auditId });
    const id = start.recheckId, said = textOf(start);
    for (const k of ["vague-headline", "no-prices", "odd-wording"]) assert.ok(said.includes(`[${k}]`), k);
    assert.throws(() => tools.getAuditContext({ auditId: id, role: "critic" }), /quick re-check/);
    await assert.rejects(tools.finalizeAudit({ auditId: id, synthesis: synthesis([]) }), /quick re-check/);
    await assert.rejects(tools.saveRecheck({ auditId: id, results: [] }), /Missing: vague-headline/);

    const s = await tools.openSession({ auditId: id, persona: "skeptical", viewport: "mobile" });
    assert.match(textOf(s), /mobile screen/);
    const step = textOf(await tools.act({ sessionId: s.sessionId, action: "done", observation: "Dog walking in Bristol", thought: "Clear now", confidence: 5 }));
    const mine = /Recorded as (E\d+)/.exec(step)![1];
    assert.match(step, /save_recheck/);
    const open = [...said.matchAll(/^\[([^\]]+)\]/gm)].map((m) => m[1]);
    assert.ok(open.length <= 8);
    const results = open.map((key) => ({ key, status: "fixed" as const, what_i_saw: "It says what they do.", evidence: key === "no-prices" ? ["E999"] : [mine] }));
    results.find((r) => r.key === "odd-wording")!.status = "still-there" as never;
    const out = textOf(await tools.saveRecheck({ auditId: id, results }));
    assert.match(out, /No score/);
    const r = (await import("../src/runs.js")).recheckResult(id)!;
    const by = Object.fromEntries(r.items.map((x) => [x.key, x]));
    assert.deepEqual([by["vague-headline"].status, by["no-prices"].status, by["odd-wording"].status], ["fixed", "cant-tell", "still-there"]);
    assert.match(by["no-prices"].how, /no evidence/);
    assert.ok(fs.existsSync(path.join(dataDir, "rechecks", id, by["vague-headline"].shot!)));
    assert.ok(r.items.some((x) => x.by === "check" && x.status === "fixed"));
    assert.notEqual(by["hides-in-a-pass"]?.by, "check", "a check that was already passing proves nothing");
    assert.deepEqual(db.getAudit(auditId), before, "the audit itself is untouched");
    assert.equal((db.listAuditsForSite(before.site_id) as unknown[]).length, 1, "and it isn't a new audit in the history");
  } finally { site.closeAllConnections(); site.close(); }
});

test("agent definitions: generated files are current, frontmatter valid, every tool exists", () => {
  const serverSrc = fs.readFileSync(path.join(root, "src/mcp/server.ts"), "utf8");
  const serverTools = new Set([...serverSrc.matchAll(/registerTool\(\s*"([a-z_]+)"/g)].map((m) => m[1]));
  assert.equal(serverTools.size, 22);
  const files = allAgentFiles();
  for (const [name, content] of Object.entries(files)) {
    const onDisk = fs.readFileSync(path.join(root, ".claude/agents", name), "utf8");
    assert.equal(onDisk, content, `.claude/agents/${name} is stale — run npm run agents:build`);
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(content)?.[1];
    assert.ok(fm, `${name} has frontmatter`);
    const fields = Object.fromEntries(fm.split("\n").map((l) => [l.slice(0, l.indexOf(":")), l.slice(l.indexOf(":") + 1).trim()]));
    assert.equal(fields.name, name.replace(/\.md$/, ""));
    assert.ok(fields.description.startsWith('"') && JSON.parse(fields.description).length > 40);
    assert.equal(fields.background, "false", "subagents run in the foreground so the lead waits for them");
    for (const t of fields.tools.split(",").map((x) => x.trim())) {
      if (t.startsWith("mcp__ruthless__")) assert.ok(serverTools.has(t.slice("mcp__ruthless__".length)), `${name}: unknown tool ${t}`);
      else assert.ok(["WebSearch", "WebFetch", "Read", "Edit", "Write", "Glob", "Grep", "Bash"].includes(t), `${name}: unexpected tool ${t}`);
    }
  }
  const visitors = Object.keys(files).filter((n) => n.startsWith("visitor-"));
  assert.deepEqual(visitors.sort(), ["visitor-impatient.md", "visitor-inexperienced.md", "visitor-skeptical.md"]);
  assert.ok(!/Edit|Write|Bash/.test(files["critic.md"].split("---")[1]), "critic cannot edit files");
  for (const skill of ["audit", "fix", "calibrate", "idea", "recheck"]) {
    const s = fs.readFileSync(path.join(root, ".claude/skills", skill, "SKILL.md"), "utf8");
    assert.match(s, new RegExp(`^---\\nname: ${skill}\\n`));
    for (const agent of [...s.matchAll(/`(visitor-[a-z]+|competitor-researcher|critic|fixer|rechecker|idea-[a-z]+)`/g)].map((m) => m[1])) {
      assert.ok(files[`${agent}.md`], `skill ${skill} names unknown agent ${agent}`);
    }
  }
});

test("MCP protocol: server starts over stdio and lists all tools", { timeout: 60_000 }, async () => {
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const t = new StdioClientTransport({ command: process.execPath, args: ["--no-warnings=ExperimentalWarning", "--import", "tsx", "src/mcp/server.ts"], cwd: root, env: { ...process.env } as Record<string, string>, stderr: "ignore" });
  const c = new Client({ name: "test", version: "1" });
  await c.connect(t);
  const { tools: list } = await c.listTools();
  assert.equal(list.length, 22);
  const r = (await c.callTool({ name: "start_audit", arguments: { url: "http://169.254.169.254/" } })) as { isError?: boolean; content: { text: string }[] };
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /can't be visited/);
  await c.close();
});
