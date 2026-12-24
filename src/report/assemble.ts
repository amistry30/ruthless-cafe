import * as db from "../db.js";
import { describeChange } from "../calibration.js";
import type { NetworkLog } from "../engine/browser.js";
import type { ScriptedResults } from "../engine/journeys.js";
import { heuristicFindings, heuristicRecommendations } from "../critic/heuristicCritic.js";
import { anchorOriginality, type SynthesisOut } from "../critic/llmCritic.js";
import { checkToFinding, combinedScore, finalizeScores, rankFindings, sanityCheckVerdict, verdictFromScore } from "../critic/scoring.js";
import { compareAudits, type PreviousAudit } from "../history/compare.js";
import { SEVERITY_RANK, type AuditReport, type CheckResult, type CompetitorReport, type Evidence, type Finding, type PersonaJourney, type PersonaResult, type ProgressReport } from "../types.js";

/**
 * Report building shared by the web-app pipeline (src/pipeline.ts) and the Claude Code subagent
 * MCP server (src/mcp/tools.ts). Whoever produced the persona results, the same rules apply:
 * stable finding keys, originality anchoring, verdict sanity limits, verified progress comparison.
 */

/** Checks of things in the code that nobody sees on the page, so a visitor's finding is never the same problem. */
const UNSEEN = /^(tech\.|a11y\.(html-has-lang|region|landmark)|home\.meta-description|keyboard\.skip-link)/;

/** Same problem from different visitors: the critic says which, this keeps one with everyone's evidence. */
export function mergeDuplicates(findings: Finding[], groups: { keep: string; same: string[] }[], known: Set<string> = new Set()): Map<string, string> {
  const renamed = new Map<string, string>();
  for (const g of groups) {
    const keep = findings.find((f) => f.key === (renamed.get(g.keep) ?? g.keep));
    if (!keep || UNSEEN.test(keep.key.replace("check:", ""))) continue;
    for (const k of g.same) {
      const i = findings.findIndex((f) => f.key === k);
      // An automated check's own finding stays, so that a repeat audit can measure it again
      if (i < 0 || findings[i] === keep || k.startsWith("check:")) continue;
      const [f] = findings.splice(i, 1);
      keep.personas = [...new Set([...keep.personas, ...f.personas])];
      keep.evidence = [...new Set([...keep.evidence, ...f.evidence])];
      keep.relatedChecks = [...new Set([...keep.relatedChecks, ...f.relatedChecks])];
      if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[keep.severity]) keep.severity = f.severity;
      renamed.set(k, keep.key);
      // Keep the name that the last audit used, so the history follows the problem
      if (known.has(k) && !known.has(keep.key) && !keep.key.startsWith("check:")) {
        for (const [from, to] of renamed) if (to === keep.key) renamed.set(from, k);
        renamed.set(keep.key, k);
        renamed.delete(k);
        keep.key = k;
      }
    }
  }
  return renamed;
}

export function mergeFindings(checkFindings: Finding[], ai: Finding[]): Finding[] {
  const byKey = new Map<string, Finding>();
  const checkByKey = new Map(checkFindings.map((f) => [f.key, f]));
  for (const f of ai) {
    f.relatedChecks = f.relatedChecks.filter((id) => !UNSEEN.test(id));
    if (f.key.startsWith("check:") && UNSEEN.test(f.key.slice(6))) f.key = f.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "unnamed";
    // AI finding that measures exactly one automated check → canonical, stable key
    if (f.relatedChecks.length === 1 && checkByKey.has(`check:${f.relatedChecks[0]}`)) f.key = `check:${f.relatedChecks[0]}`;
    const existing = byKey.get(f.key);
    if (!existing) {
      byKey.set(f.key, { ...f });
      continue;
    }
    existing.personas = [...new Set([...existing.personas, ...f.personas])];
    existing.evidence = [...new Set([...existing.evidence, ...f.evidence])];
    existing.relatedChecks = [...new Set([...existing.relatedChecks, ...f.relatedChecks])];
    if (SEVERITY_RANK[f.severity] > SEVERITY_RANK[existing.severity]) {
      existing.severity = f.severity;
      existing.whatHappened = f.whatHappened;
      existing.visitorThought = f.visitorThought;
    }
    const order = { observed: 3, inferred: 2, unverified: 1 } as const;
    if (order[f.certainty] > order[existing.certainty]) existing.certainty = f.certainty;
  }
  for (const cf of checkFindings) {
    const merged = byKey.get(cf.key);
    if (merged) {
      merged.source = "ai-critic";
      merged.evidence = [...new Set([...merged.evidence, ...cf.evidence])];
      merged.personas = [...new Set([...merged.personas, ...cf.personas])];
      merged.relatedChecks = [...new Set([...merged.relatedChecks, ...cf.relatedChecks])];
      if (merged.certainty !== "observed") merged.certainty = cf.certainty;
    } else {
      byKey.set(cf.key, cf);
    }
  }
  return rankFindings([...byKey.values()]);
}

export function heuristicFirstImpression(r: ScriptedResults): string {
  const h = r.home.snap!;
  const words = h.aboveFoldText.split(/\s+/).length;
  return [
    `The page is titled "${h.title}" and ${h.h1s[0] ? `its main heading reads "${h.h1s[0]}"` : "has no main heading at all"}.`,
    words < 15 ? "The first screen has almost no explanatory text." : `The first screen says: "${h.aboveFoldText.slice(0, 220)}${h.aboveFoldText.length > 220 ? "…" : ""}"`,
    r.primary.chosen ? `The most prominent action is "${r.primary.chosen.name}".` : "No obvious main action stands out.",
    h.overlays.length ? `Before anything else, an overlay covers ${h.overlays[0].coverage}% of the screen ("${h.overlays[0].text.slice(0, 80)}").` : "",
    h.jargon.length > 3 ? `It leans on jargon (${h.jargon.slice(0, 5).join(", ")}).` : "",
    "(Heuristic mode: whether the purpose is genuinely clear to a person needs an AI provider.)",
  ].filter(Boolean).join(" ");
}

export function journeyMetrics(r: ScriptedResults, journeys: PersonaJourney[]): Record<string, string> {
  const m: Record<string, string> = {};
  if (r.home.snap) m["home-desktop"] = `${(r.home.loadMs / 1000).toFixed(1)}s load, ${r.home.axe?.violations.length ?? "?"} accessibility issue types, ${r.home.snap.wordCount} words`;
  if (r.mobile.snap) m["home-mobile"] = `${r.mobile.snap.horizontalOverflow ? "overflows sideways" : "fits screen"}, smallest text ${r.mobile.snap.fonts.minPx ?? "?"}px`;
  m["mobile-menu"] = r.mobile.menu.found ? (r.mobile.menu.opened ? `opens (${r.mobile.menu.linksAfter} links)` : "did not open") : "no menu button";
  m["primary-action"] = r.primary.chosen ? `"${r.primary.chosen.name}" → ${r.primary.clicked ? (r.primary.changedPage ? r.primary.resultTitle || r.primary.resultUrl : "no page change") : (r.primary.note ?? "not clicked")}` : "no main action";
  m["navigation"] = `${r.nav.filter((n) => n.ok).length}/${r.nav.length} menu pages OK`;
  m["keyboard"] = `${r.keyboard.noIndicator}/${r.keyboard.stops.length} stops without focus outline; main action after ${r.keyboard.tabsToPrimary ?? "—"} tabs`;
  m["key-info"] = Object.entries(r.keyInfo).map(([k, v]) => `${k}:${v.found ? "✓" : "✗"}`).join(" ");
  if (r.forms.length) m["forms"] = r.forms.map((f) => `${f.form.fields.length} fields, ${f.form.fields.filter((x) => !x.hasLabel).length} unlabeled`).join("; ");
  for (const j of journeys) if (j.outcome !== "not_run") m[`persona-${j.persona}`] = `${j.outcome.replace(/_/g, " ")} after ${j.steps.length} steps, ${j.steps.filter((s) => s.confusion).length} confusion points`;
  return m;
}

export function loadPrevious(siteId: number, auditId: string, createdAt: string): PreviousAudit | null {
  const prev = db.previousCompletedAudit(siteId, createdAt, auditId);
  if (!prev?.report) return null;
  return { id: prev.id, createdAt: prev.created_at, report: JSON.parse(prev.report), evidence: JSON.parse(prev.evidence ?? "[]"), findings: db.getFindings(prev.id), checks: db.getChecks(prev.id) };
}

export interface ReportContext {
  report: AuditReport;
  findings: Finding[];
  checks: CheckResult[];
  evidence: Evidence[];
  previous: PreviousAudit | null;
  progress?: ProgressReport;
}

/** Builds the report from whatever produced the persona results (AI critic, subagents, or heuristics). */
export function buildReport(args: {
  url: string;
  r: ScriptedResults;
  net: NetworkLog;
  checks: CheckResult[];
  evidence: Evidence[];
  competitors: CompetitorReport;
  journeys: PersonaJourney[];
  personas: PersonaResult[];
  /** findings written by an AI (critic or subagents); null = heuristic mode */
  aiFindings: Finding[] | null;
  mode: AuditReport["mode"];
  provider: string;
  model: string;
  customTasks: string[];
  limitations: string[];
  previous: PreviousAudit | null;
}): ReportContext {
  const { r, net, checks, competitors, personas, limitations } = args;
  // Originality is anchored to the evidence-based competitor comparison for every persona,
  // including any that fell back to heuristic scoring.
  for (const p of personas) {
    p.scores.originality = anchorOriginality(p.scores.originality, competitors);
    Object.assign(p, finalizeScores(p.scores));
  }
  if (args.aiFindings && !competitors.originality) limitations.push(`Originality was not scored: ${(competitors.limitation ?? "no genuine alternatives could be verified").replace(/\.$/, "")}.`);
  const checkFindings = checks.filter((c) => !c.passed && !c.skipped).map(checkToFinding);
  const findings = args.aiFindings ? mergeFindings(checkFindings, args.aiFindings) : rankFindings(heuristicFindings(checks));
  const combined = combinedScore(personas);
  const report: AuditReport = {
    url: args.url,
    finalUrl: r.finalUrl,
    mode: args.mode,
    provider: args.provider,
    model: args.model,
    generatedAt: new Date().toISOString(),
    firstImpressions: args.aiFindings ? personas.map((p) => p.firstImpression).join(" ") : heuristicFirstImpression(r),
    personas,
    combinedScore: combined,
    verdicts: personas.map((p) => ({ persona: p.persona, verdict: p.verdict, recommend: p.recommend })),
    biggestProblems: findings.slice(0, 10).map((f) => f.key),
    findings,
    checks,
    journeys: args.journeys,
    accessibility: {
      technical: findings.filter((f) => f.problemType === "technical").map((f) => `${f.title}: ${f.whatHappened}`),
      practical: findings.filter((f) => f.problemType === "practical").map((f) => `${f.title}: ${f.whatHappened}`),
      cognitive: findings.filter((f) => f.problemType === "cognitive").map((f) => `${f.title}: ${f.whatHappened}`),
      automatedSummary: r.home.axe ? `axe-core found ${r.home.axe.violations.length} types of accessibility violations on the homepage (${r.home.axe.violations.reduce((s, v) => s + v.nodes.length, 0)}+ elements); ${r.home.axe.incomplete.length} rules need manual review.` : "Automated scan not run.",
      disclaimer: "Automated tools detect only part of real accessibility barriers. This is not a WCAG compliance or non-compliance determination — that requires manual testing with assistive technology (screen readers, keyboard-only, zoom) and real users.",
    },
    competitors,
    recommendations: heuristicRecommendations(findings),
    finalVerdict: { verdict: verdictFromScore(combined, competitors.reasonToExist), explanation: "" },
    limitations,
    safetyStops: [...new Set(net.safetyStops)],
    metrics: journeyMetrics(r, args.journeys),
    customTasks: args.customTasks,
    durationMs: 0,
  };
  report.finalVerdict.explanation = `Combined score ${combined}/100 across three simulated visitors. ${findings.filter((f) => SEVERITY_RANK[f.severity] >= 3).length} high or critical problems were found.${report.mode === "heuristic" ? " (Heuristic mode — judgement limited to automated checks.)" : ""}`;
  if (net.blocked.length) limitations.push(`${net.blocked.length} requests were blocked by the safety guard (private network, form submission, or payment pages).`);
  const ctx: ReportContext = { report, findings, checks, evidence: args.evidence, previous: args.previous };
  // History: deterministic comparison first
  ctx.progress = args.previous ? compareAudits(args.previous, { report, evidence: args.evidence, findings, checks }) : undefined;
  return ctx;
}

/** Applies the critic's combined judgement. Keys, verdict and history statuses are kept honest. */
export function applySynthesis(ctx: ReportContext, s: SynthesisOut): void {
  const { report, findings } = ctx;
  const renamed = mergeDuplicates(findings, s.duplicates ?? [], new Set(ctx.previous?.findings.map((f) => f.key)));
  const now = (ks: string[]) => [...new Set(ks.map((k) => renamed.get(k) ?? k))].filter((k) => keys.has(k));
  const keys = new Set(findings.map((f) => f.key));
  report.firstImpressions = s.first_impressions;
  const ranked = now(s.biggest_problems);
  report.biggestProblems = [...ranked, ...now(report.biggestProblems).filter((k) => !ranked.includes(k))].slice(0, 10);
  report.accessibility = { ...report.accessibility, ...s.accessibility };
  const mapRecs = (xs: SynthesisOut["recommendations"]["critical"]) => xs.map((x) => ({ title: x.title, solution: x.solution, benefit: x.benefit, relatedFindings: now(x.related_findings) }));
  report.recommendations = { critical: mapRecs(s.recommendations.critical), high: mapRecs(s.recommendations.high), medium: mapRecs(s.recommendations.medium), low: mapRecs(s.recommendations.low) };
  report.finalVerdict = { verdict: sanityCheckVerdict(s.final_verdict, report.combinedScore, report.competitors.reasonToExist), explanation: s.final_explanation };
  if (report.finalVerdict.verdict !== s.final_verdict) report.finalVerdict.explanation += ` (The critic proposed "${s.final_verdict}", adjusted to match the measured scores.)`;
  if (ctx.previous) {
    ctx.progress = compareAudits(ctx.previous, { report, evidence: ctx.evidence, findings, checks: ctx.checks });
    for (const rev of s.previous_findings_review) {
      const pf = ctx.progress.previousFindings.find((p) => p.key === rev.key);
      if (!pf || pf.status !== "not-re-observed") continue; // never override check-verified status
      if (rev.status === "fixed-verified" && rev.how && !pf.unsettled) {
        pf.status = "fixed-verified";
        pf.how = `Verified by observation in this audit: ${rev.how}`;
      } else if (rev.status === "still-present") {
        pf.status = "still-present";
        pf.how = `Still observed: ${rev.how}`;
      }
    }
    if (s.progress_narrative) ctx.progress.narrative = { improved: s.progress_narrative.improved, worse: s.progress_narrative.worse, remaining: s.progress_narrative.remaining, easierToUse: s.progress_narrative.easier_to_use, nextSteps: s.progress_narrative.next_steps };
    // keep the critic honest about noise: a change within normal run-to-run variation isn't a real change
    const combined = ctx.progress.scoreDeltas.find((d) => d.persona === "combined");
    const change = combined ? describeChange(combined.delta, ctx.progress.noiseFloor ?? null) : null;
    if (s.progress_narrative && change && !change.meaningful && ctx.progress.noiseFloor != null) {
      ctx.progress.narrative.easierToUse += ` (Note: the combined score changed ${change.text}, so this can't be called a measurable change.)`;
    }
  }
}

/** Re-runs the deterministic comparison (needed when no synthesis ran), tags findings, saves. */
export function finishAndSave(ctx: ReportContext, auditId: string, startedAt: number, opts: { synthesized: boolean }): AuditReport {
  const { report, findings, previous } = ctx;
  if (previous && !opts.synthesized) ctx.progress = compareAudits(previous, { report, evidence: ctx.evidence, findings, checks: ctx.checks });
  for (const f of findings) {
    const pf = previous?.findings.find((x) => x.key === f.key);
    f.history = pf ? { status: "persisting", previousSeverity: pf.severity, change: ({ worse: "worse", improved: "better" } as const)[ctx.progress?.previousFindings.find((x) => x.key === f.key)?.status as "worse" | "improved"] ?? "same" } : previous ? { status: "new" } : undefined;
  }
  report.progress = ctx.progress;
  report.durationMs = Date.now() - startedAt;
  db.saveResults(auditId, report, ctx.evidence, ctx.checks, findings);
  return report;
}
