import { describeChange, noiseFloorFor } from "../calibration.js";
import { JOURNEYS } from "../engine/journeys.js";
import { CATEGORIES, PERSONA_IDS, SEVERITY_RANK, type AuditReport, type CheckResult, type Evidence, type Finding, type PreviousFindingStatus, type ProgressReport } from "../types.js";

export interface PreviousAudit {
  id: string;
  createdAt: string;
  report: AuditReport;
  evidence: Evidence[];
  findings: Finding[];
  checks: CheckResult[];
}

const JOURNEY_LABELS: Record<string, string> = {
  ...Object.fromEntries(Object.values(JOURNEYS).map((j) => [j.id, j.label])),
  "persona-inexperienced": "Inexperienced visitor walkthrough",
  "persona-impatient": "Impatient visitor walkthrough",
  "persona-skeptical": "Skeptical visitor walkthrough",
};

function firstShot(evidence: Evidence[], journeyId: string): string | undefined {
  return evidence.find((e) => e.journeyId === journeyId && e.screenshot)?.screenshot;
}
function lastShot(evidence: Evidence[], journeyId: string): string | undefined {
  return evidence.filter((e) => e.journeyId === journeyId && e.screenshot).at(-1)?.screenshot;
}

type Checks = Map<string, CheckResult>;
type Timing = { ms?: number; transferKB?: number } | undefined;
const names = (cs: CheckResult[]) => cs.map((c) => `"${c.label ?? c.id}"`).join(", ");
const secs = (c?: CheckResult) => `${((((c?.value as Timing)?.ms ?? 0)) / 1000).toFixed(1)}s`;
/** Loading time depends on the connection. It only counts as changed when it's far off, or the page's size is. */
export function justTiming(before: CheckResult | undefined, now: CheckResult): boolean {
  const a = before?.value as Timing, b = now.value as Timing;
  if (typeof a?.ms !== "number" || typeof b?.ms !== "number") return false;
  const near = (x: number, y: number, by: number) => Math.min(x, y) > by * Math.max(x, y);
  return near(a.ms, b.ms, 0.6) && (!a.transferKB || !b.transferKB || near(a.transferKB, b.transferKB, 0.8));
}
/** Did an automated check, not a visitor's opinion, move the same way? */
function measuredChange(f: Finding, before: Checks, now: Checks, direction: number): boolean {
  return f.relatedChecks.some((id) => {
    const a = before.get(id), b = now.get(id);
    return !!a && !!b && !a.passed && !b.passed && Math.sign(SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]) === direction && !justTiming(a, b);
  });
}

/**
 * What re-running the automated checks says about an earlier problem, or null if they can't tell.
 * Only checks that failed back then count: one that was already passing proves nothing by passing again.
 */
export function checkVerdict(f: Finding, before: Checks, now: Checks): Pick<PreviousFindingStatus, "status" | "how" | "unsettled"> | null {
  const failed = f.relatedChecks.filter((id) => before.get(id) && !before.get(id)!.passed && !before.get(id)!.skipped);
  const again = failed.map((id) => now.get(id)).filter((c): c is CheckResult => !!c && !c.skipped);
  if (!again.length) return null;
  const failing = again.find((c) => !c.passed);
  const passing = again.filter((c) => c.passed && !justTiming(before.get(c.id), c));
  if (failing && passing.length) return { status: "improved", how: `Partly fixed. Passes now: ${names(passing)}. Still fails: ${names(again.filter((c) => !c.passed))}.` };
  if (failing) return { status: "still-present", how: `Automated check still fails: ${names(again.filter((c) => !c.passed))}.` };
  if (again.length < failed.length) return null;
  const luck = again.find((c) => justTiming(before.get(c.id), c));
  if (luck) return { status: "not-re-observed", unsettled: true, how: `Faster this time (${secs(luck)} instead of ${secs(before.get(luck.id))}), but the page is about the same size, so the connection alone could explain it.` };
  return { status: "fixed-verified", how: `Re-ran automated check${again.length > 1 ? "s" : ""}, now passing: ${names(again)}.` };
}

/**
 * Deterministic comparison. A previous problem is only "fixed-verified" when the automated
 * check(s) that measured it ran again and passed. Otherwise absence is reported as
 * "not-re-observed" — never as fixed.
 */
export function compareAudits(
  prev: PreviousAudit,
  cur: { report: AuditReport; evidence: Evidence[]; findings: Finding[]; checks: CheckResult[] },
): ProgressReport {
  const curByKey = new Map(cur.findings.map((f) => [f.key, f]));
  const prevKeys = new Set(prev.findings.map((f) => f.key));
  const curChecks = new Map(cur.checks.map((c) => [c.id, c]));
  const prevChecks = new Map(prev.checks.map((c) => [c.id, c]));

  const previousFindings: PreviousFindingStatus[] = prev.findings.map((pf) => {
    const now = curByKey.get(pf.key);
    if (now) {
      const d = SEVERITY_RANK[now.severity] - SEVERITY_RANK[pf.severity];
      const real = d !== 0 && (Math.abs(d) >= 2 || measuredChange(pf, prevChecks, curChecks, Math.sign(d)));
      return { key: pf.key, title: pf.title, previousSeverity: pf.severity, currentSeverity: now.severity, status: !real ? "still-present" : d > 0 ? "worse" : "improved", how: d === 0 ? "Observed again in this audit." : real ? `Severity changed from ${pf.severity} to ${now.severity}.` : `Observed again. Rated ${now.severity} this time and ${pf.severity} last time, but one step can be a difference of opinion between runs, so it isn't counted as a change.` };
    }
    const says = checkVerdict(pf, prevChecks, curChecks);
    if (says) return { key: pf.key, title: pf.title, previousSeverity: pf.severity, ...says };
    return { key: pf.key, title: pf.title, previousSeverity: pf.severity, status: "not-re-observed", how: "Not encountered in this audit, but there is no automated check to confirm it's fixed. Treat as unverified." };
  });

  const newProblems = cur.findings.filter((f) => !prevKeys.has(f.key)).map((f) => ({ key: f.key, title: f.title, severity: f.severity }));

  const scoreDeltas: ProgressReport["scoreDeltas"] = PERSONA_IDS.map((p) => {
    const a = prev.report.personas.find((x) => x.persona === p)?.normalized ?? 0;
    const b = cur.report.personas.find((x) => x.persona === p)?.normalized ?? 0;
    return { persona: p, previous: a, current: b, delta: b - a };
  });
  scoreDeltas.push({ persona: "combined", previous: prev.report.combinedScore, current: cur.report.combinedScore, delta: cur.report.combinedScore - prev.report.combinedScore });

  const categoryDeltas: ProgressReport["categoryDeltas"] = [];
  for (const p of PERSONA_IDS) {
    for (const c of CATEGORIES) {
      categoryDeltas.push({ persona: p, category: c.id, previous: prev.report.personas.find((x) => x.persona === p)?.scores[c.id]?.points ?? null, current: cur.report.personas.find((x) => x.persona === p)?.scores[c.id]?.points ?? null });
    }
  }

  const journeyIds = [...new Set([...prev.evidence, ...cur.evidence].map((e) => e.journeyId))].filter((j) => JOURNEY_LABELS[j]);
  const metric = (r: AuditReport, j: string): string | undefined => r.metrics?.[j];
  const journeyComparisons = journeyIds.map((j) => ({
    journeyId: j,
    label: JOURNEY_LABELS[j],
    before: j.startsWith("persona-") ? lastShot(prev.evidence, j) : firstShot(prev.evidence, j),
    after: j.startsWith("persona-") ? lastShot(cur.evidence, j) : firstShot(cur.evidence, j),
    beforeAuditId: prev.id,
    metricBefore: metric(prev.report, j),
    metricAfter: metric(cur.report, j),
  }));

  // Deterministic narrative (the AI critic may replace it with a richer one)
  const fixed = previousFindings.filter((p) => p.status === "fixed-verified");
  const improved = previousFindings.filter((p) => p.status === "improved");
  const worse = previousFindings.filter((p) => p.status === "worse");
  const remaining = previousFindings.filter((p) => p.status === "still-present");
  const unverified = previousFindings.filter((p) => p.status === "not-re-observed");
  const combined = scoreDeltas.at(-1)!;
  const noise = noiseFloorFor(cur.report.mode);
  const change = describeChange(combined.delta, noise);
  const minMove = noise !== null ? Math.max(3, noise + 1) : 3;
  const narrative: ProgressReport["narrative"] = {
    improved: [
      ...fixed.map((f) => `Fixed (verified): ${f.title} — ${f.how}`),
      ...improved.map((f) => f.currentSeverity ? `Less severe: ${f.title} (${f.previousSeverity} → ${f.currentSeverity})` : `${f.title}: ${f.how}`),
      ...scoreDeltas.filter((d) => d.delta >= minMove && d.persona !== "combined").map((d) => `${d.persona} score up ${d.delta} points (${d.previous} → ${d.current})`),
    ],
    worse: [
      ...worse.map((f) => `Got worse: ${f.title} (${f.previousSeverity} → ${f.currentSeverity})`),
      ...newProblems.filter((n) => SEVERITY_RANK[n.severity] >= 2).map((n) => `New ${n.severity} problem: ${n.title}`),
      ...scoreDeltas.filter((d) => d.delta <= -minMove && d.persona !== "combined").map((d) => `${d.persona} score down ${-d.delta} points (${d.previous} → ${d.current})`),
    ],
    remaining: [...remaining.map((f) => `${f.title} (${f.previousSeverity})`), ...unverified.map((f) => `Unverified: ${f.title} — not seen this time, not confirmed fixed`)],
    easierToUse:
      change.meaningful && combined.delta > 0 && worse.length === 0
        ? `Yes, measurably: the combined score changed ${change.text}, and ${fixed.length} previously reported ${fixed.length === 1 ? "problem is" : "problems are"} verifiably fixed.`
        : change.meaningful && combined.delta < 0
          ? `No — it got harder to use: the combined score changed ${change.text}.`
          : `Not meaningfully: the combined score changed ${change.text}. ${fixed.length} ${fixed.length === 1 ? "problem" : "problems"} verifiably fixed, ${remaining.length} still present, ${newProblems.length} new.`,
    nextSteps: cur.report.biggestProblems.slice(0, 5).map((k) => cur.findings.find((f) => f.key === k)?.title ?? k),
  };

  return { noiseFloor: noise, previousAuditId: prev.id, previousDate: prev.createdAt, scoreDeltas, categoryDeltas, newProblems, previousFindings, journeyComparisons, narrative };
}
