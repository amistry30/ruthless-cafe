import { test } from "node:test";
import assert from "node:assert/strict";
import { compareAudits } from "../src/history/compare.js";

/** An unchanged site must not be reported as fixed or worse (seen on basecamp.com, audited twice in ten minutes). */
const finding = (key: string, severity: string, relatedChecks: string[] = []) => ({ key, title: key, severity, relatedChecks });
const check = (id: string, passed: boolean, value: object = {}, severity = "medium") => ({ id, passed, value, severity });
const side = (findings: object[], checks: object[]) => ({ id: "a", createdAt: "2026-12-01", evidence: [], findings, checks, report: { mode: "subagents", personas: [], combinedScore: 60, biggestProblems: [] } }) as never;
const statuses = (a: never, b: never) => Object.fromEntries(compareAudits(a, b).previousFindings.map((f) => [f.key, f.status]));
const load = (ms: number, transferKB: number, severity = "medium") => check("load", ms <= 4000, { ms, transferKB }, severity);

test("a visitor's opinion moving one step isn't a change; a big jump or a measured one is", () => {
  assert.deepEqual(statuses(
    side([finding("up", "medium"), finding("down", "high"), finding("jump", "low"), finding("measured", "medium", ["m"]), finding("opinion", "medium", ["o"])], [check("m", false), check("o", false)]),
    side([finding("up", "high"), finding("down", "medium"), finding("jump", "high"), finding("measured", "high", ["m"]), finding("opinion", "high", ["o"])], [check("m", false, {}, "high"), check("o", false)]),
  ), { up: "still-present", down: "still-present", jump: "worse", measured: "worse", opinion: "still-present" });
});

test("loading a little faster isn't a fix, unless the page got lighter or it's far faster", () => {
  const was = side([finding("slow", "medium", ["load"])], [load(4041, 3833)]);
  const now = (ms: number, kb: number) => statuses(was, side([], [load(ms, kb)])).slow;
  assert.equal(now(3323, 3832), "not-re-observed");
  assert.equal(now(3323, 1500), "fixed-verified");
  assert.equal(now(1200, 3832), "fixed-verified");
  assert.equal(statuses(side([finding("two", "high", ["a", "b"])], [check("a", false), check("b", false)]), side([], [check("a", true), check("b", false)])).two, "improved", "half of it passing is only partly fixed");
  assert.equal(statuses(side([finding("slow", "medium", ["load"])], [load(7900, 3000)]), side([finding("slow", "high", ["load"])], [load(8100, 3000, "high")])).slow, "still-present");
  assert.equal(statuses(side([finding("x", "high", ["c"])], [check("c", true)]), side([], [check("c", true)])).x, "not-re-observed", "already passing back then, so it proves nothing");
  assert.equal(statuses(side([finding("x", "high", ["c"])], [check("c", false)]), side([], [check("c", true)])).x, "fixed-verified", "other checks still verify fixes");
});
