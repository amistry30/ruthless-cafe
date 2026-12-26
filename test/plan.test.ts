import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { activePlan, closePlan, dayOf, filledIn, planInput, readPlans, saveSheet, Sheet, sheetReport, startPlan, testing } from "../src/plan.js";

const good = { with_people: true, find: "Clubs.", message: "Hi [name]", questions: ["What happened last time?"], steps: [{ when: "Day 1", what: "Ask." }, { when: "Day 7", what: "Count." }], proof: "paid $5", enough: "3 of 10 pay." };
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-plan-"));

test("an unusable plan is never saved, and a personal project needs no message", () => {
  const d = dir();
  for (const bad of ["Sure! Here's a plan.", "{}", JSON.stringify({ ...good, steps: [] }), JSON.stringify({ ...good, message: "" }), JSON.stringify({ ...good, proof: "" })]) assert.equal(startPlan(d, "I1", bad), null, bad);
  assert.deepEqual(readPlans(d), []);
  assert.equal(startPlan(d, "I2", JSON.stringify({ ...good, enough: "x".repeat(5000) }))!.plan.enough.length, 1200, "too long is cut short, not refused");
  assert.ok(startPlan(d, "I1", JSON.stringify({ ...good, with_people: false, find: "", message: "", questions: [] })));
});

test("each idea has one week at a time, and a finished one can't be written on", () => {
  const d = dir();
  startPlan(d, "I1", `Here: ${JSON.stringify(good)}`);
  startPlan(d, "I2", JSON.stringify(good));
  assert.equal(filledIn(activePlan(d, "I1")!), false);
  assert.ok(saveSheet(d, "I1", { done: [true, false], people: [{ who: "Al", outcome: "none", note: "" }] }));
  assert.equal(testing(d)!.day, 1);
  closePlan(d, "I1");
  assert.equal(activePlan(d, "I1"), undefined);
  assert.equal(saveSheet(d, "I1", { done: [], people: [] }), null);
  assert.equal(testing(d)!.ideaId, "I2");
  assert.equal(readPlans(d).length, 2);
});

test("the sheet is counted here, skips empty rows and leaves names out", () => {
  const d = dir(), p = startPlan(d, "I1", JSON.stringify(good))!;
  const row = (who: string, outcome: "none" | "no" | "maybe" | "did", note = "") => ({ who, outcome, note });
  const text = sheetReport({ ...p, sheet: { done: [true, false], people: [row("Zelda", "did", "Paid."), row("", "none"), row("Bo", "none"), row("Cy", "no"), row("Di", "maybe", "Later")] } });
  assert.match(text, /Asked 4\. No answer: 1\. Not interested: 1\. Only said they would: 1\. Did it \(paid \$5\): 1\./);
  assert.doesNotMatch(text, /Zelda|Bo|Cy|Di\b/);
  assert.equal(Sheet.safeParse({ done: [], people: Array(41).fill(row("a", "no")) }).success, false);
});

test("days are counted by the calendar, and the planner sees earlier reports", () => {
  const at = new Date(2026, 11, 24, 23, 50);
  assert.equal(dayOf(at.toISOString(), at), 1);
  assert.equal(dayOf(at.toISOString(), new Date(2026, 11, 25, 0, 10)), 2);
  assert.equal(dayOf(at.toISOString(), new Date(2026, 11, 31, 9)), 8);
  const d = dir();
  fs.writeFileSync(path.join(d, "tests.json"), JSON.stringify([{ ideaId: "I1", at: "2026-12-20T00:00:00Z", happened: "Asked\ntwo.", why: "Too few.", next: "Ask ten." }]));
  const record = { profile: { goal: "startup" }, ideas: [{ id: "I1", title: "Clock rental" }], research: {}, verdict: { ratings: [], picks: [], cut: [] } };
  assert.match(planInput(record, d, "I1")!, /Clock rental[\s\S]*EARLIER REPORT \(2026-12-20\): Asked two\. The critic said: Too few\. Next step: Ask ten\./);
  assert.equal(planInput(record, d, "I9"), null);
});
