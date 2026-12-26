import { chromium } from "playwright";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-shelf-"));
process.env.DATA_DIR = dir;
const { allIdeas } = await import("../src/runs.js");

test("every idea is listed once, best first, and a real test outranks the first verdict", () => {
  assert.deepEqual(allIdeas(), [], "no brainstorms yet");
  const put = (id: string, file: string, data: object) => { fs.mkdirSync(path.join(dir, "ideas", id), { recursive: true }); fs.writeFileSync(path.join(dir, "ideas", id, file), JSON.stringify(data)); };
  const record = (goal: string, totals: number[], picks: string[], more: object = {}) => ({
    createdAt: "2026-12-20T00:00:00Z", profile: { goal, interests: "", skills: "", time: "", ...more }, ideas: totals.map((_, n) => ({ id: `I${n + 1}`, title: `T${n + 1}`, pitch: "p" })),
    verdict: { ratings: totals.map((total, n) => ({ idea_id: `I${n + 1}`, total })), picks: picks.map((idea_id) => ({ idea_id })), cut: [] },
  });
  put("aaaaaaaa", "ideas.json", record("startup", [14, 12, 9, 8], ["I1", "I2"], { ownIdea: "mine" }));
  const judged = (ideaId: string, total: number, decision: string) => ({ ideaId, total, decision, next: "Ask ten.", at: "2026-12-21T00:00:00Z" });
  put("aaaaaaaa", "tests.json", [judged("I1", 7, "stop"), judged("I3", 11, "keep-going")]);
  put("bbbbbbbb", "ideas.json", record("passion", [13], ["I1"]));
  put("bbbbbbbb", "plans.json", [{ ideaId: "I1", at: new Date().toISOString(), sheet: { done: [], people: [] } }]);
  put("cccccccc", "scene.jsonl", {}); // never finished
  put("not-a-run", "ideas.json", record("startup", [20], ["I1"]));
  assert.deepEqual(allIdeas().map((i) => [i.runId[0], i.ideaId, i.total, i.state, i.own]), [
    ["b", "I1", 13, "testing", false], ["a", "I2", 12, "worth", false], ["a", "I3", 11, "worth", false], ["a", "I4", 8, "cut", false], ["a", "I1", 7, "cut", true],
  ]);
});

test("old runs aren't lost: the front page shows the newest, and the rest on request", async () => {
  for (let n = 0; n < 40; n++) {
    const d = path.join(dir, "ideas", n.toString(16).padStart(8, "0"));
    fs.mkdirSync(d);
    fs.writeFileSync(path.join(d, "ideas.json"), JSON.stringify({ createdAt: `2026-01-01T00:00:${String(n).padStart(2, "0")}Z`, profile: { goal: "startup", interests: `run ${n}` }, ideas: [], verdict: { ratings: [], picks: [], cut: [] } }));
  }
  const server = spawn(process.execPath, ["--no-warnings=ExperimentalWarning", "--import", "tsx", "src/server.ts"], { cwd: root, stdio: "ignore", env: { ...process.env, PORT: "3498", HOST: "127.0.0.1", APP_ACCESS_TOKEN: "", DATA_DIR: dir } });
  const browser = await chromium.launch();
  try {
    const base = "http://127.0.0.1:3498";
    for (let i = 0; i < 100 && !(await fetch(base).catch(() => null)); i++) await new Promise((r) => setTimeout(r, 100));
    const page = await browser.newPage();
    await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
    await page.goto(base);
    await page.getByRole("heading", { name: "Past runs" }).waitFor();
    const rows = page.locator("tbody tr:visible");
    assert.equal(await rows.count(), 20);
    const total = ((await (await fetch(`${base}/api/runs?all=1`)).json()) as object[]).length;
    await page.getByRole("button", { name: `Show ${total - 20} older` }).click();
    assert.equal(await rows.count(), total);
    await page.getByText("Startup ideas: run 0", { exact: true }).waitFor();
    assert.equal(await page.evaluate("document.activeElement.closest('tr').rowIndex"), 21, "focus goes to the first one that appeared");
    await page.goto(`${base}/#/audit/00000000-0000-0000-0000-000000000000`);
    await page.getByText("There's no such report. It may have been deleted.").waitFor();
    await page.getByRole("link", { name: "Back to the cafe" }).click();
    await page.getByRole("heading", { name: "Past runs" }).waitFor();
  } finally { server.kill(); await browser.close(); }
});
