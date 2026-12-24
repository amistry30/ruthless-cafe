export type PersonaId = "inexperienced" | "impatient" | "skeptical";
export const PERSONA_IDS: PersonaId[] = ["inexperienced", "impatient", "skeptical"];

export type Severity = "critical" | "high" | "medium" | "low";
export const SEVERITY_RANK: Record<Severity, number> = { critical: 4, high: 3, medium: 2, low: 1 };

/** How sure are we? Observed = seen directly in the browser. */
export type Certainty = "observed" | "inferred" | "unverified";
export type ProblemType = "technical" | "practical" | "cognitive";

export type CategoryId =
  | "understanding"
  | "navigation"
  | "accessibility"
  | "purpose"
  | "trust"
  | "originality";

export const CATEGORIES: { id: CategoryId; label: string; max: number }[] = [
  { id: "understanding", label: "Ease of Understanding", max: 20 },
  { id: "navigation", label: "Navigation and Usability", max: 20 },
  { id: "accessibility", label: "Accessibility and Inclusivity", max: 20 },
  { id: "purpose", label: "Clarity of Purpose", max: 15 },
  { id: "trust", label: "User Trust and Confidence", max: 10 },
  { id: "originality", label: "Originality and Reason to Exist", max: 15 },
];

export interface Evidence {
  id: string; // E1, E2...
  journeyId: string;
  kind: "screenshot" | "observation" | "check" | "interaction";
  url: string;
  title: string;
  detail: string;
  element?: string;
  screenshot?: string; // file name inside the audit directory
  viewport?: "desktop" | "mobile";
  persona?: PersonaId;
  data?: unknown;
}

/** A deterministic, re-runnable check. Used to *verify* fixes between audits. */
export interface CheckResult {
  id: string;
  label: string;
  /** title used when the check fails, phrased as the problem */
  problem?: string;
  passed: boolean;
  /** true when the check could not be run (e.g. page failed to load) */
  skipped?: boolean;
  value?: unknown;
  evidence: string[];
  severity: Severity;
  problemType: ProblemType;
  personas: PersonaId[];
  /** plain-language explanation of what failing means for a visitor */
  plain: string;
  fix: string;
}

export interface Finding {
  key: string; // stable identifier used to match across audits
  title: string;
  whatHappened: string;
  whyConfusing: string;
  visitorThought: string;
  abandonmentRisk: "none" | "low" | "medium" | "high";
  fix: string;
  fixBenefit: string;
  severity: Severity;
  problemType: ProblemType;
  certainty: Certainty;
  personas: PersonaId[];
  evidence: string[];
  url?: string;
  relatedChecks: string[];
  source: "automated-check" | "ai-critic" | "heuristic";
  /** filled by history comparison */
  history?: { status: "new" | "persisting"; previousSeverity?: Severity; change?: "worse" | "better" | "same" };
}

export interface CategoryScore {
  points: number | null; // null = insufficient evidence
  max: number;
  rationale: string;
  evidence: string[];
}

export interface PersonaResult {
  persona: PersonaId;
  firstImpression: string;
  verdict: "would use" | "might use" | "would leave";
  recommend: boolean;
  summary: string;
  scores: Record<CategoryId, CategoryScore>;
  total: number; // sum of scored categories
  scoredMax: number; // max of scored categories
  normalized: number; // 0-100
  abandonmentPoints: { where: string; why: string; evidence: string[]; url?: string }[];
}

export interface ExplorerStep {
  step: number;
  url: string;
  observation: string;
  thought: string;
  confusion: string | null;
  confidence: number;
  action: { type: string; elementId?: string; elementLabel?: string; text?: string };
  outcome: string;
  evidence: string;
}

export interface PersonaJourney {
  persona: PersonaId;
  goal: string;
  outcome: "succeeded" | "gave_up" | "step_limit" | "stopped_for_safety" | "error" | "not_run";
  steps: ExplorerStep[];
  note?: string;
}

export interface Competitor {
  name: string;
  url: string;
  whatItOffers: string;
  source: string; // URL where this was verified
  /** how we found it */
  origin?: "user-supplied" | "web-search" | "ai-suggested";
  /** set by the comparison step: false = loaded fine but isn't really an alternative */
  relevant?: boolean;
  observed?: {
    reachable: boolean;
    title?: string;
    loadMs?: number;
    a11yViolations?: number;
    mobileOverflow?: boolean;
    screenshot?: string;
    evidence?: string;
    error?: string;
  };
}

export interface CompetitorReport {
  performed: boolean;
  method: string;
  /** when the alternatives were really looked at, and how the site described itself then */
  checkedAt?: string;
  pitch?: string;
  limitation?: string;
  problemSolved: string;
  competitors: Competitor[];
  comparison: { competitor: string; easeOfUse: string; accessibility: string; functionality: string; clarity: string; differentiation: string; valueProposition: string }[];
  differentiation: string;
  underservedAudience: string | null;
  necessityVerdict: string;
  reasonToExist: "convincing" | "weak" | "none-found" | "unknown";
  facts: string[];
  opinions: string[];
  /** Evidence-based originality anchor (0–15) used by every persona's "Originality and Reason to Exist" score. */
  originality?: { points: number; rationale: string };
}

export interface Recommendation {
  title: string;
  solution: string;
  benefit: string;
  relatedFindings: string[];
}

export type FinalVerdict = "Excellent" | "Good" | "Mediocre" | "Poor" | "Fundamentally Flawed" | "Potentially Unnecessary";

export interface PreviousFindingStatus {
  key: string;
  title: string;
  previousSeverity: Severity;
  status: "fixed-verified" | "still-present" | "improved" | "worse" | "not-re-observed";
  how: string;
  /** a check passes now, but chance could explain it, so nobody may call it fixed */
  unsettled?: boolean;
  currentSeverity?: Severity;
}

export interface ProgressReport {
  /** largest run-to-run change measured by calibration for this mode (null = not calibrated) */
  noiseFloor?: number | null;
  previousAuditId: string;
  previousDate: string;
  scoreDeltas: { persona: PersonaId | "combined"; previous: number; current: number; delta: number }[];
  categoryDeltas: { persona: PersonaId; category: CategoryId; previous: number | null; current: number | null }[];
  newProblems: { key: string; title: string; severity: Severity }[];
  previousFindings: PreviousFindingStatus[];
  journeyComparisons: { journeyId: string; label: string; before?: string; after?: string; beforeAuditId: string; metricBefore?: string; metricAfter?: string }[];
  narrative: { improved: string[]; worse: string[]; remaining: string[]; easierToUse: string; nextSteps: string[] };
}

export interface AuditReport {
  url: string;
  finalUrl: string;
  mode: "ai" | "heuristic" | "subagents";
  provider: string;
  model: string;
  generatedAt: string;
  firstImpressions: string;
  personas: PersonaResult[];
  combinedScore: number;
  verdicts: { persona: PersonaId; verdict: string; recommend: boolean }[];
  biggestProblems: string[]; // finding keys ranked
  findings: Finding[];
  checks: CheckResult[];
  journeys: PersonaJourney[];
  accessibility: {
    technical: string[];
    practical: string[];
    cognitive: string[];
    automatedSummary: string;
    disclaimer: string;
  };
  competitors: CompetitorReport;
  recommendations: { critical: Recommendation[]; high: Recommendation[]; medium: Recommendation[]; low: Recommendation[] };
  finalVerdict: { verdict: FinalVerdict; explanation: string };
  limitations: string[];
  safetyStops: string[];
  /** short per-journey metrics, compared between audits */
  metrics: Record<string, string>;
  customTasks: string[];
  durationMs: number;
  progress?: ProgressReport;
}
