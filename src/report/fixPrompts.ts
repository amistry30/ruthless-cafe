import { PERSONAS } from "../personas.js";
import { SEVERITY_RANK, type AuditReport, type CheckResult, type Evidence, type Finding, type Recommendation } from "../types.js";

/**
 * Turns audit findings into copy-paste prompts for Claude Code running in the website's repo.
 * Built deterministically from the stored report (no extra AI calls), so every past audit has them.
 */

export interface FixPrompt {
  key: string;
  title: string;
  severity: Finding["severity"];
  prompt: string;
}

export interface FixPromptSet {
  auditId: string;
  site: string;
  generatedFrom: string;
  combined: { title: string; keys: string[]; prompt: string };
  perFinding: FixPrompt[];
}

/** What "fixed" means for each automated check, in terms Claude Code can verify locally. */
const ACCEPTANCE: Record<string, string> = {
  "home.loads": "The homepage returns HTTP 200 and renders its content.",
  "home.load-time": "The homepage finishes loading in under 4 seconds on a normal connection; large images are compressed/lazy-loaded and unused scripts removed.",
  "home.h1": "The homepage has exactly one <h1> that states, in plain words, what the site offers and for whom.",
  "home.title": "The <title> is at least 10 characters and describes the site (e.g. \"Brand — what you do for whom\"), not \"Home\".",
  "home.meta-description": "There is a <meta name=\"description\"> of 120–160 characters describing the offer.",
  "home.purpose-above-fold": "Without scrolling, the first screen shows a headline plus at least one plain sentence explaining what this is, who it's for, and the main action.",
  "home.primary-action": "The first screen has one visually dominant, clearly worded call-to-action button or link.",
  "home.primary-action-works": "Clicking the main call to action visibly does something (navigates or opens the next step).",
  "home.no-blocking-popup": "Nothing covers more than ~35% of the screen when the page first loads.",
  "home.popup-dismissable": "Any pop-up has a real <button> labelled \"Close\", closes on Escape and on clicking outside, and returns focus to the page.",
  "home.fits-width": "At 1366px wide the page has no horizontal scrollbar, and everything that was off to the right can still be reached.",
  "text.readable-size": "Body text is at least 16px; nothing people need to read is below 12px; fewer than 25% of characters are under 14px.",
  "text.jargon": "The homepage copy uses no more than 3 buzzwords; each claim says concretely what the visitor gets.",
  "icons.labeled": "Every icon-only control in the first screen has a visible text label or, at minimum, an aria-label plus tooltip.",
  "trust.contact": "A \"Contact\" link is visible in the header or footer of every page, leading to a real email/phone/form.",
  "trust.about": "An \"About\" page exists, is linked from the header or footer, and says who runs the site.",
  "trust.privacy": "A \"Privacy\" link in the footer leads to a plain-language privacy policy.",
  "trust.https": "The site is served over HTTPS and HTTP redirects to HTTPS.",
  "trust.freshness": "Visible dates (e.g. the footer copyright year) are current.",
  "nav.no-broken-pages": "Every link in the main menu loads a page with HTTP 200.",
  "nav.pages-have-headings": "Every menu page has an <h1> matching its menu label.",
  "nav.exists": "The header contains a visible menu with the 4–6 most important pages.",
  "mobile.fits-screen": "At 390px wide, document.documentElement.scrollWidth is not larger than the viewport (no sideways scrolling).",
  "mobile.viewport-meta": "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"> is present on every page.",
  "mobile.tap-targets": "At 390px wide, no more than 2 tappable elements in the first screen are smaller than 24×24px (aim for 44×44px).",
  "mobile.menu-works": "On a 390px-wide screen, tapping the menu button reveals the navigation links.",
  "mobile.menu-labeled": "The phone menu button shows the word \"Menu\" and has aria-label and aria-expanded attributes.",
  "keyboard.focus-visible": "Every focusable element shows a clearly visible focus indicator (e.g. a 3px contrasting :focus-visible outline) — no outline:none without replacement.",
  "keyboard.skip-link": "The first Tab press focuses a visible \"Skip to main content\" link that jumps to <main>.",
  "keyboard.primary-reachable": "The main call to action is reachable within 15 Tab presses and is a real <a> or <button>.",
  "forms.labels": "Every form field has a permanent, visible <label> connected with for/id (placeholders are not labels).",
  "forms.required-marked": "Every required field's label says \"(required)\" (or optional fields are marked instead).",
  "forms.helpful-errors": "Submitting an incomplete form shows a plain-language message next to each problem field, linked with aria-describedby, and announced via role=\"alert\" or aria-live.",
  "forms.length": "Forms ask for 7 fields or fewer; anything non-essential is removed or deferred.",
  "app.pages-load": "Every link in the logged-in app's navigation loads a working page.",
  "app.pages-have-headings": "Every app screen has an <h1> matching its menu label.",
  "tech.no-js-errors": "Loading the homepage produces no errors in the browser console.",
};

function acceptanceFor(checkId: string, check?: CheckResult): string {
  if (ACCEPTANCE[checkId]) return ACCEPTANCE[checkId];
  if (checkId.startsWith("app.")) {
    const inner = checkId.startsWith("app.a11y.") ? acceptanceFor(checkId.slice(4), check) : ACCEPTANCE[checkId] ?? "The problem described above no longer occurs.";
    return `Inside the logged-in app (sign in with a test account to verify): ${inner}`;
  }
  if (checkId.startsWith("a11y.")) return `The axe-core accessibility rule \`${checkId.slice(5)}\` reports no violations on the page${check?.label ? ` (${check.label.replace(/^Accessibility: /, "")})` : ""}.`;
  return `The problem described above no longer occurs.`;
}

function evidenceLines(f: Finding, evidence: Evidence[]): string[] {
  return f.evidence
    .map((id) => evidence.find((e) => e.id === id))
    .filter((e): e is Evidence => !!e)
    .slice(0, 4)
    .map((e) => `- ${e.title} (${e.url})${e.element ? ` — element: "${e.element}"` : ""}: ${e.detail.slice(0, 280)}`);
}

/** Concrete things to search for in the codebase: selectors, button text, field names, etc. */
function searchHints(f: Finding, checks: CheckResult[], evidence: Evidence[]): string[] {
  const hints = new Set<string>();
  for (const id of f.relatedChecks) {
    const c = checks.find((x) => x.id === id);
    const v = c?.value as Record<string, unknown> | unknown[] | string | undefined;
    if (!v) continue;
    if (Array.isArray(v)) v.slice(0, 6).forEach((x) => typeof x === "string" && hints.add(x));
    else if (typeof v === "object") {
      const ex = (v as { examples?: unknown[] }).examples;
      if (Array.isArray(ex)) ex.slice(0, 4).forEach((x) => typeof x === "string" && x && hints.add(`CSS selector ${x}`));
    }
  }
  for (const id of f.evidence) {
    const e = evidence.find((x) => x.id === id);
    if (e?.element) hints.add(`text "${e.element}"`);
  }
  return [...hints].slice(0, 8);
}

const RULES = `Rules:
- First locate where this is implemented (templates/components/styles). If you can't find it, say so and stop rather than guessing.
- Make the smallest change that fixes the problem. Keep the existing visual style and don't change unrelated behaviour.
- NEVER invent facts about my business (names, addresses, prices, policies, testimonials, numbers). If a fix needs content only I can provide, add clearly marked TODO placeholders and list exactly what information you need from me.
- Don't add new dependencies unless there's no reasonable alternative; if you do, explain why.
- When done, tell me what you changed (files + one line each), how you verified it, and anything left for me to do.`;

function findingSection(f: Finding, report: AuditReport, evidence: Evidence[], n?: number): string {
  const personas = f.personas.map((p) => PERSONAS[p]?.short.toLowerCase()).filter(Boolean).join(", ") || "all";
  const ev = evidenceLines(f, evidence);
  const hints = searchHints(f, report.checks, evidence);
  const accept = f.relatedChecks.length
    ? f.relatedChecks.map((id) => `- ${acceptanceFor(id, report.checks.find((c) => c.id === id))} (Ruthless check \`${id}\`)`)
    : [`- A first-time visitor would no longer experience: "${f.whatHappened.slice(0, 200)}"`];
  const lines = [
    `${n ? `### ${n}. ` : "## Problem: "}${f.title}`,
    `Severity: ${f.severity} · affects ${personas} visitors · type: ${f.problemType} · certainty: ${f.certainty}${f.url ? ` · page: ${f.url}` : ""}`,
    "",
    `What a visitor experiences: ${f.whatHappened}${f.whyConfusing && f.whyConfusing !== f.whatHappened ? ` ${f.whyConfusing}` : ""}`,
  ];
  if (f.visitorThought) lines.push(`What they think: "${f.visitorThought}"`);
  if (f.certainty === "unverified") lines.push("", "⚠ This was NOT directly observed. Before changing anything, check whether the problem actually exists in the code; if it doesn't, tell me and skip it.");
  if (ev.length) lines.push("", "Evidence from the audit:", ...ev);
  if (hints.length) lines.push("", `Where to look (search the codebase for): ${hints.join("; ")}`);
  lines.push("", `Suggested fix: ${f.fix}${f.fixBenefit ? ` Why it matters: ${f.fixBenefit}` : ""}`, "", "Done when:", ...accept);
  return lines.join("\n");
}

export function buildFixPrompts(report: AuditReport, evidence: Evidence[], auditId: string): FixPromptSet {
  const site = report.finalUrl;
  const intro = `You're working in the codebase for my website ${site}. An automated usability audit (Ruthless, ${new Date(report.generatedAt).toISOString().slice(0, 10)}) tested it in a real browser as three kinds of visitors — inexperienced, impatient and skeptical — and found the problem(s) below.`;
  const verifyNote = `After fixing, run the site locally and check the "Done when" criteria yourself (e.g. with the browser dev tools at 390px width, keyboard-only, or axe DevTools). I'll then re-run the Ruthless audit to verify.`;

  const perFinding: FixPrompt[] = report.findings.map((f) => ({
    key: f.key,
    title: f.title,
    severity: f.severity,
    prompt: [intro, "", findingSection(f, report, evidence), "", RULES, "", verifyNote].join("\n"),
  }));

  // Combined: the ranked biggest problems that are critical/high (topped up with medium), max 8.
  const ranked = report.biggestProblems.map((k) => report.findings.find((f) => f.key === k)).filter((f): f is Finding => !!f);
  const rest = report.findings.filter((f) => !ranked.includes(f));
  const ordered = [...ranked, ...rest];
  let picked = ordered.filter((f) => SEVERITY_RANK[f.severity] >= 3);
  if (picked.length < 3) picked = [...picked, ...ordered.filter((f) => f.severity === "medium" && !picked.includes(f))].slice(0, 3);
  picked = picked.slice(0, 8);
  const recLines = (["critical", "high"] as const).flatMap((k) => report.recommendations[k].map((r: Recommendation) => `- [${k}] ${r.title}: ${r.solution}`)).slice(0, 8);

  const combinedPrompt = [
    intro,
    "",
    `Fix these ${picked.length} problems in order (most damaging first). After each one, verify it against its "Done when" criteria before moving on. If two fixes conflict, or a fix needs a product decision, stop and ask me.`,
    "",
    ...picked.map((f, i) => findingSection(f, report, evidence, i + 1) + "\n"),
    ...(recLines.length ? ["Overall recommendations from the audit (for context):", ...recLines, ""] : []),
    RULES,
    "",
    verifyNote,
  ].join("\n");

  return {
    auditId,
    site,
    generatedFrom: `Ruthless audit ${auditId} (${report.mode} mode)`,
    combined: { title: `Fix the ${picked.length} most damaging problems`, keys: picked.map((f) => f.key), prompt: combinedPrompt },
    perFinding,
  };
}

export function fixPromptsMarkdown(set: FixPromptSet): string {
  const fence = (s: string) => {
    const ticks = s.includes("```") ? "````" : "```";
    return `${ticks}text\n${s}\n${ticks}`;
  };
  return [
    `# Fix prompts for ${set.site}`,
    "",
    `Generated from ${set.generatedFrom}. Paste a prompt into **Claude Code** running in your website's repository. Re-run the audit afterwards to verify the fixes.`,
    "",
    `## ${set.combined.title}`,
    "",
    fence(set.combined.prompt),
    "",
    "## One prompt per problem",
    "",
    ...set.perFinding.flatMap((p) => [`### [${p.severity}] ${p.title}`, "", fence(p.prompt), ""]),
  ].join("\n");
}
