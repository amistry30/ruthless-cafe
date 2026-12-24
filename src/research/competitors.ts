import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Browser } from "playwright";
import { config } from "../config.js";
import { gotoSafe, newGuardedContext, type NetworkLog } from "../engine/browser.js";
import { EvidenceLog, runAxe, snapshot } from "../engine/collect.js";
import type { ScriptedResults } from "../engine/journeys.js";
import { imagePart } from "../critic/evidencePack.js";
import { CRITIC_PERSONALITY } from "../personas.js";
import type { LLMProvider, Part } from "../providers/types.js";
import { assertPublicUrl } from "../security/urlGuard.js";
import type { Competitor, CompetitorReport, Evidence } from "../types.js";

/**
 * Competitor & originality engine.
 *
 * Discovery, in order of preference:
 *   1. owner-supplied competitor URLs
 *   2. live web search (providers with research(), i.e. Anthropic) — kept only if the URL appeared in real results
 *   3. AI suggestions (any provider) — kept only if the site actually loads in our browser AND the
 *      comparison step confirms, from what was observed on the page, that it is a genuine alternative
 * Every kept competitor is visited in a real browser. The comparison step then produces an
 * evidence-based originality score (0–15) that anchors every persona's originality category.
 */

const Discovery = z.object({
  problem_solved: z.string(),
  competitors: z.array(z.object({ name: z.string(), url: z.string(), what_it_offers: z.string(), source: z.string().describe("URL of the search result that verifies this") })),
});
const Suggestions = z.object({
  problem_solved: z.string(),
  candidates: z.array(z.object({ name: z.string(), url: z.string().describe("homepage URL"), what_it_offers: z.string() })),
});
export const Analysis = z.object({
  relevance: z.array(z.object({ competitor: z.string(), is_genuine_alternative: z.boolean(), reason: z.string() })).describe("for EVERY competitor listed: judged only from what was observed on its page"),
  comparison: z.array(z.object({ competitor: z.string(), ease_of_use: z.string(), accessibility: z.string(), functionality: z.string(), clarity: z.string(), differentiation: z.string(), value_proposition: z.string() })),
  differentiation: z.string(),
  underserved_audience: z.string().nullable(),
  necessity_verdict: z.string().describe("Blunt answer: does this site have a convincing reason to exist? Uncomfortable conclusions are allowed when evidence supports them."),
  reason_to_exist: z.enum(["convincing", "weak", "none-found", "unknown"]),
  originality_points: z.number().int().describe("0-15. 0-4: does nothing the alternatives don't already do better. 5-8: mostly duplicates alternatives, with a small or unproven edge. 9-12: a real, visible difference or underserved audience. 13-15: clearly better or unique, and the site proves it."),
  originality_rationale: z.string().describe("2-4 sentences naming the specific alternatives and the specific difference (or lack of one)."),
  facts: z.array(z.string()).describe("verified facts only, each referencing where it was observed"),
  opinions: z.array(z.string()).describe("your judgements and assumptions, clearly labelled as opinion"),
});

const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

export function siteSummary(r: ScriptedResults): string {
  const h = r.home.snap;
  if (!h) return `URL ${r.finalUrl}`;
  return `URL ${r.finalUrl}\nTitle: ${h.title}\nHeading: ${h.h1s[0] ?? "none"}\nDescription: ${h.metaDescription}\nFirst screen: ${h.aboveFoldText.slice(0, 500)}\nOther headings: ${h.headings.filter((x) => x.level > 1).slice(0, 10).map((x) => x.text).join(" | ")}\nMenu: ${h.interactive.filter((e) => e.inHeader && e.tag === "a").map((e) => e.name).slice(0, 12).join(", ")}`;
}

const ALTERNATIVES_BRIEF = (limit: number) =>
  `up to ${limit} real, currently operating alternatives that solve the same problem for a similar audience. Include direct competitors AND other ways people already solve it today (e.g. an institution's own official tool, a widely used general-purpose service, a popular app). Prefer the alternatives a typical visitor would actually compare against.`;

export type CompetitorAnalysis = z.infer<typeof Analysis>;

/**
 * Loads a candidate in the guarded browser (desktop + phone) and records what was observed.
 * Used by the web-app research engine and by the competitor-researcher subagent (via MCP).
 */
export async function visitCompetitor(browser: Browser, net: NetworkLog, ev: EvidenceLog, c: Competitor): Promise<Competitor> {
  try {
    await assertPublicUrl(c.url);
  } catch (e) {
    c.observed = { reachable: false, error: (e as Error).message.slice(0, 120) };
    return c;
  }
  const ctx = await newGuardedContext(browser, net, "desktop");
  const page = await ctx.newPage();
  try {
    const load = await gotoSafe(page, c.url);
    if (!load.ok) throw new Error(load.error ?? `HTTP ${load.status}`);
    const s = await snapshot(page);
    const axe = await runAxe(page);
    const file = await ev.shot(page, `competitor-${host(c.url)}`);
    const id = ev.add({ journeyId: "competitor", kind: "screenshot", url: page.url(), title: `Similar site: ${c.name}`, detail: `Title "${s.title}", heading "${s.h1s[0] ?? "none"}". First screen: "${s.aboveFoldText.slice(0, 300)}". Loaded in ${(load.loadMs / 1000).toFixed(1)}s; ${axe.violations.length} automated accessibility issue types.`, screenshot: file, viewport: "desktop" }).id;
    if (c.origin === "user-supplied") c.name = s.title.split(/[|–—-]/)[0].trim() || c.name;
    if (c.origin === "ai-suggested") c.source = `AI suggestion — verified by loading ${page.url()} (evidence ${id})`;
    c.observed = { reachable: true, title: s.title, loadMs: load.loadMs, a11yViolations: axe.violations.length, screenshot: file, evidence: id };
    const m = await newGuardedContext(browser, net, "mobile");
    const mp = await m.newPage();
    if ((await gotoSafe(mp, c.url)).ok) c.observed.mobileOverflow = (await snapshot(mp)).horizontalOverflow;
    await m.close();
  } catch (e) {
    c.observed = { reachable: false, error: (e as Error).message.slice(0, 160) };
  } finally {
    await ctx.close();
  }
  return c;
}

/**
 * Applies a comparison (from the AI critic or the competitor-researcher subagent): drops sites
 * judged not to be genuine alternatives, and sets the originality anchor only if at least one
 * genuine, reachable alternative remains. Returns the competitors that are kept.
 */
export function applyCompetitorAnalysis(report: CompetitorReport, candidates: Competitor[], a: CompetitorAnalysis): Competitor[] {
  for (const rel of a.relevance) {
    const c = candidates.find((x) => x.name.toLowerCase() === rel.competitor.toLowerCase() || host(x.url) === host(rel.competitor) || rel.competitor.toLowerCase().includes(x.name.toLowerCase()));
    if (!c) continue;
    c.relevant = rel.is_genuine_alternative;
    if (!rel.is_genuine_alternative) report.opinions.push(`Excluded "${c.name}" from the comparison: ${rel.reason}`);
  }
  const kept = candidates.filter((c) => c.relevant !== false || c.origin === "user-supplied");
  report.comparison = a.comparison
    .filter((x) => kept.some((c) => c.name.toLowerCase() === x.competitor.toLowerCase() || x.competitor.toLowerCase().includes(c.name.toLowerCase())) || kept.length === 0)
    .map((x) => ({ competitor: x.competitor, easeOfUse: x.ease_of_use, accessibility: x.accessibility, functionality: x.functionality, clarity: x.clarity, differentiation: x.differentiation, valueProposition: x.value_proposition }));
  report.differentiation = a.differentiation;
  report.underservedAudience = a.underserved_audience;
  report.necessityVerdict = a.necessity_verdict;
  report.reasonToExist = a.reason_to_exist;
  report.facts.push(...a.facts);
  report.opinions.push(...a.opinions.map((o) => (o.toLowerCase().startsWith("opinion") ? o : `Opinion: ${o}`)));
  if (kept.some((c) => c.relevant !== false && c.observed?.reachable)) {
    report.originality = { points: Math.max(0, Math.min(15, Math.round(a.originality_points))), rationale: a.originality_rationale };
  } else {
    report.limitation = "None of the sites found turned out to be genuine alternatives, so originality could not be scored against real competitors.";
  }
  return kept;
}

/** Final bookkeeping shared by both paths: keep list, performed flag, observed facts. */
export function finalizeCompetitorReport(report: CompetitorReport, kept: Competitor[]): CompetitorReport {
  report.competitors = kept;
  report.performed = kept.length > 0;
  for (const c of kept) {
    if (c.observed?.reachable) report.facts.unshift(`${c.name}: homepage loaded in ${((c.observed.loadMs ?? 0) / 1000).toFixed(1)}s with ${c.observed.a11yViolations} automated accessibility issue types (evidence ${c.observed.evidence}).`);
  }
  return report;
}

export function emptyCompetitorReport(): CompetitorReport {
  return { performed: false, method: "", problemSolved: "", competitors: [], comparison: [], differentiation: "", underservedAudience: null, necessityVerdict: "", reasonToExist: "unknown", facts: [], opinions: [] };
}

export async function researchCompetitors(args: {
  provider: LLMProvider | null;
  browser: Browser;
  r: ScriptedResults;
  userUrls: string[];
  ev: EvidenceLog;
  net: NetworkLog;
  log: (m: string) => void;
}): Promise<CompetitorReport> {
  const { provider, browser, r, ev, net, log } = args;
  const limit = config.audit.competitorLimit;
  const siteHost = host(r.finalUrl);
  const summary = siteSummary(r);
  const report: CompetitorReport = {
    performed: false,
    method: "",
    problemSolved: "",
    competitors: [],
    comparison: [],
    differentiation: "",
    underservedAudience: null,
    necessityVerdict: "",
    reasonToExist: "unknown",
    facts: [],
    opinions: [],
  };
  const methods: string[] = [];
  const candidates: Competitor[] = [];
  const addCandidate = (c: Competitor) => {
    const h = host(c.url);
    if (!h || h === siteHost || candidates.some((x) => host(x.url) === h)) return false;
    candidates.push(c);
    return true;
  };

  // 1. owner-supplied
  for (const u of args.userUrls.slice(0, limit)) addCandidate({ name: host(u), url: u, whatItOffers: "Supplied by the site owner", source: "user-supplied", origin: "user-supplied" });
  if (candidates.length) methods.push("owner-supplied competitor URLs");

  if (!provider) {
    if (!candidates.length) {
      report.limitation = "No AI provider configured and no competitor URLs supplied, so competitor research was not performed. Originality and reason-to-exist are not scored.";
      return report;
    }
    report.limitation = "Heuristic mode: competitors were visited, but whether this site offers something better can't be judged without an AI provider.";
  }

  // 2. live web search
  if (provider?.research && candidates.length < limit) {
    try {
      log("Searching the web for competitors and similar sites");
      const research = await provider.research({
        system: "You are a careful market researcher. Only report companies and websites you actually found in search results. Never invent names, URLs or features.",
        prompt: `Here is a website:\n${summary}\n\nUse web search to identify ${ALTERNATIVES_BRIEF(limit - candidates.length)} Exclude the site itself${candidates.length ? ` and ${candidates.map((c) => c.url).join(", ")}` : ""}. For each: name, homepage URL, what it offers, and the URL of the search result where you confirmed it. Also state, in one sentence, what problem the website solves. If the site is so niche that there are no real alternatives, say so.`,
        maxSearches: 6,
      });
      const known = new Set(research.sources.map((s) => host(s.url)));
      const parsed = await provider.json({
        system: "Extract structured data from research notes. Only include competitors explicitly present in the notes. Never add anything that is not in the notes.",
        parts: [{ type: "text", text: `Research notes:\n${research.text}\n\nSources found:\n${research.sources.map((s) => `${s.title} — ${s.url}`).join("\n")}` }],
        schema: Discovery,
        schemaName: "competitor_discovery",
        effort: "low",
      });
      report.problemSolved = parsed.problem_solved;
      let added = 0;
      for (const c of parsed.competitors) {
        const ch = host(c.url);
        if (!(ch && (known.has(ch) || known.has(host(c.source))))) {
          report.opinions.push(`Discarded competitor suggestion "${c.name}" — not found in the search results.`);
          continue;
        }
        if (candidates.length >= limit) break;
        if (addCandidate({ name: c.name, url: c.url, whatItOffers: c.what_it_offers, source: c.source, origin: "web-search" })) added++;
      }
      methods.push(`live web search via ${provider.id} (${research.sources.length} sources)`);
      if (!added) log("Web search found no verifiable competitors");
    } catch (e) {
      log(`Web search failed: ${(e as Error).message.slice(0, 120)}`);
      report.opinions.push(`Web search failed (${(e as Error).message.slice(0, 120)}); fell back to AI suggestions verified by visiting each site.`);
    }
  }

  // 3. AI suggestions — any provider. Nothing is trusted until it loads in our browser and the
  //    comparison step confirms from the observed page that it really is an alternative.
  const needSuggestions = provider && candidates.filter((c) => c.origin !== "user-supplied").length === 0 && candidates.length < limit;
  if (needSuggestions && provider) {
    try {
      log("Asking the AI for similar sites (each one will be checked in the browser)");
      const s = await provider.json({
        system: "You suggest real, well-known websites. Only suggest sites you are confident exist and are currently operating, with their real homepage URL. If you are not sure a site exists, leave it out. Every suggestion will be checked by loading it.",
        parts: [{ type: "text", text: `Here is a website:\n${summary}\n\nList ${ALTERNATIVES_BRIEF(limit - candidates.length + 2)} Exclude ${r.finalUrl}${candidates.length ? ` and ${candidates.map((c) => c.url).join(", ")}` : ""}. Also state in one sentence what problem the website solves.` }],
        schema: Suggestions,
        schemaName: "competitor_suggestions",
        effort: "low",
      });
      if (!report.problemSolved) report.problemSolved = s.problem_solved;
      for (const c of s.candidates.slice(0, limit + 2)) {
        if (candidates.length >= limit + 2) break; // a couple extra: some will fail verification
        addCandidate({ name: c.name, url: c.url, whatItOffers: c.what_it_offers, source: "AI suggestion — verified by loading the site", origin: "ai-suggested" });
      }
      methods.push("AI suggestions, each verified by loading the site in a real browser");
    } catch (e) {
      report.opinions.push(`AI competitor suggestions failed: ${(e as Error).message.slice(0, 120)}`);
    }
  }

  if (!candidates.length) {
    report.limitation = report.limitation ?? "No competitors could be identified or verified. Add competitor URLs to the audit to enable comparison.";
    report.method = methods.join(" + ");
    return report;
  }

  // 4. Visit every candidate in a real, guarded browser
  for (const c of candidates) {
    log(`Visiting ${c.url}`);
    await visitCompetitor(browser, net, ev, c);
  }

  // AI suggestions that don't load are dropped entirely — we never report an unverified competitor.
  for (const c of candidates.filter((x) => x.origin === "ai-suggested" && !x.observed?.reachable)) {
    report.opinions.push(`Dropped AI-suggested "${c.name}" (${c.url}) — could not be loaded, so it was not verified.`);
  }
  let kept = candidates.filter((c) => c.origin !== "ai-suggested" || c.observed?.reachable);
  report.method = methods.join(" + ");
  report.performed = kept.length > 0;

  // 5. Comparative judgement + originality score (AI only)
  const reachable = kept.filter((c) => c.observed?.reachable);
  if (provider && reachable.length) {
    try {
      log("Comparing the site with similar sites and scoring originality");
      const parts: Part[] = [
        {
          type: "text",
          text: `Target website:\n${summary}\nLoad ${(r.home.loadMs / 1000).toFixed(1)}s, ${r.home.axe?.violations.length ?? "?"} automated accessibility issue types, phone overflow=${r.mobile.snap?.horizontalOverflow}

Similar sites (each observed in a real browser):
${kept
  .map((c) => `- ${c.name} (${c.url}) [found via ${c.origin}]: ${c.whatItOffers}. ${c.observed?.reachable ? `OBSERVED: title "${c.observed.title}"; ${ev.items.find((e) => e.id === c.observed!.evidence)?.detail ?? ""} Phone overflow=${c.observed.mobileOverflow}` : `Not reachable: ${c.observed?.error}`}`)
  .join("\n")}

Problem it solves (from research): ${report.problemSolved || "unknown"}

1. relevance: for EVERY site above, decide from what was OBSERVED on its page whether it is a genuine alternative to the target (same problem, overlapping audience). An unrelated or dead/parked page is not.
2. Compare the genuine alternatives on ease of use, accessibility, functionality, clarity, differentiation and value proposition, ONLY from what is observable here.
3. What does the target do that the alternatives don't? Is there an underserved audience? Does it have a convincing reason to exist? Similarity alone does not make a site unnecessary — recognise genuine niches and better experiences. But a claimed advantage the target doesn't visibly demonstrate is weak evidence.
4. originality_points (0-15) with rationale naming the specific alternatives.
5. Separate verified facts from opinions.`,
        },
      ];
      const home = ev.items.find((e) => e.id === r.home.evidence.desktop);
      const hp = imagePart(ev.dir, home);
      if (hp) parts.push({ type: "text", text: "Target homepage:" }, hp);
      for (const c of reachable.slice(0, 4)) {
        const img = imagePart(ev.dir, ev.items.find((e) => e.id === c.observed!.evidence));
        if (img) parts.push({ type: "text", text: `Similar site ${c.name}:` }, img);
      }
      const a = await provider.json({ system: CRITIC_PERSONALITY, parts, schema: Analysis, schemaName: "competitor_analysis" });
      kept = applyCompetitorAnalysis(report, kept, a);
    } catch (e) {
      report.limitation = `Competitor comparison failed: ${(e as Error).message.slice(0, 200)}`;
    }
  } else if (!provider) {
    report.necessityVerdict = "Not judged — heuristic mode can only report observed facts about competitors, not whether this site offers something better.";
  }

  return finalizeCompetitorReport(report, kept);
}

export const RESEARCH_GOOD_FOR_DAYS = 14;
/** How a site describes itself. If this changes, how original it is has to be judged again. */
export const pitchOf = (r: ScriptedResults): string => [r.home.snap?.title, r.home.snap?.h1s[0], r.home.snap?.metaDescription].map((x) => (x ?? "").replace(/\s+/g, " ").trim().toLowerCase()).join(" | ");

/**
 * The previous audit's competitor research, if it still applies: finished properly, at most two weeks
 * old (counted from when the sites were really visited), same pitch, and covering every competitor
 * the owner asked for. Its evidence is copied into this audit, so every reference still leads somewhere.
 */
export function reuseResearch(previous: { report: { competitors: CompetitorReport }; evidence: Evidence[] }, previousDir: string, r: ScriptedResults, ownerUrls: string[], ev: EvidenceLog): CompetitorReport | null {
  const c = previous.report.competitors;
  const age = Date.now() - Date.parse(c.checkedAt ?? "");
  if (!c.performed || !c.originality || c.limitation || !(age >= 0 && age <= RESEARCH_GOOD_FOR_DAYS * 86_400_000) || c.pitch !== pitchOf(r)) return null;
  if (!ownerUrls.every((u) => c.competitors.some((x) => host(x.url) === host(u)))) return null;
  const ids = new Map<string, string>(), shots = new Map<string, string>();
  const json = JSON.stringify(c);
  for (const id of new Set(json.match(/\bE\d+\b/g) ?? [])) {
    const old = previous.evidence.find((e) => e.id === id);
    if (!old) continue;
    let screenshot: string | undefined;
    if (old.screenshot && fs.existsSync(path.join(previousDir, old.screenshot))) {
      screenshot = `earlier-${old.screenshot.replace(/^(earlier-)+/, "")}`;
      fs.copyFileSync(path.join(previousDir, old.screenshot), path.join(ev.dir, screenshot));
      shots.set(old.screenshot, screenshot);
    }
    const seen = ` (seen ${c.checkedAt!.slice(0, 10)})`;
    ids.set(id, ev.add({ ...old, screenshot, title: old.title.endsWith(seen) ? old.title : old.title + seen }).id);
  }
  const copy = JSON.parse(json.replace(/\bE\d+\b/g, (id) => ids.get(id) ?? id)) as CompetitorReport;
  for (const x of copy.competitors) if (x.observed?.screenshot) x.observed.screenshot = shots.get(x.observed.screenshot);
  return copy;
}
