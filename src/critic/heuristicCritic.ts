import type { ScriptedResults } from "../engine/journeys.js";
import { PERSONAS } from "../personas.js";
import { CATEGORIES, PERSONA_IDS, SEVERITY_RANK, type CategoryId, type CategoryScore, type CheckResult, type CompetitorReport, type Finding, type PersonaId, type PersonaResult, type Recommendation } from "../types.js";
import { categoriesForCheck, checkToFinding, finalizeScores } from "./scoring.js";

const DEDUCT = { critical: 9, high: 5, medium: 3, low: 1.5 } as const;
/** Without AI judgement we cannot verify that anything is genuinely *good*; cap at 80% of each category. */
const HEURISTIC_CEILING = 0.8;

export function heuristicPersona(persona: PersonaId, r: ScriptedResults, checks: CheckResult[], comp: CompetitorReport): PersonaResult {
  const scores = {} as Record<CategoryId, CategoryScore>;
  for (const cat of CATEGORIES) {
    if (cat.id === "originality") {
      scores[cat.id] = {
        points: null,
        max: cat.max,
        rationale: comp.performed
          ? "Not scored: competitors were visited, but judging whether this site offers something meaningfully different needs an AI provider (set ANTHROPIC_API_KEY)."
          : "Not scored: originality is judged by comparing against similar sites, which needs an AI provider (set ANTHROPIC_API_KEY) or competitor URLs.",
        evidence: [],
      };
      continue;
    }
    const relevant = checks.filter((c) => !c.skipped && categoriesForCheck(c.id).includes(cat.id));
    const failed = relevant.filter((c) => !c.passed);
    if (!relevant.length) {
      scores[cat.id] = { points: null, max: cat.max, rationale: "No automated checks covered this category.", evidence: [] };
      continue;
    }
    let pts = cat.max * HEURISTIC_CEILING;
    for (const f of failed) pts -= DEDUCT[f.severity] * (f.personas.includes(persona) ? 1 : 0.4);
    const top = [...failed].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]).slice(0, 4);
    scores[cat.id] = {
      points: Math.max(0, pts),
      max: cat.max,
      rationale: failed.length
        ? `${failed.length} of ${relevant.length} automated checks failed. Worst: ${top.map((t) => t.problem ?? t.label).join("; ")}.`
        : `All ${relevant.length} automated checks passed — that only means nothing obviously broken was detected, not that the experience is good (capped at ${HEURISTIC_CEILING * 100}% without AI judgement).`,
      evidence: [...new Set(top.flatMap((t) => t.evidence))].slice(0, 5),
    };
  }
  const fin = finalizeScores(scores);
  const h = r.home.snap;
  const highFails = checks.filter((c) => !c.passed && !c.skipped && c.personas.includes(persona) && SEVERITY_RANK[c.severity] >= 3);
  const verdict = fin.normalized >= 70 && !highFails.length ? "might use" : fin.normalized >= 50 ? "might use" : "would leave";
  return {
    persona,
    firstImpression: h
      ? `${PERSONAS[persona].short} visitor lands on "${h.title}"${h.h1s[0] ? ` with the heading "${h.h1s[0]}"` : " with no main heading"}. ${h.aboveFoldText.split(/\s+/).length < 15 ? "There's very little explanation in the first screen." : `First-screen text: "${h.aboveFoldText.slice(0, 160)}…"`}`
      : "The homepage didn't load.",
    verdict,
    recommend: false,
    summary: highFails.length
      ? `Automated testing found ${highFails.length} serious ${highFails.length === 1 ? "problem that hits" : "problems that hit"} this visitor directly: ${highFails.slice(0, 3).map((c) => c.problem ?? c.label).join("; ")}.`
      : "No serious automated failures for this visitor. That is not praise — heuristic mode can't judge clarity, value or trust the way a person would.",
    scores,
    ...fin,
    abandonmentPoints: highFails.slice(0, 4).map((c) => ({ where: c.problem ?? c.label, why: c.plain, evidence: c.evidence })),
  };
}

export function heuristicFindings(checks: CheckResult[]): Finding[] {
  return checks.filter((c) => !c.passed && !c.skipped).map(checkToFinding);
}

export function heuristicRecommendations(findings: Finding[]) {
  const recs: Record<"critical" | "high" | "medium" | "low", Recommendation[]> = { critical: [], high: [], medium: [], low: [] };
  for (const f of findings) {
    recs[f.severity].push({ title: f.title, solution: f.fix, benefit: `Removes a problem affecting ${f.personas.map((p) => PERSONAS[p].short.toLowerCase()).join(", ") || "some"} visitors: ${f.whatHappened}`, relatedFindings: [f.key] });
  }
  return recs;
}

export function heuristicPersonas(r: ScriptedResults, checks: CheckResult[], comp: CompetitorReport): PersonaResult[] {
  return PERSONA_IDS.map((p) => heuristicPersona(p, r, checks, comp));
}
