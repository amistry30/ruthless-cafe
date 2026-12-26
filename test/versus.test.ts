import { chromium } from "playwright";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Two graded sites next to each other. */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-versus-"));
process.env.DATA_DIR = dir;
const db = await import("../src/db.js");
const { runAxe } = await import("../src/engine/collect.js");
const { compare, versusForm } = await import(new URL("../public/versus.js", import.meta.url).href);

const CATS = { understanding: 20, navigation: 20, accessibility: 20, purpose: 15, trust: 10, originality: 15 };
const check = (id: string, passed: boolean, more: object = {}) => ({ id, label: id, passed, severity: "medium", plain: `${id} went wrong`, evidence: [], ...more });
const report = (url: string, score: number, points: number, checks: object[], more: object = {}) => ({
  finalUrl: url, combinedScore: score, generatedAt: "2026-12-25T10:00:00Z", mode: "subagents", finalVerdict: { verdict: "Mediocre", explanation: "x" },
  personas: ["inexperienced", "impatient", "skeptical"].map((persona, i) => ({ persona, normalized: score, scores: Object.fromEntries(Object.entries(CATS).map(([id, max]) => [id, { points: id === "originality" && i ? null : points, max }])) })),
  checks, findings: [{ key: "k", title: "<img src=x onerror=alert(1)>", severity: "high", whatHappened: "It broke" }], biggestProblems: ["k"], ...more,
});

test("only says who's ahead when the gap is bigger than chance", () => {
  const over = (a: number, b: number) => compare(report("https://a.example/", a, 5, []), report("https://b.example/", b, 5, [])).overall;
  assert.deepEqual([over(60, 55), over(60, 54), over(50, 60)], [null, "a", "b"]);
  const c = compare(report("https://a.example/", 60, 8, []), report("https://b.example/", 60, 7, []));
  assert.deepEqual(c.points.map((p: { ahead: string | null }) => p.ahead), [null, null, null, null, "a", null], "1 point is a lot out of 10, not out of 20");
  assert.equal(c.points.at(-1).a, 8, "visitors who couldn't score it are left out");
});

test("lists the checks only one site fails, and none that didn't run on both", () => {
  const a = report("https://a.example/", 60, 5, [check("both", false), check("mine", false, { severity: "low" }), check("bad", false, { severity: "high" }), check("theirs", true), check("skipped", false), check("alone", false)]);
  const b = report("https://b.example/", 60, 5, [check("both", false), check("mine", true), check("bad", true), check("theirs", false), check("skipped", true, { skipped: true })]);
  const { only } = compare(a, b);
  assert.deepEqual(only.a.map((x: { id: string }) => x.id), ["bad", "mine"]);
  assert.deepEqual(only.b.map((x: { id: string }) => x.id), ["theirs"]);
});

test("offers finished reports of other sites only", () => {
  const s = (id: number, graded: string | null) => ({ id, origin: `https://s${id}.example`, graded_audit_id: graded, latest_score: 50 });
  assert.equal(versusForm([s(1, "a")]), "");
  assert.equal(versusForm([s(1, "a"), s(2, null)]), "");
  assert.match(versusForm([s(1, "a")], "a", 1), /grade it from/);
  const html = versusForm([s(1, "a"), s(2, "b"), s(3, null)], "a", 1);
  assert.match(html, /value="b"/);
  assert.doesNotMatch(html, /value="a"|s3/);
});

test("in the browser: pick two, see them, on a computer and a phone", async () => {
  const add = (url: string, score: number, checks: object[], more = {}) => {
    const id = randomUUID(), site = db.upsertSite(url, {});
    db.createAudit(id, site.id, url);
    db.saveResults(id, report(url, score, score / 10, checks, more) as never, [], [], []);
    return id;
  };
  const a = add("https://mine.example/", 62, [check("title", false), check("menu", true)]), b = add("https://rival.example/", 40, [check("title", true), check("menu", false)], { mode: "heuristic" });
  db.createAudit(randomUUID(), db.upsertSite("https://rival.example/", {}).id, "https://rival.example/"); // being graded again: the finished one still counts
  const base = "http://127.0.0.1:3497";
  const server = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", "--import", "tsx", "src/server.ts"], { cwd: root, stdio: "ignore", env: { ...process.env, PORT: "3497", HOST: "127.0.0.1", APP_ACCESS_TOKEN: "", DATA_DIR: dir } });
  const browser = await chromium.launch();
  after(async () => { server.kill(); await browser.close(); });
  for (let i = 0; i < 100 && !(await fetch(base).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 100));
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (d) => { errors.push("a script from a graded site ran"); void d.dismiss(); });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  await page.goto(`${base}/#/sites`);
  const go = page.getByRole("button", { name: "Compare" });
  await page.getByLabel("One site", { exact: true }).selectOption(a);
  await page.getByLabel("The other", { exact: true }).selectOption(a);
  assert.equal(await go.isDisabled(), true, "not with itself");
  await page.getByLabel("The other", { exact: true }).selectOption(b);
  await go.click();
  await page.getByRole("heading", { name: "Side by side" }).waitFor();
  assert.ok(page.url().endsWith(`#/versus/${a}/${b}`));
  const text = await page.locator("#main").innerText();
  assert.match(text, /weren't graded the same way/);
  assert.doesNotMatch(text, /is ahead by/, "scores made in different ways aren't compared");
  assert.match(text, /Problems only mine\.example has\s+title went wrong/);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 850 });
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), []);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${width}: no sideways scrolling`);
  }
  // The history page, on a phone: the table scrolls by itself, and small changes aren't dressed up as progress
  add("https://mine.example/", 65, []); add("https://mine.example/", 80, []);
  await page.goto(`${base}/#/site/${db.upsertSite("https://mine.example/", {}).id}`);
  await page.getByRole("heading", { name: "Every run" }).waitFor();
  assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "history: no sideways scrolling");
  assert.deepEqual(await page.locator("tbody .muted, tbody .delta-up").allInnerTexts(), ["up 15", "up 3"]);
  assert.equal(await page.locator("tbody .delta-up").count(), 1);
  assert.deepEqual(errors, []);
});
