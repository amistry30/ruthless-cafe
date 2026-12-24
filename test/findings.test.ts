import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeDuplicates, mergeFindings } from "../src/report/assemble.js";
import type { Finding } from "../src/types.js";

const f = (key: string, over: Partial<Finding> = {}): Finding => ({
  key, title: key, whatHappened: "", whyConfusing: "", visitorThought: "", abandonmentRisk: "", fix: "", fixBenefit: "", severity: "medium", problemType: "practical",
  certainty: "observed", personas: ["skeptical"], evidence: ["E1"], relatedChecks: [], source: "ai-critic", ...over,
} as Finding);
const keys = (xs: Finding[]) => xs.map((x) => x.key).sort();

test("a visitor's finding is never filed under a check of something visitors can't see", () => {
  const auto = [f("check:tech.no-js-errors", { title: "Script errors on the page", relatedChecks: ["tech.no-js-errors"], source: "automated-check" }), f("check:text.readable-size", { relatedChecks: ["text.readable-size"] })];
  const out = mergeFindings(auto, [f("old-date", { title: "Old date", relatedChecks: ["tech.no-js-errors"] }), f("check:tech.no-js-errors", { title: "Broken box!" }), f("tiny", { relatedChecks: ["text.readable-size"] })]);
  assert.deepEqual(keys(out), ["broken-box", "check:tech.no-js-errors", "check:text.readable-size", "old-date"]);
  assert.equal(out.find((x) => x.key === "check:tech.no-js-errors")!.title, "Script errors on the page");
  assert.deepEqual(out.find((x) => x.key === "old-date")!.relatedChecks, []);
});

test("duplicates: one is kept with everyone's evidence; check findings and made-up keys are left alone", () => {
  const list = [f("a", { severity: "low" }), f("b", { severity: "high", personas: ["impatient"], evidence: ["E2"] }), f("c"), f("check:x")];
  const renamed = mergeDuplicates(list, [{ keep: "a", same: ["b", "a", "check:x", "nope"] }, { keep: "ghost", same: ["c"] }]);
  assert.deepEqual(keys(list), ["a", "c", "check:x"]);
  const a = list.find((x) => x.key === "a")!;
  assert.deepEqual([a.severity, a.personas, a.evidence, renamed.get("b")], ["high", ["skeptical", "impatient"], ["E1", "E2"], "a"]);
});

test("duplicates: the name used in the last audit survives, so the history follows the problem", () => {
  const list = [f("new-name"), f("other"), f("old-name")];
  const renamed = mergeDuplicates(list, [{ keep: "new-name", same: ["other", "old-name"] }], new Set(["old-name"]));
  assert.deepEqual(keys(list), ["old-name"]);
  assert.deepEqual(["new-name", "other", "old-name"].map((k) => renamed.get(k) ?? k), ["old-name", "old-name", "old-name"]);
});
