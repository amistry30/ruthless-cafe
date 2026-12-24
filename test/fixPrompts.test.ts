import { test } from "node:test";
import assert from "node:assert/strict";
import { buildFixPrompts, fixPromptsMarkdown } from "../src/report/fixPrompts.js";
import { anchorOriginality } from "../src/critic/llmCritic.js";
import type { AuditReport, CompetitorReport, Evidence, Finding } from "../src/types.js";

const finding = (over: Partial<Finding>): Finding => ({
  key: "k", title: "T", whatHappened: "W", whyConfusing: "W", visitorThought: "", abandonmentRisk: "low", fix: "F", fixBenefit: "",
  severity: "medium", problemType: "practical", certainty: "observed", personas: ["impatient"], evidence: [], relatedChecks: [], source: "ai-critic", ...over,
});

function report(findings: Finding[]): AuditReport {
  return {
    url: "https://ex.com/", finalUrl: "https://ex.com/", mode: "ai", provider: "x", model: "m", generatedAt: "2026-01-01T00:00:00Z",
    firstImpressions: "", personas: [], combinedScore: 50, verdicts: [], biggestProblems: findings.map((f) => f.key), findings,
    checks: [{ id: "a11y.color-contrast", label: "Accessibility: contrast", passed: false, value: { examples: [".hero > p"] }, evidence: [], severity: "high", problemType: "technical", personas: [], plain: "", fix: "" }],
    journeys: [], accessibility: { technical: [], practical: [], cognitive: [], automatedSummary: "", disclaimer: "" },
    competitors: { performed: false, method: "", problemSolved: "", competitors: [], comparison: [], differentiation: "", underservedAudience: null, necessityVerdict: "", reasonToExist: "unknown", facts: [], opinions: [] },
    recommendations: { critical: [], high: [], medium: [], low: [] }, finalVerdict: { verdict: "Mediocre", explanation: "" },
    limitations: [], safetyStops: [], metrics: {}, customTasks: [], durationMs: 0,
  };
}

test("prompts include evidence, search hints, acceptance criteria and safety rules", () => {
  const ev: Evidence[] = [{ id: "E1", journeyId: "home-desktop", kind: "screenshot", url: "https://ex.com/", title: "Homepage", detail: "faint grey text", element: "Get started" }];
  const r = report([
    finding({ key: "check:a11y.color-contrast", title: "Text too faint", severity: "high", relatedChecks: ["a11y.color-contrast"], evidence: ["E1"] }),
    finding({ key: "vague", title: "Vague claim", certainty: "unverified" }),
    finding({ key: "minor", title: "Minor", severity: "low" }),
  ]);
  const set = buildFixPrompts(r, ev, "id-1");
  assert.equal(set.perFinding.length, 3);
  const p = set.perFinding[0].prompt;
  for (const s of ["https://ex.com/", "Text too faint", "CSS selector .hero > p", 'text "Get started"', "`color-contrast`", "Ruthless check `a11y.color-contrast`", "NEVER invent facts", "faint grey text"]) assert.ok(p.includes(s), `missing: ${s}`);
  assert.ok(set.perFinding[1].prompt.includes("NOT directly observed"));
  assert.deepEqual(set.combined.keys, ["check:a11y.color-contrast", "vague"]);
  assert.ok(!set.combined.keys.includes("minor"), "low-severity issues stay out of the combined prompt when there are medium ones");
  assert.ok(fixPromptsMarkdown(set).includes("```text"));
});

test("originality anchor fills blanks and bounds outliers", () => {
  const comp = { competitors: [{ observed: { evidence: "E9" } }], originality: { points: 6, rationale: "Same as X." } } as unknown as CompetitorReport;
  const filled = anchorOriginality({ points: null, max: 15, rationale: "", evidence: [] }, comp);
  assert.equal(filled.points, 6);
  assert.deepEqual(filled.evidence, ["E9"]);
  assert.equal(anchorOriginality({ points: 15, max: 15, rationale: "r", evidence: [] }, comp).points, 9);
  assert.equal(anchorOriginality({ points: 7, max: 15, rationale: "r", evidence: ["E1"] }, comp).points, 7);
  const none = { competitors: [] } as unknown as CompetitorReport;
  assert.equal(anchorOriginality({ points: null, max: 15, rationale: "", evidence: [] }, none).points, null);
});

test("hash routes are pages; plain anchors are not", async () => {
  const { isHashRoute, routeKey } = await import("../src/engine/journeys.js");
  for (const h of ["#/pricing", "#!/about", "https://x.com/#/login", "/app#/settings"]) assert.ok(isHashRoute(h), h);
  for (const h of ["#top", "#", "#how-it-works", "https://x.com/page#section", "/pricing"]) assert.ok(!isHashRoute(h), h);
  assert.equal(routeKey("https://x.com/#/pricing"), "https://x.com/#/pricing");
  assert.equal(routeKey("https://x.com/page#section"), "https://x.com/page");
  assert.notEqual(routeKey("https://x.com/#/a"), routeKey("https://x.com/#/b"));
  assert.equal(routeKey("https://x.com/#/"), routeKey("https://x.com/"), "#/ is the home route");
});
