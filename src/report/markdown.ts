import { PERSONAS } from "../personas.js";
import { buildFixPrompts } from "./fixPrompts.js";
import { CATEGORIES, type AuditReport, type Evidence } from "../types.js";

/** A portable, shareable version of the report. */
export function toMarkdown(r: AuditReport, evidence: Evidence[], auditId: string): string {
  const L: string[] = [];
  const ev = (ids: string[]) => (ids.length ? ` _(evidence: ${ids.join(", ")})_` : "");
  const f = (k: string) => r.findings.find((x) => x.key === k);
  L.push(`# Ruthless audit: ${r.finalUrl}`, "", `Audited ${new Date(r.generatedAt).toUTCString()} · mode: **${r.mode === "subagents" ? "Claude Code subagents" : r.mode}**${r.mode === "subagents" ? "" : ` (${r.provider}${r.mode === "ai" ? ` / ${r.model}` : ""})`} · audit id \`${auditId}\``, "");
  L.push(`## J. Final verdict: **${r.finalVerdict.verdict}** — ${r.combinedScore}/100`, "", r.finalVerdict.explanation, "");
  L.push("## A. First impressions", "", r.firstImpressions, "");
  L.push("## B. Overall verdict by persona", "");
  for (const p of r.personas) L.push(`- **${PERSONAS[p.persona].name}** — ${p.verdict}${p.recommend ? ", would recommend" : ", would not recommend"}. ${p.summary}`);
  L.push("", "## C. Persona scorecards", "");
  L.push(`| Category | Max | ${r.personas.map((p) => PERSONAS[p.persona].short).join(" | ")} |`, `|---|---|${r.personas.map(() => "---").join("|")}|`);
  for (const c of CATEGORIES) L.push(`| ${c.label} | ${c.max} | ${r.personas.map((p) => p.scores[c.id].points ?? "n/a").join(" | ")} |`);
  L.push(`| **Total (normalized /100)** | | ${r.personas.map((p) => `**${p.normalized}** (${p.total}/${p.scoredMax})`).join(" | ")} |`, "", `**Combined score: ${r.combinedScore}/100**`, "");
  for (const p of r.personas) {
    L.push(`### ${PERSONAS[p.persona].name}`, "", `> ${PERSONAS[p.persona].question}`, "", p.firstImpression, "");
    for (const c of CATEGORIES) L.push(`- **${c.label}: ${p.scores[c.id].points ?? "not scored"}/${c.max}** — ${p.scores[c.id].rationale}${ev(p.scores[c.id].evidence)}`);
    L.push("");
  }
  L.push("## D. Biggest problems", "");
  r.biggestProblems.forEach((k, i) => {
    const x = f(k);
    if (x) L.push(`${i + 1}. **${x.title}** (${x.severity}, ${x.certainty}) — ${x.whatHappened}${ev(x.evidence)}`);
  });
  L.push("", "## E. Confusion report", "");
  for (const x of r.findings.filter((x) => x.source !== "automated-check" || x.severity !== "low")) {
    L.push(`### ${x.title}`, `- **Severity:** ${x.severity} · **Type:** ${x.problemType} · **Certainty:** ${x.certainty} · **Personas:** ${x.personas.join(", ")}${x.history ? ` · **History:** ${x.history.status}${x.history.change ? ` (${x.history.change})` : ""}` : ""}`);
    L.push(`- **What happened:** ${x.whatHappened}`);
    if (x.whyConfusing && x.whyConfusing !== x.whatHappened) L.push(`- **Why it's confusing:** ${x.whyConfusing}`);
    if (x.visitorThought) L.push(`- **What the visitor thinks:** "${x.visitorThought}"`);
    L.push(`- **Abandonment risk:** ${x.abandonmentRisk}`, `- **Fix:** ${x.fix}${x.fixBenefit ? ` — ${x.fixBenefit}` : ""}`);
    if (x.url) L.push(`- **Page:** ${x.url}`);
    if (x.evidence.length) L.push(`- **Evidence:** ${x.evidence.map((id) => { const e = evidence.find((y) => y.id === id); return e ? `${id} (${e.title}${e.screenshot ? `, screenshot ${e.screenshot}` : ""})` : id; }).join("; ")}`);
    L.push("");
  }
  L.push("## F. Accessibility report", "", `_${r.accessibility.disclaimer}_`, "", r.accessibility.automatedSummary, "");
  for (const k of ["technical", "practical", "cognitive"] as const) {
    L.push(`### ${k[0].toUpperCase() + k.slice(1)}`, ...(r.accessibility[k].length ? r.accessibility[k].map((s) => `- ${s}`) : ["- Nothing detected (not proof of absence)."]), "");
  }
  const c = r.competitors;
  L.push("## G. Competitor and necessity report", "");
  if (c.originality) L.push(`**Originality anchor:** ${c.originality.points}/15 — ${c.originality.rationale}`, "");
  if (!c.performed) L.push(`Not performed: ${c.limitation}`, "");
  else {
    L.push(`Method: ${c.method}`, "", c.problemSolved ? `**Problem solved:** ${c.problemSolved}` : "", "");
    for (const x of c.competitors) L.push(`- **${x.name}** (${x.url})${x.origin ? ` [${x.origin}]` : ""} — ${x.whatItOffers} _[source: ${x.source}]_${x.observed?.reachable ? ` · observed: ${(x.observed.loadMs! / 1000).toFixed(1)}s load, ${x.observed.a11yViolations} a11y issue types` : ""}`);
    if (c.comparison.length) {
      L.push("", "| Competitor | Ease of use | Accessibility | Functionality | Clarity | Differentiation | Value |", "|---|---|---|---|---|---|---|");
      for (const x of c.comparison) L.push(`| ${x.competitor} | ${x.easeOfUse} | ${x.accessibility} | ${x.functionality} | ${x.clarity} | ${x.differentiation} | ${x.valueProposition} |`);
    }
    L.push("", `**Differentiation:** ${c.differentiation || "—"}`, `**Underserved audience:** ${c.underservedAudience ?? "none identified"}`, `**Reason to exist:** ${c.reasonToExist} — ${c.necessityVerdict}`, "");
    if (c.facts.length) L.push("**Verified facts:**", ...c.facts.map((x) => `- ${x}`), "");
    if (c.opinions.length) L.push("**Opinions / assumptions:**", ...c.opinions.map((x) => `- ${x}`), "");
  }
  L.push("## H. Abandonment report", "");
  for (const p of r.personas) {
    const j = r.journeys.find((x) => x.persona === p.persona);
    L.push(`### ${PERSONAS[p.persona].short}${j && j.outcome !== "not_run" ? ` — walkthrough outcome: ${j.outcome.replace(/_/g, " ")} after ${j.steps.length} steps` : ""}`);
    if (!p.abandonmentPoints.length) L.push("- No specific abandonment point identified.");
    for (const a of p.abandonmentPoints) L.push(`- **${a.where}** — ${a.why}${ev(a.evidence)}`);
    L.push("");
  }
  L.push("## I. Recommended improvements", "");
  for (const k of ["critical", "high", "medium", "low"] as const) {
    L.push(`### ${k[0].toUpperCase() + k.slice(1)}`, ...(r.recommendations[k].length ? r.recommendations[k].map((x) => `- **${x.title}** — ${x.solution} _Benefit:_ ${x.benefit}`) : ["- None."]), "");
  }
  const prompts = buildFixPrompts(r, evidence, auditId);
  L.push("## Fix prompt for Claude Code", "", `Paste this into Claude Code in your website's repository. One prompt per problem is available from the dashboard or \`/api/audits/${auditId}/prompts.md\`.`, "", "````text", prompts.combined.prompt, "````", "");
  if (r.progress) {
    const p = r.progress;
    L.push(`## Progress since ${new Date(p.previousDate).toUTCString()}`, "");
    L.push(...p.scoreDeltas.map((d) => `- ${d.persona}: ${d.previous} → ${d.current} (${d.delta >= 0 ? "+" : ""}${d.delta})`), "");
    L.push(`**Easier to use?** ${p.narrative.easierToUse}`, "", "**Improved:**", ...(p.narrative.improved.length ? p.narrative.improved.map((x) => `- ${x}`) : ["- nothing"]), "", "**Worse:**", ...(p.narrative.worse.length ? p.narrative.worse.map((x) => `- ${x}`) : ["- nothing"]), "", "**Still problematic:**", ...(p.narrative.remaining.length ? p.narrative.remaining.map((x) => `- ${x}`) : ["- nothing"]), "", "**Next:**", ...p.narrative.nextSteps.map((x) => `- ${x}`), "");
    L.push("| Previous problem | Was | Status | How we know |", "|---|---|---|---|", ...p.previousFindings.map((x) => `| ${x.title} | ${x.previousSeverity} | ${x.status} | ${x.how} |`), "");
  }
  if (r.safetyStops.length) L.push("## Safety stops", "", ...r.safetyStops.map((s) => `- ${s}`), "");
  if (r.limitations.length) L.push("## Limitations of this audit", "", ...r.limitations.map((s) => `- ${s}`), "");
  return L.join("\n");
}
