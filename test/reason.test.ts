import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { canReason, readReason, REASON_PROMPT, reasonInput, saveReason } from "../src/reason.js";
import type { AuditReport } from "../src/types.js";

const report = (over: object = {}) => ({
  url: "https://mine.example/", biggestProblems: ["f1"], findings: [{ key: "f1", title: "No prices", whatHappened: "Nothing said what it costs." }],
  personas: [{ persona: "skeptical", firstImpression: "Hm.", summary: "Fine.", scores: { originality: { rationale: "Seen it before." } } }],
  competitors: { performed: true, problemSolved: "Dog walks.", reasonToExist: "weak", necessityVerdict: "Barely.", differentiation: "Nothing.", underservedAudience: null, facts: ["Rover: shows prices (E3)."],
    competitors: [{ name: "Rover", whatItOffers: "Walkers near you" }, { name: "Wag", whatItOffers: "Walks on demand" }], comparison: [{ competitor: "Rover", functionality: "Booking.", differentiation: "Size.", valueProposition: "Choice.", accessibility: "Fine." }], ...over },
}) as unknown as AuditReport;
const option = { who: "Old dogs", line: "Slow walks.", instead_of: ["rover", "Invented Inc"], gap: "No slow walks.", today: "no", needs: "Offer them.", risk: "Nobody cares.", test: "Ask ten." };
const answer = (o: object) => `Sure:\n${JSON.stringify({ against: "Rover is bigger.", options: [option], pick: "The first.", ...o })}`;
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), "reason-"));

test("only offered when similar sites were compared", () => {
  assert.equal(canReason(report()), true);
  assert.equal(canReason(report({ performed: false })), false);
  assert.equal(canReason(report({ comparison: [] })), false);
  assert.equal(canReason(null), false);
});

test("Claude gets the comparison and what the owner said, and may answer that there's no reason", () => {
  const input = reasonInput(report(), "I walk greyhounds.");
  assert.match(input, /^THE SITE: https:\/\/mine[\s\S]*No prices \(Nothing said[\s\S]*- Rover: Walkers near you\. Can do: Booking\.[\s\S]*- Wag: Walks on demand\.[\s\S]*I walk greyhounds\.$/);
  assert.match(REASON_PROMPT, /return no options and say so plainly/);
  const d = dir(), none = saveReason(d, report(), "", answer({ options: [], pick: "Join Rover." }))!;
  assert.deepEqual([none.options, none.pick], [[], "Join Rover."]);
  assert.deepEqual(readReason(d), none);
});

test("a reason has to beat a site that was really opened, and unusable answers change nothing", () => {
  const d = dir(), kept = saveReason(d, report(), "x", answer({ options: [option, { ...option, instead_of: ["Invented Inc"] }] }))!;
  assert.equal(kept.options.length, 1);
  assert.deepEqual(kept.options[0].insteadOf, ["Rover"]);
  assert.match(kept.options[0].prompt, /doesn't exist yet[\s\S]*wait for my OK[\s\S]*only if it's true/);
  for (const bad of ["No idea.", answer({ options: [{ ...option, instead_of: ["Invented Inc"] }] }), answer({ options: [{ ...option, today: "maybe" }] })]) assert.equal(saveReason(d, report(), "", bad), null);
  assert.deepEqual(readReason(d), kept);
  assert.equal(readReason(null), null);
});
