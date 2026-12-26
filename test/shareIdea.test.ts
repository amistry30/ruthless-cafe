import { chromium } from "playwright";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runAxe } from "../src/engine/collect.js";
import { ideaShareName, ideaToShare, type SharedIdea } from "../src/report/shareIdea.js";

const idea = (id: string, title: string) => ({ id, title, pitch: `Pitch ${id}`, audience: "Coaches", problem: "Chasing", first_version: "A page", key_assumption: "They pay" });
const d = {
  createdAt: "2026-12-24T01:00:00Z", profile: { goal: "startup", interests: "SECRET interests", skills: "SECRET skills", time: "SECRET time", constraints: "SECRET limits" },
  criteria: [{ id: "pain", label: "Problem" }, { id: "gap", label: "Gap" }], ideas: [idea("I1", "<script>alert(1)</script> Rota!"), idea("I2", "OTHER")],
  research: { I1: { idea_id: "I1", crowding: "some", gap: "Swaps" } }, sites: { I1: [{ name: "Rival", url: "javascript:alert(1)", whatItOffers: "Free", observed: { reachable: true } }, { name: "GONE", url: "https://x.example", whatItOffers: "", observed: { reachable: false } }] },
  reactions: { skeptical: [{ idea_id: "I1", would_use: "no", reaction: "Nope", objection: "Too dear" }, { idea_id: "I2", would_use: "yes", reaction: "OTHER" }] },
  verdict: { ratings: [{ idea_id: "I1", total: 6, scores: { pain: 4, gap: 2 } }, { idea_id: "I2", total: 2, scores: {} }], picks: [{ idea_id: "I1", biggest_risk: "Nobody pays", test_this_week: "Ask ten", test_cost: "$0", keep_going_if: "3 pay", stop_if: "0 pay" }], cut: [{ idea_id: "I2", reason: "OTHER" }] },
  tests: [],
} as unknown as SharedIdea;
const tested = { ...d, tests: [{ ideaId: "I1", before: 6, total: 5, scores: { pain: 3, gap: 2 }, decision: "stop", happened: "SECRET Zelda said no", why: "SECRET why", next: "SECRET next", changes: [{ because: "SECRET" }] }] } as unknown as SharedIdea;

test("only the idea goes in: nothing from the form, the other ideas or the owner's notes", () => {
  for (const html of [ideaToShare(d, "I1")!, ideaToShare(tested, "I1")!]) for (const s of ["SECRET", "Zelda", "OTHER", "GONE", "<script", "javascript:"]) assert.ok(!html.includes(s), s);
  assert.match(ideaToShare(d, "I1")!, /Worth testing[\s\S]*Problem: 4 of 5[\s\S]*Nobody pays/);
  const after = ideaToShare(tested, "I1")!;
  assert.match(after, /After a test with real people: stop[\s\S]*from 6 to 5[\s\S]*Problem: 3 of 5/);
  assert.match(after, /aren't real people/);
  assert.match(ideaToShare(d, "I2")!, /Didn't make it/);
  assert.equal(ideaToShare(d, "I9"), null);
  assert.equal(ideaShareName(d, "I1"), "ruthless-idea-script-alert-1-script-rota.html");
  assert.equal(ideaShareName({ ...d, ideas: [idea("I1", "日本")] } as SharedIdea, "I1"), "ruthless-idea-I1.html");
});

test("opens offline, fits a phone and has no accessibility violations", async () => {
  const browser = await chromium.launch(), dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-idea-share-"));
  try {
    const page = await (await browser.newContext({ offline: true })).newPage(), wrong: string[] = [];
    page.on("console", (m) => { if (m.type() === "error") wrong.push(m.text()); });
    page.on("request", (q) => { if (!/^(file|data):/.test(q.url())) wrong.push(q.url()); });
    fs.writeFileSync(path.join(dir, "i.html"), ideaToShare(tested, "I1")!);
    await page.goto(`file://${dir}/i.html`);
    for (const width of [1000, 360]) {
      await page.setViewportSize({ width, height: 800 });
      assert.deepEqual((await runAxe(page)).violations.map((v) => v.id), []);
      assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${width}`);
    }
    assert.deepEqual(wrong, []);
  } finally { await browser.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
