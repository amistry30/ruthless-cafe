// Stands in for Claude Code in tests: same way of being called and same output format, no usage spent.
// What it does is chosen by a FAKE:word in the prompt.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
const input = fs.readFileSync(0, "utf8");
const say = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const finish = (result: string, is_error = false) => { say({ type: "result", subtype: "success", is_error, result }); process.exitCode = is_error ? 1 : 0; };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const has = (w: string) => input.includes(`FAKE:${w}`);
fs.appendFileSync(process.env.FAKE_LOG!, `${JSON.stringify({ args, input, key: process.env.ANTHROPIC_API_KEY ?? null, waits: process.env.CLAUDE_CODE_DISABLE_BACKGROUND_TASKS ?? null })}\n`);
const limit = (extra: object) => say({ type: "rate_limit_event", rate_limit_info: { status: "allowed", resetsAt: 1798018200, isUsingOverage: false, unifiedWindows: { five_hour: { utilization: 0.35 }, seven_day: { utilization: 0.22 } }, ...extra } });

if (has("badkey")) finish("Invalid API key · Fix external API key", true);
else if (has("budget")) { say({ type: "result", subtype: "error_max_budget_usd", is_error: true }); process.exitCode = 1; }
else if (has("login")) finish("Not logged in · Please run /login", true);
else if (has("limit")) { limit({}); finish("You've hit your session limit", true); }
else if (has("chatty")) finish("Which city are you in?");
else if (args.includes("--restricted")) {
  limit({});
  const use = (id: string, name: string, file: string) => say({ type: "assistant", message: { content: [{ type: "text", text: `About to use ${name}.` }, { type: "tool_use", id, name, input: { file_path: path.join(process.cwd(), file) } }] } });
  const ok = (id: string) => say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id }] } });
  use("a", "Read", "index.html"); ok("a");
  use("b", "Edit", "index.html");
  fs.writeFileSync("index.html", fs.readFileSync("index.html", "utf8").replace("<h1>Synergy</h1>", "<h1>Dog walking & more</h1>")); ok("b");
  use("c", "Write", "pages/help.html");
  fs.mkdirSync("pages", { recursive: true }); fs.writeFileSync("pages/help.html", "<h1>Help</h1>\n"); ok("c");
  fs.writeFileSync("style.css", "body { font-size: 16px }\n");
  fs.writeFileSync(".env", "PLANTED=1"); // must never reach the real folder
  fs.symlinkSync("/etc/hostname", "link.html");
  await wait(2500);
  finish("FIXED | Headline says nothing | It now says what you do\n**SKIPPED** | Slow homepage | The cause isn't in this code\nOWNER | Your phone number | pages/help.html");
} else if (input.startsWith("THE IDEA AND ITS OWNER")) {
  limit({});
  await wait(300);
  finish(JSON.stringify({ with_people: true, find: "Ten people who play <i>chess</i>.", message: "Hi [name], I'm testing something.", questions: ["What did you do last time?"], steps: [{ when: "Day 1", what: "Write to ten people." }, { when: "Day 7", what: "Count who paid." }], proof: "paid $10", enough: "Keep going if 3 of 10 pay. Stop if nobody does." }));
} else if (input.startsWith("THE SITE: ")) {
  limit({});
  await wait(300);
  const option = { who: "Owners of <i>old</i> dogs.", line: "Slow walks for old dogs.", instead_of: ["Rover", "Made Up Inc"], gap: "No page for old dogs.", today: "no", needs: "A page about it.", risk: "They ask a neighbor.", test: "Ask ten. Stop if nobody books." };
  finish(has("noreason") ? JSON.stringify({ against: "Rover does it all.", options: [], pick: "Join Rover." }) : JSON.stringify({ against: "Rover is quicker.", options: [option, { ...option, instead_of: ["Made Up Inc"] }], pick: "The first one." }));
} else if (input.includes("<owner_report>")) {
  limit({});
  await wait(300);
  finish(has("garbled") ? "I'd say 20 out of 20!" : `Here you go:\n${JSON.stringify({ scores: { pain: 5, audience: 5, gap: 1, feasible: 3 }, because: { pain: "Three of twelve <b>paid</b>.", gap: "Two already use a rival." }, decision: "keep-going", why: "Three people paid, which beats your target.", next_step: "Ask ten strangers. Three paying means it worked." })}`);
} else if (args.includes("--include-partial-messages")) {
  limit({});
  for (const text of ["Start with ", "the first one."]) { say({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } }); await wait(50); }
  finish("Start with the first one.");
} else {
  limit({});
  const { env } = JSON.parse(args[args.indexOf("--mcp-config") + 1]).mcpServers.ruthless;
  Object.assign(process.env, env);
  if (env.RUTHLESS_TOOLS) {
    const { linkJob } = await import("../src/runs.js"), { recordScene } = await import("../src/scene.js"), { saveRecheck } = await import("../src/recheck.js");
    const id = "abcdef12", folder = path.join(env.DATA_DIR, "rechecks", id), auditId = input.replace("AUDIT ID: ", "").trim();
    fs.mkdirSync(folder, { recursive: true });
    linkJob("recheck", id);
    recordScene(folder, { agent: "system", type: "start", url: "https://dogs.example/", action: "Quick re-check" }, { agent: "skeptical", type: "enter", action: "Opened the site on a phone" });
    await wait(2500);
    const item = { severity: "high" as const, how: "Now it says <b>dogs</b>.", by: "visitor" as const, evidence: ["E1"] };
    saveRecheck(folder, { id, auditId, auditDate: "2026-12-01T10:00:00Z", url: "https://dogs.example/", createdAt: new Date().toISOString(), items: [{ ...item, key: "f1", title: "Headline says nothing", status: "fixed", shot: "001-x.jpg" }, { ...item, key: "f2", title: "No prices", status: "still-there" }], broke: [{ id: "x", title: "No page title", plain: "The page has no title." }], notLooked: ["Tiny text"], limitations: [] });
    recordScene(folder, { agent: "system", type: "end", ok: true, action: "Re-check finished" });
    finish("Finished.");
    process.exit();
  }
  const ideas = await import("../src/ideas.js"), own = input.includes("My own idea:");
  const { sessionId } = ideas.startIdeas({ goal: "startup", interests: "chess", skills: "", time: "", ...(own ? { ownIdea: "A chess club app" } : {}) });
  if (has("hang")) {
    const child = spawn("sleep", ["300"]); // like the browsers the real one starts
    fs.writeFileSync(path.join(env.DATA_DIR, "child.pid"), String(child.pid));
    await wait(300_000);
  }
  if (has("overage")) { limit({ isUsingOverage: true }); await wait(300_000); }
  await wait(3000);
  const n = own ? 4 : 8, id = (i: number) => `I${i + 1}`;
  const each = <T,>(f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
  ideas.saveIdeas({ sessionId, ideas: each((i) => ({ title: `Idea <b>${i + 1}</b>`, pitch: "A thing.", audience: "People", problem: "It hurts.", why_you: "You like chess.", first_version: "A page.", key_assumption: "They care." })) });
  ideas.saveIdeaResearch({ sessionId, research: each((i) => ({ idea_id: id(i), crowding: "some" as const, searched_for: "chess", gap: "Some." })) });
  for (const persona of ["inexperienced", "impatient", "skeptical"] as const) ideas.saveIdeaReactions({ sessionId, persona, reactions: each((i) => ({ idea_id: id(i), would_use: "maybe" as const, reaction: "Hm.", objection: "Price?", uses_today: "Nothing" })) });
  await ideas.finalizeIdeas({ sessionId, verdict: {
    bottom_line: "Test the first one.",
    ratings: each((i) => ({ idea_id: id(i), scores: { pain: 3, audience: 3, gap: 3, feasible: 3 }, reason: "Fine." })),
    picks: (own ? [1] : [0, 1]).map((i) => ({ idea_id: id(i), why: "It survived.", biggest_risk: "Nobody pays.", test_this_week: "Ask ten people.", test_cost: "Two hours.", keep_going_if: "3 of 10 pay.", stop_if: "Nobody does." })),
    cut: each((i) => ({ idea_id: id(i), reason: "Crowded." })).filter((c) => own ? c.idea_id !== "I2" : !["I1", "I2"].includes(c.idea_id)),
  } });
  await ideas.shutdownIdeas();
  limit({ unifiedWindows: { five_hour: { utilization: 0.38 }, seven_day: { utilization: 0.22 } } });
  say({ type: "result", subtype: "success", is_error: false, result: "Finished.", modelUsage: { a: { inputTokens: 10, cacheCreationInputTokens: 90_000, cacheReadInputTokens: 1_200_000, outputTokens: 30_000, costUSD: 1 }, b: { inputTokens: 0, cacheCreationInputTokens: 10_000, outputTokens: 5000, costUSD: 1 } } });
}
