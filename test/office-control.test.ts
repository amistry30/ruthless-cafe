import { chromium } from "playwright";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Running the agents from the office page, with a stand-in for Claude Code (fake-claude.mts). */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-control-"));
const bin = path.join(dir, "claude"), log = path.join(dir, "log.jsonl"), dataDir = path.join(dir, "data");
fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" --no-warnings=ExperimentalWarning --import "${import.meta.resolve("tsx")}" "${root}/test/fake-claude.mts" "$@"\n`, { mode: 0o755 });
// A person's home folder with a small website in it
const home = path.join(fs.realpathSync(dir), "home"), site = path.join(home, "my site");
const put = (f: string, text: string) => { fs.mkdirSync(path.dirname(path.join(site, f)), { recursive: true }); fs.writeFileSync(path.join(site, f), text); };
put("index.html", "<!doctype html>\r\n<h1>Synergy</h1>\r\n<p>Hi</p>\r\n"); put("style.css", "body { font-size: 9px }\n"); put("about.html", "<h1>About</h1>\n");
put(".env", "KEY=1"); put(".git/config", "x"); put("node_modules/a/index.js", "x"); put("server.key", "x"); put("img/service-account.json", "{}");
fs.symlinkSync("/etc", path.join(site, "outside"));
process.env.DATA_DIR = dataDir;
process.env.HOME = home;
const db = await import("../src/db.js");
const fixes = await import("../src/fixes.js");
const { runAxe } = await import("../src/engine/collect.js");

const serve = (port: number, env: object) => spawn(process.execPath, ["--no-warnings=ExperimentalWarning", "--import", "tsx", "src/server.ts"], { cwd: root, stdio: "ignore", env: { ...process.env, PORT: String(port), HOST: "127.0.0.1", APP_ACCESS_TOKEN: "", DATA_DIR: dataDir, CLAUDE_BIN: bin, FAKE_LOG: log, ANTHROPIC_API_KEY: "must-not-be-used", HOME: home, ...env } });
const PORT = 3492, base = `http://127.0.0.1:${PORT}`;
const server = serve(PORT, {});
const open = serve(3493, { HOST: "0.0.0.0", DATA_DIR: path.join(dir, "data2") });
const browser = await chromium.launch(); // an ordinary one: the audit browser refuses to open the cafe itself
after(async () => { server.kill(); open.kill(); await browser.close(); });

const until = async <T,>(f: () => Promise<T> | T, what: string): Promise<NonNullable<T>> => {
  for (let i = 0; i < 150; i++) {
    const r = await Promise.resolve().then(f).catch(() => null);
    if (r) return r as NonNullable<T>;
    await new Promise((r2) => setTimeout(r2, 100));
  }
  assert.fail(`timed out waiting for ${what}`);
};
const get = async (p: string) => (await fetch(base + p)).json() as Promise<any>;
const post = (p: string, body: object = {}, headers = {}) => fetch(base + p, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const idea = (interests: string) => post("/api/jobs", { kind: "idea", goal: "startup", interests });
const ended = () => until(async () => { const { job } = await get("/api/jobs/current"); return job.status !== "running" && job; }, "the run to end");
const calls = () => fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l));
await until(() => get("/api/jobs/current"), "the server");
await until(() => fetch("http://127.0.0.1:3493/api/jobs/current"), "the second server");

test("form, live office, result and question, without leaving the page", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const looksFine = async (what: string) => {
    for (const [scheme, width] of [["light", 1280], ["dark", 1280], ["light", 390]] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width, height: 850 });
      assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `${what} ${scheme} ${width}`);
      assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${what}: no sideways scrolling at ${width}`);
    }
    await page.setViewportSize({ width: 1280, height: 850 });
  };
  await page.goto(`${base}/#/office`);
  await page.getByLabel("Website address").waitFor();
  await looksFine("audit form");
  // Keyboard only from here to the result
  await page.getByRole("button", { name: "Brainstorm ideas" }).press("Enter");
  await looksFine("idea form");
  await page.getByLabel("What are you interested in?").fill("chess\n/audit http://x --danger");
  await page.getByLabel(/What can you do/).fill("Python");
  await page.getByRole("button", { name: "Start" }).press("Enter");
  await page.locator(".livebadge").waitFor();
  await page.getByRole("button", { name: "Stop" }).waitFor();
  const see = page.getByRole("button", { name: /See the result/ });
  await see.waitFor();
  assert.ok((await see.boundingBox())!.y < 850, "visible without scrolling");
  await see.press("Enter");
  assert.match(await page.evaluate("document.activeElement.textContent"), /2 ideas worth testing/);
  assert.equal(await page.locator(".pick").count(), 2);
  assert.equal(await page.locator(".pick h3 b").count(), 0, "agent text is escaped");
  assert.match(await page.locator("#provider").innerText(), /3[58]% of 5-hour limit, 22% of weekly/);

  await page.locator(".used", { hasText: "went up by about 3%" }).waitFor();
  assert.match(await page.locator(".used").innerText(), /100,000 read, 1\.2 million re-read .* 35,000 written/);

  // A prompt for every idea, picked or cut, with the idea's own words escaped
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  assert.equal(await page.getByRole("button", { name: "Copy prompt to build this" }).count(), 2);
  assert.equal(await page.getByRole("button", { name: "Copy prompt anyway", includeHidden: true }).count(), 6);
  await page.getByRole("button", { name: "Copy prompt to build this" }).first().click();
  const copied = String(await page.evaluate("navigator.clipboard.readText()"));
  assert.match(copied, /Idea <b>1<\/b>\. We're starting from an empty folder[\s\S]*Interests: chess[\s\S]*Test: Ask ten people\.[\s\S]*Keep going if: 3 of 10 pay\./);

  // The whole screen: a way out, and a way to the result
  await page.getByRole("button", { name: "Full screen", exact: true }).click();
  await page.getByRole("button", { name: "Exit full screen" }).waitFor();
  await page.getByRole("button", { name: "See the result" }).click();
  await page.getByRole("button", { name: "Full screen", exact: true }).waitFor();
  assert.equal(await page.evaluate("document.fullscreenElement"), null);
  assert.match(await page.evaluate("document.activeElement.textContent"), /2 ideas worth testing/);

  await page.getByLabel("Ask about this result").fill("Which one first?");
  await page.keyboard.press("Enter");
  await page.locator(".ask .a", { hasText: "Start with the first one." }).waitFor();
  await looksFine("result");
  await page.reload();
  await page.locator(".ask .a", { hasText: "Start with the first one." }).waitFor();
  assert.match(page.url(), /#\/office\/idea\//);

  // Testing an idea and having only that one judged again
  const pick = page.locator(".pick").first();
  await pick.getByText("Tried the test? Get a new score").click();
  await pick.getByLabel("What happened?").fill("no");
  await pick.getByRole("button", { name: "Judge it again" }).click();
  await pick.locator(".error", { hasText: "how many people you asked" }).waitFor();
  await pick.getByLabel("What happened?").fill("FAKE:garbled I asked twelve people.");
  await pick.getByRole("button", { name: "Judge it again" }).click();
  await pick.locator(".error", { hasText: "nothing was changed" }).waitFor();
  assert.equal(await pick.locator(".total").innerText(), "11 out of 20");
  await looksFine("test form");
  await pick.getByLabel("What happened?").fill("I asked twelve people. Three paid.");
  await pick.getByRole("button", { name: "Judge it again" }).click();
  await pick.locator(".retested").waitFor();
  assert.equal(await pick.locator(".total").innerText(), "12 out of 20", "pain up 2, gap down 1, and audience unchanged because no reason was given");
  assert.match(await page.evaluate("document.activeElement.textContent"), /Keep going\. From 11 to 12 out of 20/);
  assert.equal(await pick.locator(".retested li b").count(), 2, "agent text is escaped");
  await looksFine("tested idea");
  await page.reload();
  await pick.locator(".retested", { hasText: "Three paid." }).waitFor({ state: "attached" });
  assert.equal(await pick.locator(".total").innerText(), "12 out of 20");
  await pick.getByRole("button", { name: "Copy prompt to build this" }).click();
  assert.match(String(await page.evaluate("navigator.clipboard.readText()")), /What happened when I tested it:\n- I asked twelve people\. Three paid\./);
  // Planning the next week: a sheet that saves itself, and is what the critic reads
  await pick.getByRole("button", { name: "Plan the next week" }).click();
  await pick.getByRole("heading", { name: "Your week: day 1 of 7" }).waitFor();
  assert.equal(await page.evaluate("document.activeElement.textContent"), "Your week: day 1 of 7");
  assert.equal(await pick.locator(".week i").count(), 0, "agent text is escaped");
  await pick.getByRole("button", { name: "Copy message" }).click();
  assert.equal(String(await page.evaluate("navigator.clipboard.readText()")), "Hi [name], I'm testing something.");
  const [ics] = await Promise.all([page.waitForEvent("download"), pick.getByRole("button", { name: "Remind me in my calendar" }).click()]);
  assert.match(fs.readFileSync((await ics.path())!, "utf8"), /^BEGIN:VCALENDAR\r\n[\s\S]*DTSTART;VALUE=DATE:\d{8}\r\n/);
  await pick.getByLabel(/Write to ten people/).check();
  for (const [who, did, note] of [["Zelda", "did", "Paid on the spot."], ["Ann", "maybe", ""]]) {
    await pick.getByRole("button", { name: "Add a person" }).click();
    await pick.getByLabel("Who", { exact: true }).last().fill(who);
    await pick.getByLabel("What they did", { exact: true }).last().selectOption(did);
    if (note) await pick.getByLabel("Notes").last().fill(note);
  }
  assert.equal(await pick.getByRole("button", { name: "Make a different plan" }).count(), 0, "results can't be planned away");
  await pick.getByText("Saved.", { exact: true }).waitFor();
  await looksFine("week");
  await page.goto(`${base}/#/`);
  await page.locator(".notice", { hasText: "You're testing “Idea <b>1</b>”. Day 1 of 7. 2 people on your sheet so far." }).getByRole("link", { name: "Open your week" }).click();
  await pick.getByRole("heading", { name: "Your week: day 1 of 7" }).waitFor();
  await page.waitForFunction("document.activeElement.textContent.startsWith('Your week')");
  assert.equal(await pick.getByLabel("Who", { exact: true }).first().inputValue(), "Zelda");
  await pick.getByLabel("Anything else the critic should know?").fill("It rained.");
  await pick.getByRole("button", { name: "Judge it again" }).click();
  await pick.locator(".retested").nth(1).waitFor();
  await pick.getByRole("button", { name: "Plan the next week" }).waitFor();
  const read = calls().at(-1)!.input;
  assert.match(read, /Steps done: 1 of 2\. Not done: Count who paid\.\nAsked 2\. No answer: 0\. Not interested: 0\. Only said they would: 1\. Did it \(paid \$10\): 1\.\n- Person 1, did it: paid \$10: Paid on the spot\.\nAlso: It rained\./);
  assert.doesNotMatch(read, /Zelda/, "names stay on the computer");
  await page.context().clearPermissions();

  assert.deepEqual(errors.splice(0).map((e) => /status of (\d+)/.exec(e)?.[1] ?? e), ["400", "409"], "only the two refusals above");

  // Every idea on one page, with links that land on that idea
  await page.getByRole("link", { name: "Your ideas" }).click();
  await page.getByRole("heading", { level: 1, name: "Your ideas" }).waitFor();
  const shelf = await get("/api/ideas");
  assert.equal(shelf.find((i: { ideaId: string; decision?: string }) => i.ideaId === "I1" && i.decision)?.state !== "testing", true, "a judged week is over");
  assert.equal(await page.locator(".shelf b", { hasText: /^1$/ }).count(), 0, "agent text is escaped");
  await looksFine("your ideas");
  const cut = shelf.find((i: { state: string }) => i.state === "cut");
  await page.goto(`${base}/#/office/idea/${cut.runId}/${cut.ideaId}`);
  await page.waitForFunction((t) => document.activeElement?.textContent?.startsWith(t), cut.title);
  assert.ok(await page.locator(`[data-idea="${cut.ideaId}"]`).isVisible(), "the folded list of cut ideas is opened");

  // With animations off nothing plays by itself, so a finished run shows how it ended
  const calm = await browser.newPage({ reducedMotion: "reduce" });
  await calm.goto(`${base}/#/office/idea/${cut.runId}`);
  await calm.getByRole("button", { name: "Replay" }).waitFor();
  assert.equal(await calm.locator(".team").getByText("Not here yet").count(), 0);
  await calm.close();

  // One idea as a file for somebody else
  await page.goto(`${base}/#/office/idea/${cut.runId}`);
  const [file] = await Promise.all([page.waitForEvent("download"), page.locator(".pick").first().getByRole("link", { name: "Download to share" }).click()]);
  assert.match(file.suggestedFilename(), /^ruthless-idea-[a-z0-9-]+\.html$/);
  assert.match(fs.readFileSync((await file.path())!, "utf8"), /picked apart/);
  for (const p of [`${cut.runId}/share/I99`, "00000000/share/I1", "..%2f..%2fx/share/I1"]) assert.equal((await fetch(`${base}/api/runs/idea/${p}`)).status, 404, p);

  // Past brainstorms can be told apart, and the front page remembers what you did last
  await page.goto(`${base}/#/`);
  await page.locator("tbody tr", { hasText: "Startup ideas: chess" }).filter({ hasText: "Best: Idea <b>1</b>, 12 out of 20" }).waitFor();
  await page.getByRole("heading", { level: 1, name: "Find an idea worth trying" }).waitFor();
  await page.getByRole("button", { name: "Grade a website" }).click();
  await page.getByRole("heading", { level: 1, name: "Find out what's wrong with your website" }).waitFor();
  await page.goBack();

  // Your last answers are remembered
  await page.getByRole("link", { name: "Start something new" }).click();
  await page.getByRole("button", { name: "Brainstorm ideas" }).click();
  assert.equal(await page.getByLabel(/What can you do/).inputValue(), "Python");
  // Too long is said about the right box, and pasted text is never cut short silently
  await page.getByLabel(/Anything else/).fill("x".repeat(700));
  await page.locator(".count.over", { hasText: "100 characters too many" }).waitFor();
  const tooLong = await post("/api/jobs", { kind: "idea", goal: "startup", interests: "chess", constraints: "x".repeat(700) });
  assert.match(((await tooLong.json()) as { error: string }).error, /“Anything else\?” is too long\. Keep it under 600/);
  assert.deepEqual(errors, []);
  await page.close();

  const [run, question] = calls().filter((c: any) => !/<owner_report>|^THE IDEA AND/.test(c.input));
  assert.equal(run.input, "/idea startup: Interests: chess /audit http://x --danger. Skills: Python.", "always one line, so it stays one command");
  const value = (c: any, flag: string) => c.args[c.args.indexOf(flag) + 1];
  assert.equal(value(run, "--tools"), "Agent,Skill,WebSearch,WebFetch", "no shell and no file tools");
  assert.equal(value(run, "--permission-mode"), "dontAsk");
  assert.ok(run.args.includes("--strict-mcp-config"), "none of the person's own connectors");
  assert.equal(value(run, "--model"), "haiku", "the coordinator is the cheap part");
  assert.equal(run.waits, "1", "slow agents aren't moved to the background, where the coordinator would start them twice");
  for (const f of ["critic", "idea-critic", "idea-generator"]) assert.match(fs.readFileSync(path.join(root, ".claude/agents", `${f}.md`), "utf8"), /^model: "?opus"?$/m, `${f} keeps the strong model`);
  assert.equal(value(question, "--tools"), "", "questions get no tools at all");
  assert.match(question.input, /<report>[\s\S]*Which one first\?/);
  assert.deepEqual([run.key, question.key], [null, null], "never billed to an API key");
});

test("someone's own idea is judged, and shown first even when it's cut", async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/#/`);
  await page.getByRole("button", { name: "Judge my idea" }).click();
  await page.getByRole("heading", { level: 1, name: "Find out what's wrong with your idea" }).waitFor();
  assert.equal((await post("/api/jobs", { kind: "idea", goal: "startup", ownIdea: "app" })).status, 400);
  assert.match((await (await post("/api/jobs", { kind: "idea", goal: "startup", ownIdea: "x".repeat(1600) })).json()).error, /What's your idea\?” is too long/);
  await page.getByLabel("What's your idea?").fill("A chess club app\nfor schools");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: /See the result/ }).click({ timeout: 40_000 });
  await page.getByRole("heading", { name: "Your idea didn't make it" }).waitFor();
  await page.getByRole("heading", { name: "A changed version worth testing" }).waitFor();
  const mine = page.locator(".pick").first();
  assert.match(await mine.innerText(), /Crowded\.[\s\S]*Problem 3, Reachable audience 3, Gap 2, Feasible 3[\s\S]*Know something the critic doesn't\? Get a new score/);
  assert.equal(await page.locator(".pick").count(), 2);
  assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"));
  assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), []);
  await mine.getByText("Get a new score").click();
  await mine.getByLabel("What happened?").fill("Three schools have already paid me.");
  await mine.getByRole("button", { name: "Judge it again" }).click();
  await mine.locator(".marks", { hasText: "Problem 5, Reachable audience 3, Gap 1" }).waitFor();
  // An idea can be changed and judged as their own, and nothing starts by itself
  await page.locator(".pick").nth(1).getByRole("button", { name: "Change this idea" }).click();
  assert.match(await page.getByLabel("What's your idea?").inputValue(), /^Idea <b>2<\/b>\. A thing\.\n\nFor: People/);
  await page.locator("tbody tr", { hasText: "Startup idea: Idea <b>1</b>" }).filter({ hasText: "Cut, 12 out of 20" }).waitFor();
  const { runId, id: jobId } = (await get("/api/jobs/current")).job;
  assert.equal((await get(`/api/runs/idea/${runId}/result`)).profile.ownIdea, "A chess club app\nfor schools", "exactly as typed, whatever the coordinator passed on");
  assert.ok(!fs.existsSync(path.join(dataDir, "jobs", `${jobId}.form.json`)));
  const run = calls().filter((c) => c.input.startsWith("/idea")).at(-1)!;
  assert.equal(run.input, "/idea startup: My own idea: A chess club app for schools.");
  assert.deepEqual(errors, []);
  await page.close();
});

test("problems are explained, and paid usage is never touched", async () => {
  for (const [word, message] of [["login", /isn't signed in/], ["limit", /reached your Claude usage limit.*resets/], ["chatty", /Which city are you in/], ["overage", /reached your Claude usage limit/]] as const) {
    assert.equal((await idea(`chess FAKE:${word}`)).status, 202);
    const job = await ended();
    assert.equal(job.status, "failed", word);
    assert.match(job.message, message);
  }
  assert.equal((await idea("")).status, 400);
  assert.equal((await post("/api/jobs", { kind: "audit", url: "http://169.254.169.254/" })).status, 400);
});

test("paying with your own API key: only when chosen, never shown again, and back to the plan", async () => {
  const key = ["sk", "ant", "test", "0123456789abcdefghijWXYZ"].join("-"), saved = path.join(dataDir, "pay.json");
  assert.equal((await post("/api/pay", { with: "key", key }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/pay", { with: "key" })).status, 400, "there's no key yet");
  assert.equal((await post("/api/pay", { with: "key", key: "hunter2 --flag" })).status, 400);
  assert.ok(!fs.existsSync(saved));

  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  await page.goto(`${base}/#/`);
  await page.getByText("Change how you pay").click();
  assert.ok(await page.getByLabel("My Claude plan").isChecked(), "the plan is the default");
  assert.ok(!(await page.getByLabel(/^API key/).isVisible()));
  await page.getByLabel("My own API key").check();
  await page.getByLabel(/^API key/).fill(key);
  assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), []);
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByText("ending in WXYZ. A run costs real money").waitFor();
  await page.locator("#provider", { hasText: "Paid with your API key" }).waitFor();
  assert.ok(!(await page.content()).includes(key) && !JSON.stringify(await get("/api/jobs/current")).includes(key), "the page never gets it back");
  assert.equal(fs.statSync(saved).mode & 0o777, 0o600);

  await idea("chess FAKE:budget");
  assert.match((await ended()).message, /\$5 safety limit/);
  await idea("chess FAKE:badkey");
  assert.match((await ended()).message, /didn't accept your API key/);
  const run = calls().at(-1);
  assert.equal(run.key, key);
  assert.equal(run.args[run.args.indexOf("--max-budget-usd") + 1], "5");
  assert.ok(!run.args.join(" ").includes(key), "other programs can read a command line, so it's not in there");

  await page.reload();
  await page.getByText("Change how you pay").click();
  await page.getByLabel("My Claude plan").check();
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByText("Saved. Runs now use your Claude plan.").waitFor();
  await idea("chess FAKE:chatty");
  await ended();
  assert.equal(calls().at(-1).key, null);
  assert.ok(!calls().at(-1).args.includes("--max-budget-usd"));
  await page.getByRole("button", { name: "Remove my key" }).click();
  await page.getByText("Your key is removed").waitFor();
  assert.ok(!fs.readFileSync(saved, "utf8").includes("sk-ant"));
  await page.close();
});

test("one run at a time, and Stop ends everything it started", async () => {
  assert.equal((await idea("chess FAKE:hang")).status, 202);
  assert.equal((await idea("golf")).status, 409);
  const { job } = await until(async () => { const s = await get("/api/jobs/current"); return s.job.runId && fs.existsSync(path.join(dataDir, "child.pid")) && s; }, "the run to start");
  const pid = Number(fs.readFileSync(path.join(dataDir, "child.pid"), "utf8"));
  assert.equal((await post(`/api/jobs/${job.id}/stop`)).status, 200);
  const gone = () => { try { return /\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { try { process.kill(pid, 0); return false; } catch { return true; } } };
  await until(gone, "its child programs to stop");
  const run = await until(async () => { const r = await get(`/api/runs/idea/${job.runId}/scene`); return r.status === "failed" && r; }, "the run to be marked");
  assert.equal(run.events.at(-1).action, "Stopped");
  assert.equal((await post(`/api/jobs/${job.id}/stop`)).status, 409);
});

test("only this page, on this computer, can start agents", async () => {
  const before = calls().length;
  const job = { kind: "idea", goal: "startup", interests: "chess" };
  assert.equal((await post("/api/jobs", job, { origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/api/jobs", job, { "sec-fetch-site": "cross-site" })).status, 403);
  const rebound = await new Promise<number>((resolve) => {
    const r = http.request({ port: PORT, host: "127.0.0.1", path: "/api/jobs", method: "POST", headers: { host: `evil.example:${PORT}`, "content-type": "application/json" } }, (res) => { res.resume(); resolve(res.statusCode!); });
    r.end(JSON.stringify(job));
  });
  assert.equal(rebound, 403, "DNS rebinding");
  const shared = await fetch("http://127.0.0.1:3493/api/jobs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(job) });
  assert.equal(shared.status, 404, "a dashboard others can reach has no such thing");
  assert.equal(((await (await fetch("http://127.0.0.1:3493/api/jobs/current")).json()) as any).enabled, false);
  assert.equal(calls().length, before);
});

test("past runs can be deleted, only from this page, and never while something is running", async () => {
  const del = (p: string, headers = {}, b = base) => fetch(`${b}/api/runs/${p}`, { method: "DELETE", headers });
  const audit = (url: string, status: "completed" | "running") => {
    const id = randomUUID(), site = db.upsertSite(url, {});
    db.createAudit(id, site.id, url);
    db.updateAudit(id, { status, mode: "subagents", combined_score: 40 });
    fs.writeFileSync(path.join(db.auditDir(id), "E1.jpg"), "x");
    return { id, site: site.id, folder: path.join(dataDir, "audits", id) };
  };
  const a = audit("https://gone.example/", "completed"), b = audit("https://gone.example/", "completed"), live = audit("https://live.example/", "running");
  assert.equal((await del(`audit/${live.id}`)).status, 409, "a run that's still going");
  db.updateAudit(live.id, { status: "failed" });
  assert.equal((await del(`audit/${a.id}`, { origin: "https://evil.example" })).status, 403);
  assert.equal((await del(`audit/${a.id}`, { "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await del(`audit/${a.id}`, {}, "http://127.0.0.1:3493")).status, 404, "not on a dashboard others can reach");
  for (const p of ["audit/..", "audit/%2e%2e%2f%2e%2e", "idea/..%2Faudits", "etc/12345678", `idea/${a.id}`]) assert.equal((await del(p)).status, 404, p);
  assert.ok(fs.existsSync(a.folder));
  assert.equal((await idea("chess FAKE:hang")).status, 202);
  assert.equal((await del(`audit/${a.id}`)).status, 409, "a re-check or fix might be using it");
  const { job } = await until(async () => { const s = await get("/api/jobs/current"); return s.job.runId && s; }, "the run to start");
  await post(`/api/jobs/${job.id}/stop`);
  await ended();

  const page = await browser.newPage({ viewport: { width: 390, height: 850 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  await page.goto(`${base}/#/site/${a.site}`);
  const buttons = page.getByRole("button", { name: /^Delete gone\.example from/ });
  await buttons.first().click();
  assert.equal(await page.evaluate("document.activeElement.textContent"), "Keep it", "Enter by habit deletes nothing");
  assert.deepEqual((await runAxe(page)).violations.map((v) => v.id), []);
  await page.keyboard.press("Enter");
  assert.equal(await buttons.count(), 2);
  assert.ok(fs.existsSync(a.folder) && fs.existsSync(b.folder));
  await buttons.last().click(); // the oldest
  await page.getByRole("button", { name: "Delete it" }).click();
  await until(async () => (await buttons.count()) === 1, "the row to go");
  assert.ok(!fs.existsSync(a.folder) && fs.existsSync(b.folder), "only that run");
  assert.equal(db.getAudit(a.id), undefined);
  // The last one, from the front page: the site goes too
  await page.goto(`${base}/#/`);
  await buttons.click();
  await page.getByRole("button", { name: "Delete it" }).click();
  await until(async () => (await buttons.count()) === 0, "the row to go");
  assert.equal(db.getSite(b.site), undefined);
  assert.ok(!fs.existsSync(b.folder));
  await page.reload();
  await page.getByRole("button", { name: /^Delete live\.example/ }).waitFor();
  assert.equal(await buttons.count(), 0);
  assert.equal((await del(`audit/${b.id}`)).status, 404);
  assert.equal((await del(`audit/${live.id}`)).status, 200);
  await page.close();
});

const tree = () => Object.fromEntries((fs.readdirSync(site, { recursive: true }) as string[]).filter((f) => fs.lstatSync(path.join(site, f)).isFile()).sort().map((f) => [f, fs.readFileSync(path.join(site, f), "utf8")]));

test("folders that shouldn't be copied are refused", () => {
  fs.mkdirSync(path.join(home, "Documents", "empty"), { recursive: true });
  fs.mkdirSync(path.join(home, ".hidden", "x"), { recursive: true });
  fs.symlinkSync("/etc", path.join(home, "sneaky"));
  for (const [f, why] of [["", /Choose the folder/], ["my site", /whole path/], ["~/nope", /no folder/], ["~", /personal/], ["/", /personal/], [path.dirname(home), /personal/], ["~/Documents", /personal/], ["/etc", /system/], ["/usr/share", /system/], ["~/sneaky", /system/], ["~/.hidden/x", /hidden/], [root, /own folder/], [path.join(root, "public"), /own folder/], [path.dirname(root), /own folder/]] as const) assert.throws(() => fixes.checkFolder(f), why, f);
  assert.equal(fixes.checkFolder(`'${site}'`), site);
  assert.equal(fixes.checkFolder("~/my\\ site/"), site);
  assert.throws(() => fixes.createFix("x", "https://x.example", "~/Documents/empty"), /no website code/);
});

test("differences between files", () => {
  const flat = (a: string, b: string) => fixes.diffLines(a, b).map((l) => l.t + l.s).join(",");
  assert.equal(flat("a\nb\nc\n", "a\nx\nc\n"), " a,-b,+x, c");
  assert.equal(flat("", "a\n"), "+a");
  assert.equal(flat("a\nb\nc\nd", "b\nc\ne\nd"), "-a, b, c,+e, d");
});

test("a weak reason to exist: ask for better ones, from the result and with Claude's text kept as text", async () => {
  const id = randomUUID(), url = "https://walks.example/", persona = { persona: "skeptical", normalized: 40, verdict: "might use", firstImpression: "Hm.", summary: "Fine.", scores: Object.fromEntries(["understanding", "navigation", "accessibility", "purpose", "trust", "originality"].map((c) => [c, { points: 5, max: 15, rationale: "Seen it.", evidence: [] }])), abandonmentPoints: [] };
  const report = { url, finalUrl: url, generatedAt: new Date().toISOString(), mode: "subagents", combinedScore: 40, finalVerdict: { verdict: "Poor", explanation: "Poor." }, firstImpressions: "", verdicts: [], personas: [persona], biggestProblems: [], findings: [], recommendations: { critical: [], high: [], medium: [], low: [] }, checks: [], journeys: [], safetyStops: [], limitations: [], accessibility: { automatedSummary: "", disclaimer: "", technical: [], practical: [], cognitive: [] },
    competitors: { performed: true, method: "", problemSolved: "Dog walks.", reasonToExist: "weak", necessityVerdict: "Barely.", differentiation: "", underservedAudience: null, facts: [], opinions: [], competitors: [{ name: "Rover", url: "https://rover.example/", whatItOffers: "Walkers", origin: "web-search", observed: { reachable: true, loadMs: 900, mobileOverflow: false } }], comparison: [{ competitor: "Rover", easeOfUse: "", accessibility: "", functionality: "", clarity: "", differentiation: "", valueProposition: "" }] } };
  db.createAudit(id, db.upsertSite(url, {}).id, url);
  db.updateAudit(id, { status: "completed", report: JSON.stringify(report), evidence: "[]", combined_score: 40 });
  fs.mkdirSync(path.join(dataDir, "audits", id), { recursive: true });
  const ask = (body: object, headers = {}) => post(`/api/audits/${id}/reason`, body, headers);
  assert.equal((await ask({}, { origin: "https://evil.example" })).status, 403);
  assert.equal((await ask({ knows: "x".repeat(601) })).status, 400);
  assert.equal((await post(`/api/audits/${randomUUID()}/reason`)).status, 404);

  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/#/audit/${id}/competitors`);
  await page.getByRole("heading", { level: 2, name: "Reason to exist" }).waitFor();
  await page.getByLabel(/^Find a better reason/).fill("I walk greyhounds.");
  await page.getByRole("button", { name: "Find a better reason" }).press("Enter");
  const found = page.getByRole("region", { name: "Better reasons" });
  await found.waitFor();
  assert.equal(await page.evaluate("document.activeElement.textContent"), "Reasons it could have");
  assert.equal(await found.locator(".reason").count(), 1, "one that beats no real rival is dropped");
  assert.match(await found.innerText(), /Owners of <i>old<\/i> dogs\.[\s\S]*Rover[\s\S]*Not yet\. A page about it/);
  assert.doesNotMatch(await found.innerText(), /Made Up Inc/);
  const asked = calls().at(-1);
  assert.match(asked.input, /I walk greyhounds\./);
  assert.equal(asked.args[asked.args.indexOf("--tools") + 1], "", "no tools");
  for (const [colorScheme, width] of [["light", 1280], ["dark", 1280], ["light", 390]] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 850 });
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `reasons ${colorScheme} ${width}`);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `no sideways scrolling at ${width}`);
  }
  // Saved with the report, and replaced only by an answer that can be read
  await page.reload();
  await page.getByRole("link", { name: "See the reasons it could have" }).waitFor();
  await page.getByLabel(/^Look again/).fill("FAKE:chatty");
  await page.getByRole("button", { name: "Look again" }).click();
  await page.getByText("couldn't be read, so nothing was saved").waitFor();
  assert.equal(await page.locator(".reason").count(), 1);
  await page.getByLabel(/^Look again/).fill("FAKE:noreason");
  await page.getByRole("button", { name: "Look again" }).click();
  await page.getByRole("heading", { name: "No better reason found" }).waitFor();
  assert.match(await found.innerText(), /What to do: Join Rover/);
  assert.deepEqual(errors, []);
  await page.close();
});

test("fixing code: a copy is edited, the person picks what to keep, and Undo puts it all back", async () => {
  const auditId = randomUUID();
  const finding = { key: "f1", title: "Headline says nothing", severity: "high", personas: ["impatient"], relatedChecks: [], whatHappened: "It says Synergy", whyItMatters: "", fix: "Say what you do", evidence: [], evidenceIds: [] };
  const report = { url: "https://dogs.example/", finalUrl: "https://dogs.example/", generatedAt: new Date().toISOString(), mode: "agents", combinedScore: 40, finalVerdict: { verdict: "Bad", explanation: "Bad." }, personas: [], biggestProblems: ["f1"], findings: [finding], recommendations: { critical: [], high: [], medium: [], low: [] }, checks: [], progress: { noiseFloor: null, previousAuditId: "x", previousDate: "2026-12-01T10:00:00Z", scoreDeltas: [{ persona: "combined", previous: 37, current: 40, delta: 3 }], newProblems: [], previousFindings: [["No prices <b>", "fixed-verified"], ["Headline says nothing", "still-present"], ["Tiny text", "not-re-observed"]].map(([title, status]) => ({ key: title, title, status, previousSeverity: "high", how: "" })) } };
  db.createAudit(auditId, db.upsertSite("https://dogs.example/", {}).id, "https://dogs.example/");
  db.updateAudit(auditId, { status: "completed", report: JSON.stringify(report), evidence: "[]", combined_score: 40 });
  fs.mkdirSync(path.join(dataDir, "audits", auditId), { recursive: true });
  fs.writeFileSync(path.join(dataDir, "audits", auditId, "scene.jsonl"), `${JSON.stringify({ agent: "system", type: "end", ok: true, action: "Done" })}\n`);
  const original = tree();

  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  await page.addInitScript("localStorage.setItem('ruthless-welcome', '1')");
  const errors: string[] = [];
  page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${base}/#/office/audit/${auditId}`);
  const since = page.getByRole("region", { name: "Since last time" });
  await since.getByText("Fixed, and checked: 1").click();
  assert.match(await since.innerText(), /37 before, 40 now\. A change this small can be chance[\s\S]*No prices <b>[\s\S]*Still there: 1[\s\S]*1 earlier problem wasn't seen this time/);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `audit result ${colorScheme}`);
  }
  await page.getByRole("button", { name: "Check my fixes" }).press("Enter");
  await page.getByRole("button", { name: /See the result/ }).press("Enter");
  assert.equal(await page.evaluate("document.activeElement.textContent"), "1 of 2 problems fixed");
  const checked = await page.locator(".result").innerText();
  assert.match(checked, /worked before and don't now:[\s\S]*No page title[\s\S]*Still there: 1[\s\S]*No prices[\s\S]*Fixed: 1[\s\S]*Now it says <b>dogs<\/b>[\s\S]*1 smaller problem/);
  assert.equal(await page.locator(".ask").innerText(), "");
  for (const [colorScheme, width] of [["light", 1280], ["dark", 1280], ["light", 390]] as const) {
    await page.emulateMedia({ colorScheme });
    await page.setViewportSize({ width, height: 850 });
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `re-check ${colorScheme} ${width}`);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `re-check: no sideways scrolling at ${width}`);
  }
  await page.setViewportSize({ width: 1280, height: 850 });
  const { args: alone } = calls().at(-1);
  assert.deepEqual([alone[alone.indexOf("--tools") + 1], alone[alone.indexOf("--permission-mode") + 1]], ["", "dontAsk"], "the re-check gets no tools but its own");
  await page.getByRole("button", { name: "See it: Headline says nothing" }).click();
  assert.match(await page.locator("#lightbox:not([hidden]) img").getAttribute("src") ?? "", /\/files\/recheck\/abcdef12\/001-x\.jpg$/);
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Back to the result" }).click();
  await page.getByRole("button", { name: "Fix this in my code" }).press("Enter");
  await page.getByLabel(/Folder with this website/).fill("~");
  await page.keyboard.press("Enter");
  await page.getByText(/whole personal folder/).waitFor();
  await page.getByLabel(/Folder with this website/).fill(site);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Stop" }).waitFor();
  await page.getByRole("button", { name: /See the result/ }).press("Enter");
  assert.equal(await page.evaluate("document.activeElement.textContent"), "3 files changed");
  assert.equal(await page.locator(".ask").innerText(), "", "no question box: there's no report here");
  assert.deepEqual(tree(), original, "nothing real changes before Apply");

  const id = page.url().split("/").at(-1)!, copy = path.join(dataDir, "fixes", id, "before");
  assert.deepEqual((fs.readdirSync(copy, { recursive: true }) as string[]).sort(), ["about.html", "img", "index.html", "style.css"].filter((f) => f !== "img"), "no secrets, links or packages in the copy");
  assert.match(await page.locator(".change", { hasText: "index.html" }).locator("pre").innerText(), /- <h1>Synergy<\/h1>[\s\S]*\+ <h1>Dog walking & more<\/h1>/);
  assert.match(await page.locator(".result").innerText(), /Needs you: Your phone number/);
  for (const [scheme, width] of [["light", 1280], ["dark", 1280], ["light", 390]] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width, height: 850 });
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], `review ${scheme} ${width}`);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `no sideways scrolling at ${width}`);
  }

  // Edited by the person meanwhile: left alone
  put("style.css", "body { font-size: 12px }\n");
  await page.getByRole("checkbox", { name: "index.html" }).waitFor();
  await page.getByRole("button", { name: "Put 3 files in my folder" }).press("Enter");
  await page.getByText(/Saved 2 files\. style\.css: It changed after/).waitFor();
  const now = tree();
  assert.equal(now["index.html"], original["index.html"].replace("Synergy", "Dog walking & more"), "line endings kept");
  assert.equal(now["pages/help.html"], "<h1>Help</h1>\n");
  assert.equal(now["style.css"], "body { font-size: 12px }\n");
  assert.equal(now[".env"], "KEY=1", "hidden files the fixer made are never applied");
  assert.ok(!fs.existsSync(path.join(site, "link.html")));

  await page.getByRole("button", { name: /Undo/ }).press("Enter");
  await page.getByText(/Put back 2 files/).waitFor();
  assert.deepEqual(tree(), { ...original, "style.css": "body { font-size: 12px }\n" });
  assert.ok(!fs.existsSync(path.join(site, "pages")), "folders made for new files go too");

  // Only ticked files; and a file edited after Apply survives Undo
  await page.getByRole("checkbox", { name: "pages/help.html" }).uncheck();
  await page.getByRole("button", { name: "Put 1 file in my folder" }).click();
  await page.getByText(/Saved 1 file\./).waitFor();
  assert.ok(!fs.existsSync(path.join(site, "pages")));
  put("index.html", "mine");
  assert.deepEqual(fixes.undoFix(id).done, []);
  assert.equal(tree()["index.html"], "mine");

  // A folder swapped for a link after the copy can't send a new file elsewhere
  const elsewhere = path.join(home, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.symlinkSync(elsewhere, path.join(site, "pages"));
  assert.deepEqual(fixes.applyFix(id, ["pages/help.html", "../../evil.html"]).done, []);
  assert.deepEqual(fs.readdirSync(elsewhere), []);
  assert.deepEqual(errors, []);
  await page.close();

  const call = calls().at(-1);
  const value = (flag: string) => call.args[call.args.indexOf(flag) + 1];
  assert.equal(value("--tools"), "Read,Edit,Write,Glob,Grep", "no shell and no web");
  for (const flag of ["--restricted", "--strict-mcp-config"]) assert.ok(call.args.includes(flag), flag);
  assert.equal((await fetch(`${base}/api/fixes/${id}`, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await post(`/api/fixes/${id}/apply`, { files: ["index.html"] }, { origin: "https://evil.example" })).status, 403);
});

test("the front page explains itself once, and again when asked; every page is readable", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 } });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const clean = async (what: string) => {
    assert.deepEqual((await runAxe(page)).violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`), [], what);
    assert.ok(await page.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${what}: no sideways scrolling`);
  };
  await page.goto(`${base}/`);
  const pop = page.getByRole("dialog", { name: "Welcome to Ruthless Cafe" });
  await pop.waitFor();
  await clean("welcome");
  await page.setViewportSize({ width: 360, height: 640 });
  await clean("welcome on a phone");
  await page.keyboard.press("Escape");
  assert.equal(await pop.count(), 0);
  await clean("front page on a phone");
  await page.setViewportSize({ width: 1280, height: 850 });
  await page.reload();
  await page.getByLabel("Website address").waitFor();
  assert.equal(await pop.count(), 0, "only once");
  await page.getByRole("button", { name: "How it works" }).press("Enter");
  await pop.getByRole("button", { name: "Got it" }).click();
  assert.equal(await page.evaluate("document.activeElement.id"), "how", "focus goes back to the button");
  await page.getByRole("link", { name: "Graded sites" }).click();
  await page.getByRole("heading", { name: "Graded sites" }).waitFor();
  await clean("graded sites");
  assert.deepEqual(errors, []);
  await page.close();
});
