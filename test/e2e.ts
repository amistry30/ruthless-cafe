/**
 * End-to-end test: URL → three simulated users → evidence-backed report → saved → run again → compare.
 * Runs entirely locally: sample site (v1 flawed → v2 improved), competitor site, mock LLM, real server.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { startSampleSite } from "./sample-site/serve.js";
import { startMockLlm } from "./mockLlm.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3999;
const TOKEN = "e2e-secret-token";
const BASE = `http://127.0.0.1:${PORT}`;
const SITE = "http://127.0.0.1:4100/";
const COMPETITOR = "http://127.0.0.1:4101/";
const postsLog = path.join(here, "sample-site", ".posts.log");

const auth = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (cond: unknown, msg: string) => {
  assert.ok(cond, msg);
  passed++;
  console.log(`  ✓ ${msg}`);
};

async function waitFor(id: string) {
  for (let i = 0; i < 600; i++) {
    const a = await (await fetch(`${BASE}/api/audits/${id}`, { headers: auth })).json();
    if (a.status === "completed" || a.status === "failed") return a;
    await sleep(1000);
  }
  throw new Error("audit timed out");
}

async function main() {
  fs.rmSync(postsLog, { force: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-e2e-"));
  const site = await startSampleSite(4100, "v1");
  const competitor = await startSampleSite(4101, "v2");
  const suggestedIrrelevant = await startSampleSite(4102, "v1");
  const suggestedGenuine = await startSampleSite(4104, "v2");
  const spa = await startSampleSite(4105, "spa");
  const llm = await startMockLlm(4300);

  const server = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", "--import", "tsx", "src/server.ts"], {
    cwd: path.join(here, ".."),
    env: {
      ...process.env,
      PORT: String(PORT),
      DATA_DIR: dataDir,
      APP_ACCESS_TOKEN: TOKEN,
      ALLOW_PRIVATE_HOSTS: "127.0.0.1:4100,127.0.0.1:4101,127.0.0.1:4102,127.0.0.1:4103,127.0.0.1:4104,127.0.0.1:4105",
      AI_PROVIDER: "openai-compatible",
      OPENAI_COMPAT_BASE_URL: "http://127.0.0.1:4300/v1",
      OPENAI_COMPAT_MODEL: "mock-model",
      PERSONA_MAX_STEPS: "3",
      AUDIT_MAX_NAV_PAGES: "3",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverOut = "";
  server.stdout.on("data", (d) => (serverOut += d));
  server.stderr.on("data", (d) => (serverOut += d));
  for (let i = 0; i < 60 && !serverOut.includes("Ruthless running"); i++) await sleep(250);

  try {
    console.log("Security");
    ok((await fetch(`${BASE}/api/sites`)).status === 401, "API rejects requests without the access token");
    for (const bad of ["http://169.254.169.254/latest/meta-data/", "http://localhost:8080/", "http://10.0.0.5/", "file:///etc/passwd", "http://127.0.0.1:4200/", "http://[::1]/", "http://2130706433/", "http://metadata.google.internal/", "http://user:pass@example.com/"]) {
      const r = await fetch(`${BASE}/api/audits`, { method: "POST", headers: auth, body: JSON.stringify({ url: bad }) });
      ok(r.status === 400, `refuses to audit ${bad}`);
    }
    const cfg = await (await fetch(`${BASE}/api/config`, { headers: auth })).json();
    ok(!JSON.stringify(cfg).includes(TOKEN) && cfg.provider === "openai-compatible", "config endpoint exposes provider but no secrets");

    console.log("Audit 1 (flawed v1 site)");
    const r1 = await (await fetch(`${BASE}/api/audits`, { method: "POST", headers: auth, body: JSON.stringify({ url: SITE, competitorUrls: [COMPETITOR], customTasks: ["Find out how much a walk costs"] }) })).json();
    const a1 = await waitFor(r1.id);
    if (a1.status !== "completed") console.log(a1.error, a1.log.slice(-5), serverOut.slice(-2000));
    ok(a1.status === "completed", "first audit completes");
    const rep1 = a1.report;
    ok(rep1.personas.length === 3, "three persona evaluations");
    ok(rep1.journeys.every((j: { steps: unknown[]; outcome: string }) => j.steps.length > 0), "every persona actually drove the browser");
    ok(rep1.journeys.find((j: { persona: string }) => j.persona === "skeptical").outcome === "gave_up", "skeptical persona's abandonment is recorded");
    ok(rep1.combinedScore < 50, `flawed site scores low (${rep1.combinedScore})`);
    ok(["Poor", "Fundamentally Flawed", "Potentially Unnecessary"].includes(rep1.finalVerdict.verdict), `verdict is harsh: ${rep1.finalVerdict.verdict}`);
    ok(rep1.competitors.originality?.points === 5, "competitor comparison produces an originality score");
    ok(rep1.personas.every((p: { scores: { originality: { points: unknown } }; scoredMax: number }) => p.scores.originality.points === 5 && p.scoredMax === 100), "every persona's originality is filled from the competitor anchor (AI left it blank)");
    const ids = new Set(a1.evidence.map((e: { id: string }) => e.id));
    ok(rep1.findings.every((f: { evidence: string[] }) => f.evidence.every((e) => ids.has(e))), "every cited evidence ID exists (fabricated IDs are stripped)");
    ok(rep1.findings.find((f: { key: string }) => f.key === "maybe-slow-support")?.certainty === "unverified", "claims with no valid evidence are downgraded to 'unverified'");
    ok(rep1.findings.some((f: { key: string; source: string }) => f.key === "check:text.jargon" && f.source === "ai-critic"), "AI finding tied to an automated check gets a stable key");
    for (const k of ["check:home.no-blocking-popup", "check:nav.no-broken-pages", "check:mobile.viewport-meta", "check:a11y.color-contrast", "check:keyboard.focus-visible", "check:forms.labels", "check:home.popup-dismissable"]) {
      ok(rep1.findings.some((f: { key: string }) => f.key === k), `detects ${k}`);
    }
    ok(rep1.competitors.performed && rep1.competitors.competitors[0].observed.reachable, "competitor visited in a real browser");
    ok(rep1.competitors.reasonToExist === "weak", "necessity verdict recorded");
    const comps = rep1.competitors.competitors as { url: string; origin: string; observed?: { reachable: boolean } }[];
    ok(comps.some((c) => c.url.includes(":4104") && c.origin === "ai-suggested" && c.observed?.reachable), "AI-suggested similar site kept after it loaded and was confirmed as a real alternative");
    ok(!comps.some((c) => c.url.includes(":4103")), "AI-suggested site that doesn't load is dropped (never reported unverified)");
    ok(!comps.some((c) => c.url.includes(":4102")), "AI-suggested site judged not a real alternative is excluded");
    ok(comps.some((c) => c.url.includes(":4101") && c.origin === "user-supplied"), "owner-supplied competitor kept");

    console.log("Fix prompts");
    const fp = await (await fetch(`${BASE}/api/audits/${a1.id}/prompts`, { headers: auth })).json();
    ok(fp.perFinding.length === rep1.findings.length, `one Claude Code prompt per finding (${fp.perFinding.length})`);
    ok(fp.combined.keys.length >= 3 && fp.combined.prompt.includes("Done when"), "combined prompt covers the top problems with acceptance criteria");
    const vp = fp.perFinding.find((p: { key: string }) => p.key === "check:mobile.viewport-meta").prompt as string;
    ok(vp.includes("width=device-width") && vp.includes("`mobile.viewport-meta`") && vp.includes(SITE), "prompt is specific: site, fix, and the check that verifies it");
    ok(vp.includes("NEVER invent facts about my business"), "prompt forbids inventing business facts");
    ok(fp.perFinding.find((p: { key: string }) => p.key === "maybe-slow-support").prompt.includes("NOT directly observed"), "unverified finding's prompt asks Claude to confirm the problem first");
    const pmd = await fetch(`${BASE}/api/audits/${a1.id}/prompts.md`, { headers: auth });
    ok(pmd.ok && (await pmd.text()).includes("## One prompt per problem"), "all prompts downloadable as markdown");
    ok((await fetch(`${BASE}/api/audits/${a1.id}/prompts`)).status === 401, "prompts require auth");
    ok(rep1.recommendations.critical[0].relatedFindings.every((k: string) => rep1.findings.some((f: { key: string }) => f.key === k)), "recommendations only reference real findings");
    const shot = a1.evidence.find((e: { screenshot?: string }) => e.screenshot).screenshot;
    ok((await fetch(`${BASE}/files/${a1.id}/${shot}`, { headers: auth })).headers.get("content-type")?.includes("image/jpeg"), "screenshot evidence is served");
    ok((await fetch(`${BASE}/files/${a1.id}/${shot}`)).status === 401, "screenshots require auth");
    const md = await (await fetch(`${BASE}/api/audits/${a1.id}/report.md`, { headers: auth })).text();
    for (const s of ["## A. First impressions", "## C. Persona scorecards", "## E. Confusion report", "## G. Competitor", "## H. Abandonment", "## I. Recommended", "## J. Final verdict", "## Fix prompt for Claude Code"]) ok(md.includes(s), `markdown report has "${s}"`);
    ok(!fs.existsSync(postsLog), "no form was ever submitted to the site");

    console.log("Audit 2 (owner fixed the site → v2)");
    await fetch("http://127.0.0.1:4100/__switch?v=v2", { method: "POST" });
    const r2 = await (await fetch(`${BASE}/api/audits`, { method: "POST", headers: auth, body: JSON.stringify({ url: SITE }) })).json();
    const a2 = await waitFor(r2.id);
    ok(a2.status === "completed", "second audit completes");
    const rep2 = a2.report;
    ok(rep2.customTasks.includes("Find out how much a walk costs"), "repeat audit reuses the saved tasks");
    ok(rep2.competitors.competitors.some((c: { url: string; origin: string }) => c.url.includes(":4101") && c.origin === "user-supplied"), "repeat audit reuses the saved competitors");
    ok(rep2.combinedScore > rep1.combinedScore + 20, `score improved ${rep1.combinedScore} → ${rep2.combinedScore}`);
    ok(rep2.finalVerdict.verdict !== "Excellent" || rep2.combinedScore >= 80, `AI verdict is sanity-checked against the scores (${rep2.finalVerdict.verdict} at ${rep2.combinedScore})`);
    const p = rep2.progress;
    ok(p && p.previousAuditId === a1.id, "progress report compares against the previous audit");
    const st = (k: string) => p.previousFindings.find((x: { key: string }) => x.key === k)?.status;
    ok(st("check:mobile.viewport-meta") === "fixed-verified", "viewport fix verified by re-running the check");
    ok(st("check:nav.no-broken-pages") === "fixed-verified", "broken pricing page fix verified");
    ok(st("check:home.no-blocking-popup") === "fixed-verified", "pop-up removal verified");
    const unverified = p.previousFindings.filter((x: { key: string; status: string; how: string }) => !x.key.startsWith("check:") && x.status === "fixed-verified" && !x.how.startsWith("Verified by observation"));
    ok(unverified.length === 0, "no non-check finding is marked fixed without an explicit verification note");
    ok(p.previousFindings.filter((x: { how: string }) => x.how.includes("Re-ran automated check")).every((x: { status: string }) => x.status === "fixed-verified"), "check-based verification can't be overridden by the AI");
    ok(p.journeyComparisons.some((j: { journeyId: string; before?: string; after?: string }) => j.journeyId === "home-desktop" && j.before && j.after), "before/after screenshots paired by journey");
    ok(p.scoreDeltas.find((d: { persona: string }) => d.persona === "combined").delta > 0, "combined score delta recorded");
    const hist = await (await fetch(`${BASE}/api/sites/${r2.siteId}`, { headers: auth })).json();
    ok(hist.audits.length === 2 && hist.audits.every((x: { persona_scores: object }) => x.persona_scores), "persistent history with per-persona scores");

    console.log("Hash-routed single-page app (#/ links)");
    const r4 = await (await fetch(`${BASE}/api/audits`, { method: "POST", headers: auth, body: JSON.stringify({ url: "http://127.0.0.1:4105/" }) })).json();
    const a4 = await waitFor(r4.id);
    ok(a4.status === "completed", "single-page app audit completes");
    const navEv = a4.evidence.filter((e: { journeyId: string }) => e.journeyId === "navigation") as { url: string; title: string; detail: string }[];
    ok(navEv.length === 3, `visited the 3 hash-routed menu pages (${navEv.map((e) => e.url.replace(/^.*#/, "#")).join(", ")})`);
    ok(navEv.every((e) => /#\/(how-it-works|pricing|about)$/.test(e.url)), "menu pages are the #/ routes");
    ok(!navEv.some((e) => e.url.endsWith("#top")), "plain #top anchor is not treated as a page");
    ok(navEv.some((e) => e.detail.includes('heading "Prices"')), "client-side router rendered each page before it was captured");
    const spaChecks = a4.report.checks as { id: string; passed: boolean }[];
    ok(spaChecks.find((c) => c.id === "nav.no-broken-pages")?.passed === true && spaChecks.find((c) => c.id === "nav.pages-have-headings")?.passed === true, "hash-routed pages count as working pages with headings");
    ok(a4.report.metrics.navigation === "3/3 menu pages OK", `navigation metric: ${a4.report.metrics.navigation}`);

    console.log("SSRF via redirect");
    const r3 = await (await fetch(`${BASE}/api/audits`, { method: "POST", headers: auth, body: JSON.stringify({ url: "http://127.0.0.1:4100/__redirect-metadata" }) })).json();
    const a3 = await waitFor(r3.id);
    ok(a3.status === "failed" && /blocked/i.test(a3.error), `redirect to cloud metadata endpoint is blocked inside the browser (${a3.error})`);
    ok(!fs.existsSync(postsLog), "still no form submissions after all audits");

    console.log(`\nAll ${passed} assertions passed. Mock LLM calls: ${JSON.stringify(llm.calls)}`);
    console.log(`Data: ${dataDir}`);
  } finally {
    server.kill();
    site.close();
    competitor.close();
    suggestedIrrelevant.close();
    suggestedGenuine.close();
    spa.close();
    llm.server.close();
  }
}

main().catch((e) => {
  console.error("E2E FAILED:", e);
  process.exit(1);
});
