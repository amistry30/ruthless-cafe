import { z } from "zod";
import type { NetworkLog } from "../engine/browser.js";
import type { ScriptedResults } from "../engine/journeys.js";
import { CRITIC_PERSONALITY, PERSONAS } from "../personas.js";
import type { LLMProvider, Part } from "../providers/types.js";
import { CATEGORIES, type CategoryId, type CategoryScore, type CheckResult, type CompetitorReport, type Evidence, type FinalVerdict, type Finding, type PersonaId, type PersonaJourney, type PersonaResult, type ProgressReport } from "../types.js";
import { checksSummary, competitorSummary, evidenceList, journeyTranscript, pickPersonaImages, siteFacts } from "./evidencePack.js";
import { finalizeScores } from "./scoring.js";

const Score = z.object({ points: z.number().nullable(), rationale: z.string(), evidence: z.array(z.string()) });
const FindingSchema = z.object({
  key: z.string().describe("short stable kebab-case id, e.g. 'unclear-hero-headline'. Reuse a known key if it is the same problem."),
  title: z.string(),
  what_happened: z.string(),
  why_confusing: z.string(),
  visitor_thought: z.string().describe("what this visitor would probably think, in their voice"),
  abandonment_risk: z.enum(["none", "low", "medium", "high"]),
  fix: z.string().describe("specific change, not vague advice"),
  fix_benefit: z.string(),
  severity: z.enum(["critical", "high", "medium", "low"]),
  problem_type: z.enum(["technical", "practical", "cognitive"]),
  certainty: z.enum(["observed", "inferred", "unverified"]),
  evidence: z.array(z.string()),
  url: z.string().nullable(),
  related_checks: z.array(z.string()).describe("ids of automated checks that measure this problem, if any"),
});
export const PersonaSchema = z.object({
  first_impression: z.string(),
  verdict: z.enum(["would use", "might use", "would leave"]),
  would_recommend: z.boolean(),
  summary: z.string(),
  scores: z.object({ understanding: Score, navigation: Score, accessibility: Score, purpose: Score, trust: Score, originality: Score }),
  findings: z.array(FindingSchema),
  abandonment_points: z.array(z.object({ where: z.string(), why: z.string(), evidence: z.array(z.string()), url: z.string().nullable() })),
});
export type PersonaOut = z.infer<typeof PersonaSchema>;

/** How far a persona may move away from the evidence-based originality anchor. */
export const ORIGINALITY_SPREAD = 3;

/**
 * Keeps originality grounded in the competitor comparison: when an anchor exists, a missing score
 * is filled from it and an outlying score is pulled back within ±ORIGINALITY_SPREAD.
 */
export function anchorOriginality(score: CategoryScore, competitors: CompetitorReport): CategoryScore {
  const anchor = competitors.originality;
  if (!anchor) return score;
  const competitorEvidence = competitors.competitors.map((c) => c.observed?.evidence).filter((x): x is string => !!x);
  if (score.points === null) {
    return { points: anchor.points, max: score.max, rationale: `From the competitor comparison: ${anchor.rationale}`, evidence: competitorEvidence.slice(0, 5) };
  }
  const lo = Math.max(0, anchor.points - ORIGINALITY_SPREAD);
  const hi = Math.min(score.max, anchor.points + ORIGINALITY_SPREAD);
  const clamped = Math.max(lo, Math.min(hi, score.points));
  return {
    ...score,
    points: clamped,
    rationale: clamped !== score.points ? `${score.rationale} (Adjusted from ${score.points} to ${clamped} to stay within ±${ORIGINALITY_SPREAD} of the competitor-based anchor of ${anchor.points}/15.)` : score.rationale,
    evidence: score.evidence.length ? score.evidence : competitorEvidence.slice(0, 5),
  };
}

function validEvidence(ids: string[], known: Set<string>): string[] {
  return [...new Set(ids.map((s) => s.trim().toUpperCase()).filter((s) => known.has(s)))];
}

/**
 * Turns a persona evaluation (from the AI critic or a Claude Code visitor subagent) into a
 * PersonaResult + findings: scores clamped, fabricated evidence IDs stripped, claims without
 * evidence downgraded to "unverified", unknown check IDs dropped, originality anchored.
 */
export function personaFromOutput(
  out: PersonaOut,
  persona: PersonaId,
  evidence: Evidence[],
  checks: CheckResult[],
  competitors: CompetitorReport,
  source: Finding["source"],
): { result: PersonaResult; findings: Finding[] } {
  const known = new Set(evidence.map((e) => e.id));
  const scores = {} as Record<CategoryId, CategoryScore>;
  for (const c of CATEGORIES) {
    const s = out.scores[c.id];
    scores[c.id] = { points: s.points === null ? null : Math.max(0, Math.min(c.max, s.points)), max: c.max, rationale: s.rationale, evidence: validEvidence(s.evidence, known) };
  }
  scores.originality = anchorOriginality(scores.originality, competitors);
  const findings: Finding[] = out.findings.map((f) => {
    const ev = validEvidence(f.evidence, known);
    return {
      key: f.key.toLowerCase().replace(/[^a-z0-9:.-]+/g, "-").slice(0, 80),
      title: f.title,
      whatHappened: f.what_happened,
      whyConfusing: f.why_confusing,
      visitorThought: f.visitor_thought,
      abandonmentRisk: f.abandonment_risk,
      fix: f.fix,
      fixBenefit: f.fix_benefit,
      severity: f.severity,
      problemType: f.problem_type,
      // a claim with no valid evidence cannot be "observed"
      certainty: ev.length === 0 ? "unverified" : f.certainty,
      personas: [persona],
      evidence: ev,
      url: f.url ?? undefined,
      relatedChecks: f.related_checks.filter((id) => checks.some((c) => c.id === id)),
      source,
    };
  });
  const result: PersonaResult = {
    persona,
    firstImpression: out.first_impression,
    verdict: out.verdict,
    recommend: out.would_recommend,
    summary: out.summary,
    scores,
    ...finalizeScores(scores),
    abandonmentPoints: out.abandonment_points.map((a) => ({ where: a.where, why: a.why, evidence: validEvidence(a.evidence, known), url: a.url ?? undefined })),
  };
  return { result, findings };
}

export async function critiquePersona(args: {
  provider: LLMProvider;
  persona: PersonaId;
  r: ScriptedResults;
  net: NetworkLog;
  checks: CheckResult[];
  evidence: Evidence[];
  journeys: PersonaJourney[];
  competitors: CompetitorReport;
  knownKeys: string[];
  dir: string;
}): Promise<{ result: PersonaResult; findings: Finding[] }> {
  const { provider, persona, r, net, checks, evidence, journeys, competitors } = args;
  const P = PERSONAS[persona];
  const own = journeys.find((j) => j.persona === persona);
  const others = journeys.filter((j) => j.persona !== persona);
  const parts: Part[] = [
    {
      type: "text",
      text: `Evaluate this website strictly from the perspective of ${P.name}.
Who they are: ${P.description}
They struggle with: ${P.struggles.join(", ")}.
Their primary question: "${P.question}"

=== SITE FACTS (measured in a real browser) ===
${siteFacts(r, net)}

=== THIS PERSONA'S OWN WALKTHROUGH (simulated visitor driving a real browser) ===
${own ? journeyTranscript(own) : "not run"}

=== OTHER PERSONAS' WALKTHROUGHS (for context only) ===
${others.map(journeyTranscript).join("\n")}

=== AUTOMATED CHECKS ===
${checksSummary(checks)}

=== COMPETITOR RESEARCH ===
${competitorSummary(competitors)}

=== EVIDENCE LOG (cite these IDs) ===
${evidenceList(evidence, (e) => !e.persona || e.persona === persona)}

=== KNOWN ISSUE KEYS (reuse if you describe the same problem) ===
${args.knownKeys.slice(0, 80).join(", ") || "none"}

Scoring categories and maximum points: ${CATEGORIES.map((c) => `${c.id} = ${c.label} (max ${c.max})`).join("; ")}.
- Score ONLY from this persona's point of view. Be strict. Use null where evidence is genuinely insufficient.
- Originality and Reason to Exist: ${competitors.originality ? `the competitor comparison above gives an ORIGINALITY ANCHOR of ${competitors.originality.points}/15. Start from it and adjust by at most ${ORIGINALITY_SPREAD} points for how much this persona would care about the difference. Do not return null.` : "no competitor comparison is available, so return null unless the evidence itself clearly shows what makes the site different."}
- Findings: list every meaningful problem this persona would hit, most damaging first, including small sources of confusion. Do not just restate automated checks — translate them into what this visitor experiences, and add problems the checks can't see (wording, clarity, trust, value).
- Abandonment points: the exact moments this persona would give up, with evidence.
- Do not pretend anything was tested that isn't in the evidence.`,
    },
    ...pickPersonaImages(evidence, r, persona, args.dir),
  ];

  const out: PersonaOut = await provider.json({ system: CRITIC_PERSONALITY, parts, schema: PersonaSchema, schemaName: "persona_evaluation" });
  return personaFromOutput(out, persona, evidence, checks, competitors, "ai-critic");
}

const Rec = z.object({ title: z.string(), solution: z.string(), benefit: z.string(), related_findings: z.array(z.string()) });
export const SynthesisSchema = z.object({
  first_impressions: z.string().describe("What the site communicates immediately and whether its purpose is obvious (3-6 sentences)"),
  biggest_problems: z.array(z.string()).describe("finding keys, most damaging first (max 10)"),
  duplicates: z.array(z.object({ keep: z.string(), same: z.array(z.string()) })).optional().describe("Findings by different visitors about exactly the same problem: the key to keep, and the other keys. Not for problems that are only related."),
  accessibility: z.object({ technical: z.array(z.string()), practical: z.array(z.string()), cognitive: z.array(z.string()) }),
  recommendations: z.object({ critical: z.array(Rec), high: z.array(Rec), medium: z.array(Rec), low: z.array(Rec) }),
  final_verdict: z.enum(["Excellent", "Good", "Mediocre", "Poor", "Fundamentally Flawed", "Potentially Unnecessary"]),
  final_explanation: z.string(),
  previous_findings_review: z.array(z.object({ key: z.string(), status: z.enum(["still-present", "fixed-verified", "improved", "worse", "not-checked"]), how: z.string() })),
  progress_narrative: z
    .object({ improved: z.array(z.string()), worse: z.array(z.string()), remaining: z.array(z.string()), easier_to_use: z.string(), next_steps: z.array(z.string()) })
    .nullable(),
});
export type SynthesisOut = z.infer<typeof SynthesisSchema>;

export async function synthesize(args: {
  provider: LLMProvider;
  r: ScriptedResults;
  net: NetworkLog;
  personas: PersonaResult[];
  findings: Finding[];
  competitors: CompetitorReport;
  evidence: Evidence[];
  combined: number;
  previous?: { findings: Finding[]; deterministic: ProgressReport } | null;
  homeImage: Part | null;
}): Promise<SynthesisOut> {
  const { provider, r, net, personas, findings, competitors, previous } = args;
  const text = `You have three persona evaluations of the same website. Produce the combined report.

=== SITE FACTS ===
${siteFacts(r, net)}

=== PERSONA RESULTS ===
${personas.map((p) => `${PERSONAS[p.persona].name}: ${p.normalized}/100 (${p.total}/${p.scoredMax}), verdict "${p.verdict}". ${p.summary}\n  Scores: ${CATEGORIES.map((c) => `${c.id}=${p.scores[c.id].points ?? "n/a"}/${c.max}`).join(", ")}`).join("\n")}
Combined score (computed): ${args.combined}/100

=== ALL FINDINGS (key | severity | certainty | personas | title — what happened) ===
${findings.map((f) => `${f.key} | ${f.severity} | ${f.certainty} | ${f.personas.join("+")} | ${f.title} — ${f.whatHappened.slice(0, 220)}`).join("\n")}

=== COMPETITOR RESEARCH ===
${competitorSummary(competitors)}

=== EVIDENCE LOG ===
${evidenceList(args.evidence)}

${
  previous
    ? `=== PREVIOUS AUDIT (${previous.deterministic.previousDate}) ===
Previous findings (review each: is it still present, verifiably fixed, improved, worse — or not checked this time? Only say "fixed-verified" if the current evidence directly shows the fix; absence of a finding is NOT proof of a fix):
${previous.findings.map((f) => `${f.key} | ${f.severity} | ${f.title} — ${f.whatHappened.slice(0, 160)}`).join("\n")}
Score changes: ${previous.deterministic.scoreDeltas.map((d) => `${d.persona} ${d.previous}→${d.current}`).join(", ")}
Deterministic status (from re-run automated checks): ${previous.deterministic.previousFindings.map((p) => `${p.key}=${p.status}`).join(", ")}
Write progress_narrative: what improved, what got worse, what remains, whether the site is now easier to use, and what to fix next.`
    : "There is no previous audit: return an empty previous_findings_review and null progress_narrative."
}

Rules for the combined report:
- biggest_problems: rank by real damage to visitors (abandonment, number of personas affected, severity, certainty).
- accessibility: plain-language bullet points, separated into technical (code-level barriers), practical (usability barriers), cognitive (understanding/overload). Note that automated tools only catch some issues and this is not a WCAG compliance determination.
- recommendations: specific solutions (what exactly to change) with the benefit to visitors. Critical = blocks visitors or destroys trust; High = causes abandonment; Medium = friction; Low = polish. Recommend fundamental redesign if warranted.
- final_verdict: one of the six. Use "Potentially Unnecessary" only if the competitor evidence shows no convincing reason to exist. Don't soften legitimate criticism.`;
  const parts: Part[] = [{ type: "text", text }];
  if (args.homeImage) parts.push({ type: "text", text: "Homepage screenshot:" }, args.homeImage);
  return provider.json({ system: CRITIC_PERSONALITY, parts, schema: SynthesisSchema, schemaName: "audit_synthesis" });
}

export type { FinalVerdict };
