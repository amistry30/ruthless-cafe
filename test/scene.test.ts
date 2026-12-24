import { chromium } from "playwright";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** The office: what the agents did is recorded, can be followed from another program, and is shown truthfully. */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-scene-"));
process.env.DATA_DIR = dataDir;
process.env.ALLOW_PRIVATE_HOSTS = "127.0.0.1:4240";
process.env.TEST_ACCOUNTS_FILE = path.join(dataDir, "none.json");
const scene = await import("../src/scene.js");
const runs = await import("../src/runs.js");
const db = await import("../src/db.js");
const tools = await import("../src/mcp/tools.js");
const { startSampleSite } = await import("./sample-site/serve.js");
const { runAxe } = await import("../src/engine/collect.js");
const office = (await import(path.join(root, "public/office.js"))) as { stateAt(kind: string, events: unknown[], n: number): any };

const PORT = 3491;
const site = await startSampleSite(4240, "v2");
const server = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", "--import", "tsx", "src/server.ts"], { cwd: root, env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", APP_ACCESS_TOKEN: "" }, stdio: "ignore" });
const browser = await chromium.launch(); // an ordinary one: the audit browser refuses to open the cafe itself
after(async () => {
  server.kill();
  site.close();
  site.closeAllConnections();
  await browser.close();
  await tools.shutdownAll();
});
const base = `http://127.0.0.1:${PORT}`;
const until = async (f: () => Promise<unknown> | unknown, what: string) => {
  for (let i = 0; i < 100; i++) {
    if (await Promise.resolve().then(f).catch(() => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
};

test("recording: order kept, long text capped, half-written lines wait, and a broken folder never throws", () => {
  const dir = fs.mkdtempSync(path.join(dataDir, "x-"));
  scene.recordScene(dir, { agent: "system", type: "start" }, { agent: "critic", type: "enter", text: "a ".repeat(900) });
  const first = scene.readScene(dir);
  assert.deepEqual(first.events.map((e) => e.type), ["start", "enter"]);
  assert.ok(first.events[1].text!.length <= 300);
  fs.appendFileSync(path.join(dir, scene.SCENE_FILE), '{"agent":"critic","ty');
  assert.deepEqual(scene.readScene(dir, first.offset).events, []);
  fs.appendFileSync(path.join(dir, scene.SCENE_FILE), 'pe":"verdict"}\n');
  assert.equal(scene.readScene(dir, first.offset).events[0].type, "verdict");
  scene.recordScene(path.join(dir, "missing"), { agent: "system", type: "end" });
});

test("moods come from what was recorded", () => {
  const s = { confusion: null, confidence: 4, outcome: "Clicked", action: { type: "click" } };
  assert.equal(scene.stepMood(s), "happy");
  assert.equal(scene.stepMood({ ...s, confusion: "what?" }), "confused");
  assert.equal(scene.stepMood({ ...s, outcome: "NOT CLICKED (safety): no" }), "blocked");
  assert.equal(scene.stepMood({ ...s, action: { type: "give_up" } }), "annoyed");
  const failed = { ...s, step: 1, url: "", observation: "", thought: "Hm", evidence: "E1", outcome: `Tried to click "Go" but it didn't respond (locator.click: Timeout 6000ms exceeded.)` };
  assert.equal(scene.stepEvent("impatient", failed).action, `Tried to click "Go" but it didn't respond`, "no browser jargon");
});

test("ids can't be used to reach other folders", () => {
  for (const [k, i] of [["audit", ".."], ["idea", "../audits"], ["audit", "x"], ["etc", "12345678"]]) assert.equal(runs.runDir(k, i), null);
});

test("a subagent audit survives the dashboard starting; an abandoned one doesn't", () => {
  const s = db.upsertSite("https://example.org/", {});
  const add = (id: string, f: object) => { db.createAudit(id, s.id, "https://example.org/"); db.updateAudit(id, { status: "running", ...f }); };
  add("live-sub", { mode: "subagents" });
  add("old-sub", { mode: "subagents", created_at: "2020-01-01T00:00:00.000Z" });
  add("web", {});
  db.markInterruptedAudits();
  assert.deepEqual(["live-sub", "old-sub", "web"].map((i) => db.getAudit(i)!.status), ["running", "failed", "failed"]);
  db.updateAudit("live-sub", { status: "failed" });
});

test("an audit in this program is followed live from the dashboard, then replayed", { timeout: 110_000 }, async () => {
  await until(async () => (await fetch(`${base}/api/runs`)).ok, "the dashboard");
  const { auditId } = await tools.startAudit({ url: "http://127.0.0.1:4240/" });
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await page.goto(`${base}/#/office`);
  await page.waitForSelector(".livebadge"); // finds the running audit by itself

  const { sessionId } = await tools.openSession({ auditId, persona: "skeptical" });
  const thought = "Who is behind this <b>shop</b>?";
  await tools.act({ sessionId, action: "scroll_down", observation: "A shop.", thought, confusion: "No names anywhere", confidence: 2 });
  const card = page.locator('[data-mate="skeptical"]');
  await card.getByText(thought).waitFor({ timeout: 5000 });
  assert.match(await card.innerText(), /Confused/);
  await tools.look({ sessionId });
  await tools.act({ sessionId, action: "give_up", observation: "x", thought: "I'm off.", confidence: 1 });
  await card.getByText("Walked out").waitFor({ timeout: 5000 });
  await tools.finalizeAudit({ auditId, synthesis: {
    first_impressions: "Thin.", biggest_problems: [], accessibility: { technical: [], practical: [], cognitive: [] }, recommendations: { critical: [], high: [], medium: [], low: [] },
    final_verdict: "Mediocre", final_explanation: "It could be worse.", previous_findings_review: [], progress_narrative: null,
  } });
  await page.locator('[data-k="play"]').waitFor({ timeout: 10_000 });
  assert.ok(await page.getByText("Read the full report").isVisible(), "the report link appears without a reload");

  const run = (await (await fetch(`${base}/api/runs/audit/${auditId}/scene`)).json()) as { status: string; rebuilt: boolean; events: any[] };
  assert.equal(run.status, "completed");
  assert.equal(run.rebuilt, false);
  const end = office.stateAt("audit", run.events, run.events.length);
  const saved = JSON.parse(db.getAudit(auditId)!.report!);
  assert.equal(end.board.score, saved.combinedScore);
  assert.equal(end.ended, "done");

  // Older audits have no recording: same facts, rebuilt from the report
  fs.renameSync(path.join(db.auditDir(auditId), scene.SCENE_FILE), path.join(dataDir, "aside"));
  const old = runs.loadScene("audit", auditId);
  assert.ok(old.rebuilt);
  assert.deepEqual(old.events.filter((e) => e.type === "act").map((e) => e.text), [thought, "I'm off."]);
  assert.equal(office.stateAt("audit", old.events, old.events.length).board.score, saved.combinedScore);

  // Replay by keyboard
  await page.reload();
  await page.locator('[data-k="bar"]').focus();
  await page.keyboard.press("Home");
  assert.match(await card.innerText(), /Not here yet/);
  await page.keyboard.press("End");
  assert.match(await page.locator('[data-mate="critic"]').innerText(), /It could be worse/);
  await page.locator('[data-k="x4"]').press("Enter");
  assert.equal(await page.locator('[data-k="x4"]').getAttribute("aria-pressed"), "true");
  assert.equal(await page.evaluate("document.activeElement.dataset.k"), "x4", "focus stays put when the controls redraw");

  await page.evaluate(`document.querySelector("h1").textContent = "https://a-very-long-address.example.com/with/a/long/path"`);
  for (const [scheme, width] of [["light", 1280], ["dark", 1280], ["light", 390]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 850 });
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `${scheme} ${width}`);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `no sideways scrolling at ${width}`);
  }
  assert.deepEqual(errors, []);
});

test("ideas: votes, picks and cuts end up on the right card", () => {
  const events = scene.sceneFromIdeas({
    profile: { goal: "startup" },
    ideas: [{ id: "I1", title: "A", pitch: "a" }, { id: "I2", title: "B", pitch: "b" }],
    sites: { I1: [{ name: "Rival", url: "https://r.example", whatItOffers: "", source: "" }] },
    research: { I1: { idea_id: "I1", crowding: "crowded", gap: "none" } },
    reactions: { skeptical: [{ idea_id: "I1", would_use: "no", reaction: "Why?" }, { idea_id: "I2", would_use: "yes", reaction: "Fine" }] },
    verdict: { bottom_line: "One", picks: [{ idea_id: "I2", why: "w" }], cut: [{ idea_id: "I1", reason: "r" }] },
  });
  const s = office.stateAt("idea", events, events.length);
  assert.deepEqual(s.cards.map((c: any) => [c.id, c.votes.skeptical, c.fate, !!c.crowded]), [["I1", "no", "cut", true], ["I2", "yes", "pick", false]]);
  assert.equal(s.pins[0].ok, false, "a site that didn't load is shown as not loaded");
});
