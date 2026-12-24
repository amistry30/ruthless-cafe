import { CATEGORIES, SEVERITY_RANK, type CategoryId, type CategoryScore, type CheckResult, type FinalVerdict, type Finding, type PersonaResult } from "../types.js";

export function finalizeScores(scores: Record<CategoryId, CategoryScore>): Pick<PersonaResult, "total" | "scoredMax" | "normalized"> {
  let total = 0;
  let scoredMax = 0;
  for (const c of CATEGORIES) {
    const s = scores[c.id];
    if (!s || s.points === null) continue;
    s.points = Math.max(0, Math.min(c.max, Math.round(s.points * 2) / 2));
    total += s.points;
    scoredMax += c.max;
  }
  return { total, scoredMax, normalized: scoredMax ? Math.round((total / scoredMax) * 100) : 0 };
}

export function combinedScore(personas: PersonaResult[]): number {
  if (!personas.length) return 0;
  return Math.round(personas.reduce((s, p) => s + p.normalized, 0) / personas.length);
}

export function verdictFromScore(score: number, reasonToExist: string): FinalVerdict {
  if (reasonToExist === "none-found" && score < 85) return "Potentially Unnecessary";
  if (score >= 85) return "Excellent";
  if (score >= 70) return "Good";
  if (score >= 50) return "Mediocre";
  if (score >= 35) return "Poor";
  return "Fundamentally Flawed";
}

/**
 * Keep the AI verdict consistent with the measured scores: at most one band more generous, at most
 * two bands harsher (harshness backed by evidence is allowed; contradicting the numbers is not).
 */
export function sanityCheckVerdict(ai: FinalVerdict, score: number, reasonToExist: string): FinalVerdict {
  const order: FinalVerdict[] = ["Fundamentally Flawed", "Poor", "Mediocre", "Good", "Excellent"];
  if (ai === "Potentially Unnecessary") return ai;
  const byScore = verdictFromScore(score, "unknown");
  const ia = order.indexOf(ai);
  const is = order.indexOf(byScore as FinalVerdict);
  if (ia > is + 1 || (ai === "Excellent" && score < 80)) return byScore;
  if (ia < is - 2) return order[is - 2];
  if (reasonToExist === "none-found" && ia >= 3) return "Potentially Unnecessary";
  return ai;
}

export function checkToFinding(c: CheckResult): Finding {
  return {
    key: `check:${c.id}`,
    title: c.problem ?? c.label,
    whatHappened: c.plain,
    whyConfusing: c.plain,
    visitorThought: "",
    abandonmentRisk: c.severity === "critical" ? "high" : c.severity === "high" ? "medium" : "low",
    fix: c.fix,
    fixBenefit: "",
    severity: c.severity,
    problemType: c.problemType,
    certainty: c.id.startsWith("keyboard.focus") ? "inferred" : "observed",
    personas: c.personas,
    evidence: c.evidence,
    relatedChecks: [c.id],
    source: "automated-check",
  };
}

export function rankFindings(findings: Finding[]): Finding[] {
  const certaintyW = { observed: 1, inferred: 0.8, unverified: 0.4 } as const;
  const riskW = { none: 0, low: 0.5, medium: 1, high: 2 } as const;
  return [...findings].sort((a, b) => {
    const sa = SEVERITY_RANK[a.severity] * 10 + a.personas.length * 2 + riskW[a.abandonmentRisk] * 3;
    const sb = SEVERITY_RANK[b.severity] * 10 + b.personas.length * 2 + riskW[b.abandonmentRisk] * 3;
    return sb * certaintyW[b.certainty] - sa * certaintyW[a.certainty];
  });
}

/** Which scoring categories a deterministic check informs. */
export function categoriesForCheck(id: string): CategoryId[] {
  if (id === "home.loads") return ["understanding", "navigation", "accessibility", "purpose", "trust"];
  if (id.startsWith("a11y.") || id.startsWith("app.a11y.") || id.startsWith("keyboard.")) return ["accessibility"];
  if (id.startsWith("app.")) return ["navigation"];
  if (id.startsWith("trust.")) return ["trust"];
  if (id.startsWith("mobile.")) return ["navigation", "accessibility"];
  if (id.startsWith("forms.")) return ["navigation", "accessibility"];
  if (id.startsWith("nav.")) return ["navigation"];
  if (id === "text.readable-size") return ["accessibility", "understanding"];
  if (id === "text.jargon") return ["understanding", "purpose"];
  if (id === "icons.labeled") return ["understanding", "accessibility"];
  if (id === "home.primary-action" || id === "home.primary-action-works") return ["navigation", "purpose"];
  if (id === "home.no-blocking-popup" || id === "home.popup-dismissable" || id === "home.load-time") return ["navigation"];
  if (["home.h1", "home.purpose-above-fold", "home.title", "home.meta-description"].includes(id)) return ["purpose", "understanding"];
  if (id === "tech.no-js-errors") return ["trust"];
  return ["navigation"];
}
