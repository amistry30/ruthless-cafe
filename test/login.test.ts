import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type http from "node:http";

/**
 * Logged-in testing with the owner's test account ("look, don't touch"), against the sample app
 * site (test/sample-site/app). The password must never reach the AI, the evidence or the report.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-login-"));
const PASSWORD = "s3cret-pass-123";
const SITE = "http://127.0.0.1:4210/";
const accountsFile = path.join(tmp, "test-accounts.json");
fs.writeFileSync(accountsFile, JSON.stringify({ "127.0.0.1:4210": { loginUrl: `${SITE}login.html`, username: "tester", password: PASSWORD } }));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.TEST_ACCOUNTS_FILE = accountsFile;
process.env.ALLOW_PRIVATE_HOSTS = "127.0.0.1:4210";
const postsLog = path.join(here, "sample-site", ".posts.log");

const { startSampleSite } = await import("./sample-site/serve.js");
const tools = await import("../src/mcp/tools.js");
const db = await import("../src/db.js");
const { judgeClick } = await import("../src/security/actionGuard.js");
const { accountFor, redact } = await import("../src/security/testAccounts.js");

let site: http.Server;
const textOf = (r: { content: { type: string; text?: string }[] }) => r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n");
const outputs: string[] = [];
const keep = <T extends { content: { type: string; text?: string }[] }>(r: T) => (outputs.push(textOf(r)), r);

before(async () => {
  fs.rmSync(postsLog, { force: true });
  site = await startSampleSite(4210, "app");
});
after(async () => {
  await tools.shutdownAll();
  site.close();
});

test("look-don't-touch click rules", () => {
  const L = { loggedIn: true };
  for (const c of [
    { text: "Join event", tag: "button", type: "button" },
    { text: "Add friend", tag: "button", type: "button" },
    { text: "Save", tag: "button" },
    { text: "RSVP", tag: "a", href: "#" },
    { text: "Log my hours", tag: "a", href: "/hours/new" },
    { text: "Do the thing", tag: "button", type: "button" },
  ]) assert.equal(judgeClick({ ...c, ...L }).allowed, false, `${c.text} must be refused while logged in`);
  for (const c of [
    { text: "Events", tag: "a", href: "/app/events" },
    { text: "Show details", tag: "button", type: "button", ariaExpanded: "false" },
    { text: "Menu", tag: "button", type: "button" },
    { text: "Upcoming", tag: "button", role: "tab" },
    { text: "Next", tag: "button" },
  ]) assert.equal(judgeClick({ ...c, ...L }).allowed, true, `${c.text} should be allowed while logged in`);
  assert.equal(judgeClick({ text: "Do the thing", tag: "button", type: "button" }).allowed, true, "logged-out rules unchanged");
});

test("test-account file: host-bound and redacted", () => {
  const acct = accountFor(SITE)!;
  assert.equal(acct.username, "tester");
  assert.equal(accountFor("https://example.com/"), null);
  assert.equal(redact(`oops ${PASSWORD} leaked`, acct), "oops [password] leaked");
  const bad = path.join(tmp, "bad.json");
  fs.writeFileSync(bad, JSON.stringify({ "127.0.0.1:4210": { loginUrl: "https://evil.example/login", username: "u", password: "p" } }));
  process.env.TEST_ACCOUNTS_FILE = bad;
  assert.throws(() => accountFor(SITE), /loginUrl must be on/);
  process.env.TEST_ACCOUNTS_FILE = accountsFile;
});

test("audit signs in, tests the app read-only, and never exposes the password", { timeout: 300_000 }, async () => {
  const start = keep(await tools.startAudit({ url: SITE }));
  const auditId = start.auditId;
  assert.match(textOf(start), /Test account: signed in OK \(read-only\); 2 app pages checked/);
  assert.match(textOf(keep(tools.getAuditContext({ auditId, role: "visitor", persona: "skeptical" }))), /TEST ACCOUNT: the owner provided one/);

  const open = keep(await tools.openSession({ auditId, persona: "skeptical" }));
  const sid = open.sessionId;
  const inApp = keep(await tools.logIn({ sessionId: sid }));
  assert.match(textOf(inApp), /Signed in with the owner's test account/);
  assert.match(textOf(inApp), /Your dashboard/);
  assert.ok(inApp.content.some((c) => c.type === "image"));

  const view = textOf(inApp);
  const join = /\[(r\d+)\] button "Join event"/.exec(view)?.[1];
  const details = /\[(r\d+)\] button "Show details"/.exec(view)?.[1];
  assert.ok(join && details);
  const a1 = keep(await tools.act({ sessionId: sid, action: "click", elementId: join, observation: "An event card.", thought: "I'd join this.", confusion: null, confidence: 4 }));
  assert.match(textOf(a1), /NOT CLICKED \(safety\): "Join event" would change data/);
  keep(await tools.look({ sessionId: sid }));
  const a2 = keep(await tools.act({ sessionId: sid, action: "click", elementId: details, observation: "Details button.", thought: "Where do we meet?", confusion: null, confidence: 4 }));
  assert.doesNotMatch(textOf(a2), /NOT CLICKED/, "show/hide controls are allowed");
  const after = textOf(keep(await tools.look({ sessionId: sid })));
  assert.match(after, /Meet at the pier/, "the details really opened");
  keep(await tools.act({ sessionId: sid, action: "done", observation: "Saw my events.", thought: "OK.", confusion: null, confidence: 4 }));

  keep(tools.savePersonaResult({
    auditId, persona: "skeptical",
    evaluation: {
      first_impression: "x", verdict: "might use", would_recommend: false, summary: "x",
      scores: { understanding: { points: 15, rationale: "r", evidence: [] }, navigation: { points: 14, rationale: "r", evidence: [] }, accessibility: { points: 12, rationale: "r", evidence: [] }, purpose: { points: 11, rationale: "r", evidence: [] }, trust: { points: 6, rationale: "r", evidence: [] }, originality: { points: null, rationale: "r", evidence: [] } },
      findings: [], abandonment_points: [],
    },
  }));
  const fin = keep(await tools.finalizeAudit({ auditId, synthesis: { first_impressions: "x", biggest_problems: [], accessibility: { technical: [], practical: [], cognitive: [] }, recommendations: { critical: [], high: [], medium: [], low: [] }, final_verdict: "Mediocre", final_explanation: "x", previous_findings_review: [], progress_narrative: null } }));

  const row = db.getAudit(auditId)!;
  const report = JSON.parse(row.report!);
  const failing = report.checks.filter((c: { passed: boolean; skipped?: boolean }) => !c.passed && !c.skipped).map((c: { id: string }) => c.id);
  assert.ok(failing.includes("app.a11y.image-alt"), "accessibility problem inside the app is found");
  assert.ok(failing.includes("app.pages-have-headings"), "app page without a heading is found");
  assert.ok(report.findings.some((f: { title: string }) => f.title.startsWith("In the app:")));
  assert.ok(report.safetyStops.some((s: string) => /Blocked a POST request to \/api\/track/.test(s)), "hidden write from an allowed button is blocked at the network layer");
  assert.ok(report.safetyStops.some((s: string) => /Join event/.test(s)));
  const skeptical = report.journeys.find((j: { persona: string }) => j.persona === "skeptical");
  assert.equal(skeptical.steps[0].action.type, "log_in");
  assert.ok(!fs.existsSync(postsLog), "nothing on the site was changed (no POST reached the server except the sign-in)");

  // the password must not appear anywhere
  const files = fs.readdirSync(path.dirname(fin.reportPath)).filter((f) => f.endsWith(".md"));
  const everything = [...outputs, row.report!, row.evidence!, row.log, ...files.map((f) => fs.readFileSync(path.join(path.dirname(fin.reportPath), f), "utf8")), JSON.stringify(db.getFindings(auditId)), JSON.stringify(db.getChecks(auditId))].join("\n");
  assert.ok(!everything.includes(PASSWORD), "password never appears in tool outputs, evidence, logs, reports or the database");
});

test("wrong password fails clearly and safely", { timeout: 120_000 }, async () => {
  const wrong = path.join(tmp, "wrong.json");
  fs.writeFileSync(wrong, JSON.stringify({ "127.0.0.1:4210": { loginUrl: `${SITE}login.html`, username: "tester", password: "not-the-password-999" } }));
  process.env.TEST_ACCOUNTS_FILE = wrong;
  try {
    const start = await tools.startAudit({ url: SITE });
    const t = textOf(start);
    assert.match(t, /sign-in failed: the site said: "Incorrect username or password/);
    assert.ok(!t.includes("not-the-password-999"));
    await tools.finalizeAudit({ auditId: start.auditId, synthesis: { first_impressions: "x", biggest_problems: [], accessibility: { technical: [], practical: [], cognitive: [] }, recommendations: { critical: [], high: [], medium: [], low: [] }, final_verdict: "Mediocre", final_explanation: "x", previous_findings_review: [], progress_narrative: null } });
    const report = JSON.parse(db.getAudit(start.auditId)!.report!);
    assert.ok(report.limitations.some((l: string) => /Couldn't sign in with the test account/.test(l)));
    assert.ok(!JSON.stringify(report).includes("not-the-password-999"));
  } finally {
    process.env.TEST_ACCOUNTS_FILE = accountsFile;
  }
});
