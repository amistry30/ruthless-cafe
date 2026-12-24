import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchBrowser } from "../src/engine/browser.js";
import { runAxe, snapshot } from "../src/engine/collect.js";
import { describeElements, performAction } from "../src/engine/explorer.js";
import { newNetworkLog } from "../src/engine/browser.js";
import { shareName, toShareable } from "../src/report/share.js";
import { CATEGORIES, type AuditReport, type Evidence, type Finding } from "../src/types.js";

const browser = await launchBrowser();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-share-"));
after(async () => { await browser.close(); fs.rmSync(dir, { recursive: true, force: true }); });

const shot = await browser.newPage({ viewport: { width: 300, height: 200 } });
for (const n of ["home", "look1", "price", "secret"]) { await shot.setContent(`<h1>${n}</h1>`); await shot.screenshot({ path: path.join(dir, `${n}.jpg`), type: "jpeg" }); }
const pic = (n: string) => fs.readFileSync(path.join(dir, `${n}.jpg`)).toString("base64");

const e = (id: string, screenshot: string, over: Partial<Evidence> = {}): Evidence => ({ id, journeyId: "persona-skeptical", kind: "interaction", url: "https://www.ex.com/p?token=abc123", title: id, detail: "", screenshot: `${screenshot}.jpg`, viewport: "desktop", ...over });
const evidence = [e("E1", "home", { journeyId: "home-desktop" }), e("E2", "look1"), e("E3", "price"), e("E4", "secret"), e("E5", "../../etc/passwd"), e("E6", "secret", { journeyId: "logged-in" })];
const f = (key: string, ids: string[], over: Partial<Finding> = {}): Finding => ({ key, title: `Title ${key}`, whatHappened: `Text ${key} (E2, E3)`, whyConfusing: "", visitorThought: "", abandonmentRisk: "low", fix: "Fix it", fixBenefit: "", severity: "high", problemType: "practical", certainty: "observed", personas: ["skeptical"], evidence: ids, relatedChecks: [], source: "ai-critic", ...over });
const step = (n: number, type: string) => ({ step: n, url: "", observation: "", thought: "", confusion: null, confidence: 3, action: { type }, outcome: "", evidence: `E${n}` });
const report = {
  url: "https://www.ex.com/", finalUrl: "https://www.ex.com/?ref=me", mode: "subagents", generatedAt: "2026-12-24T01:00:00Z", combinedScore: 41,
  personas: [{ persona: "skeptical", firstImpression: "<script>alert(1)</script>", verdict: "would leave", summary: "S", normalized: 41, scores: Object.fromEntries(CATEGORIES.map((c) => [c.id, { points: null, max: c.max }])) }],
  biggestProblems: ["price", "first", "inside", "again"], findings: [f("price", ["E3"]), f("first", ["E2"]), f("again", ["E3"]), f("inside", ["E4", "E6"]), f("odd", ["E5"], { severity: "low", certainty: "unverified" })],
  journeys: [{ persona: "skeptical", goal: "SECRET TASK", outcome: "succeeded", steps: [step(2, "click"), step(3, "click"), step(4, "log_in")] }],
  competitors: { performed: true, differentiation: "D", competitors: [{ name: "Rival", url: "javascript:alert(1)", whatItOffers: "W" }] },
  accessibility: { disclaimer: "Not everything." }, finalVerdict: { verdict: "Poor", explanation: "Bad (E1)." },
  limitations: ["Couldn't sign in with the test account (bad password for bob@ex.com)", "The site isn't in English, so some checks don't count."], customTasks: ["SECRET TASK"], safetyStops: ["SECRET STOP"],
} as unknown as AuditReport;
const html = toShareable(report, evidence, dir);

test("shared report: nothing private, nothing executable, each picture once", () => {
  for (const s of ["SECRET", "bob@ex.com", "token=", "ref=me", "Title inside", pic("secret"), "passwd", "<script", "javascript:", "(E1", "(E2"]) assert.ok(!html.includes(s), `must not contain ${s.slice(0, 30)}`);
  assert.match(html, /left out/, "and it says that something is missing");
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /aren't real people/);
  assert.match(html, /isn&#39;t in English/);
  assert.equal(html.split(pic("price")).length - 1, 1);
  assert.match(html, /under <a href="#p1">problem 1<\/a>/, "the second problem with that picture points to it");
  assert.ok(!html.includes(pic("look1")), "a visitor's first look is the same as the picture at the top");
  assert.match(html, /Title odd\.<\/b> <span class="soft">\(not confirmed\)/);
  assert.equal(shareName(report), "ruthless-ex.com-2026-12-24.html");
});

test("shared report: opens offline, fits a phone and has no accessibility violations", async () => {
  const ctx = await browser.newContext({ offline: true }), page = await ctx.newPage(), wrong: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") wrong.push(m.text()); });
  page.on("request", (q) => { if (!/^(file|data):/.test(q.url())) wrong.push(q.url()); });
  fs.writeFileSync(path.join(dir, "r.html"), html);
  await page.goto(`file://${dir}/r.html`);
  for (const [colorScheme, width] of [["light", 1000], ["dark", 1000], ["dark", 360]] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 800 });
    assert.deepEqual((await runAxe(page)).violations.map((v) => v.id), [], `${colorScheme} ${width}`);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${width}`);
  }
  assert.deepEqual(wrong, []);
  await ctx.close();
});

test("visitors can scroll sideways, see what's there, and are told when there's no more", async () => {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.setContent(`<body style="margin:0"><div style="width:2600px;height:900px;position:relative"><a href="/l">Left link</a><a href="/r" style="position:absolute;left:1200px;top:0">Right link</a></div>`);
  const go = async (type: "scroll_right" | "scroll_left") => (await performAction(page, await snapshot(page), { type }, newNetworkLog(), "x")).outcome;
  const list = async () => { const s = await snapshot(page); return describeElements(s.interactive, s.viewport.w); };
  assert.match(await list(), /"Right link" \[off to the right/);
  assert.equal(await go("scroll_right"), "Scrolled right");
  assert.match(await list(), /^\[r\d+\] link "Right link"\n.*"Left link" \[off to the left/);
  assert.doesNotMatch((await snapshot(page)).aboveFoldText, /Left link/);
  await go("scroll_right");
  assert.match(await go("scroll_right"), /nothing more there/);
  await go("scroll_left"); await go("scroll_left");
  assert.match(await go("scroll_left"), /nothing more there/);
  await page.close();
});
