import fs from "node:fs";
import path from "node:path";
import type { ScriptedResults } from "../engine/journeys.js";
import type { NetworkLog } from "../engine/browser.js";
import { readingEase } from "../engine/checks.js";
import type { Part } from "../providers/types.js";
import type { CheckResult, CompetitorReport, Evidence, PersonaId, PersonaJourney } from "../types.js";

export function evidenceList(items: Evidence[], filter?: (e: Evidence) => boolean): string {
  return items
    .filter(filter ?? (() => true))
    .map((e) => `${e.id} [${e.journeyId}${e.viewport ? `, ${e.viewport}` : ""}] ${e.url}\n   ${e.title}: ${e.detail}`)
    .join("\n");
}

export function siteFacts(r: ScriptedResults, net: NetworkLog): string {
  const h = r.home.snap;
  if (!h) return `The homepage failed to load: ${r.home.error ?? r.home.status}`;
  const ease = h.english === false ? null : readingEase(h.textSample);
  const navNames = h.interactive.filter((e) => e.tag === "a" && (e.inHeader || e.inMenu)).map((e) => e.name || "(unlabeled)").slice(0, 20);
  return [
    `URL: ${r.finalUrl} (requested ${r.startUrl})`,
    `Title: "${h.title}" | Meta description: "${h.metaDescription.slice(0, 200)}"`,
    `Main heading(s): ${h.h1s.map((x) => `"${x}"`).join(", ") || "NONE"}`,
    `Other headings: ${h.headings.filter((x) => x.level > 1).slice(0, 12).map((x) => `"${x.text}"`).join(", ")}`,
    `First-screen text (desktop): "${h.aboveFoldText}"`,
    `Length: ${h.wordCount} words, ${Math.round(h.scrollHeight / h.viewport.h)} screens tall${h.scrollsSideways ? `, and ${h.scrollWidth}px WIDE on a ${h.viewport.w}px screen: visitors must scroll sideways to see the rest` : ""}. Reading ease (Flesch, higher = easier, 60+ is plain English): ${ease ?? (h.english === false ? "not measured, the page isn't in English" : "not enough text")}`,
    `${h.looseMenu ? `Menu links (${h.looseMenu} in all; not marked up as a menu)` : "Header/menu links"}: ${navNames.join(" | ") || "none"}`,
    `Most prominent actions in first screen: ${r.primary.candidates.map((c) => `"${c.name}"`).join(", ") || "none"}`,
    `Jargon words found: ${h.jargon.join(", ") || "none"}`,
    `Trust signals: about=${!!r.keyInfo.about?.found} contact=${!!r.keyInfo.contact?.found} pricing=${!!r.keyInfo.pricing?.found} privacy=${!!r.keyInfo.privacy?.found} emails=${h.trust.emails.length} phones=${h.trust.phones.length} testimonials/reviews mentioned=${h.trust.testimonials} © year=${h.trust.copyrightYear ?? "none"} https=${h.trust.https}`,
    ...(h.english === false ? ["LANGUAGE: the page isn't in English. 'false' above only means that no English wording was found, so look for the site's own words before calling anything missing."] : []),
    `Load: ${(r.home.loadMs / 1000).toFixed(1)}s, ${h.timing.transferKB} KB. Script errors: ${net.consoleErrors.length}. Broken sub-requests: ${net.failed.length}.`,
    `Forms seen: ${r.forms.map((f) => `${f.form.isSearch ? "search" : "form"} (${f.form.fields.length} fields: ${f.form.fields.map((x) => x.label || x.placeholder || x.name).slice(0, 8).join(", ")})`).join("; ") || "none"}`,
    `Phone layout: ${r.mobile.snap ? `${r.mobile.snap.horizontalOverflow ? "OVERFLOWS sideways" : "fits width"}, menu button ${r.mobile.menu.found ? `"${r.mobile.menu.label}" ${r.mobile.menu.opened ? "opens" : "did NOT open"}` : "not found"}` : "not tested"}`,
    `Keyboard: ${r.keyboard.stops.length} stops, ${r.keyboard.noIndicator} without visible focus, main action reached after ${r.keyboard.tabsToPrimary ?? "N/A (not reached)"} tabs`,
  ].join("\n");
}

export function checksSummary(checks: CheckResult[]): string {
  const failed = checks.filter((c) => !c.passed && !c.skipped);
  const passed = checks.filter((c) => c.passed && !c.skipped);
  return [
    `FAILED automated checks (${failed.length}):`,
    ...failed.map((c) => `- [${c.id}] (${c.severity}) ${c.label}: ${c.plain} ${c.value !== undefined ? `Data: ${JSON.stringify(c.value).slice(0, 200)}` : ""} ${c.evidence.length ? `Evidence: ${c.evidence.join(",")}` : ""}`),
    `PASSED automated checks (${passed.length}): ${passed.map((c) => c.id).join(", ")}`,
  ].join("\n");
}

export function journeyTranscript(j: PersonaJourney): string {
  if (j.outcome === "not_run") return `${j.persona}: walkthrough not run (${j.note ?? "no AI provider"})`;
  return [
    `${j.persona} walkthrough — goal: "${j.goal}" — outcome: ${j.outcome}${j.note ? ` (${j.note})` : ""}`,
    ...j.steps.map((s) => `  ${s.evidence} step ${s.step} @ ${s.url}: saw "${s.observation}" thought "${s.thought}"${s.confusion ? ` CONFUSION: "${s.confusion}"` : ""} confidence ${s.confidence}/5 → ${s.action.type}${s.action.elementLabel ? ` "${s.action.elementLabel}"` : ""} → ${s.outcome}`),
  ].join("\n");
}

export function competitorSummary(c: CompetitorReport): string {
  if (!c.performed) return `Competitor research not performed: ${c.limitation ?? "unavailable"}`;
  return [
    `Method: ${c.method}${c.limitation ? ` (limitation: ${c.limitation})` : ""}`,
    `Problem solved: ${c.problemSolved}`,
    ...c.competitors.map((x) => `- ${x.name}${x.origin ? ` [${x.origin}]` : ""} (${x.url}) — ${x.whatItOffers} [verified via ${x.source}]${x.observed ? ` observed: ${x.observed.reachable ? `title "${x.observed.title}", load ${x.observed.loadMs}ms, ${x.observed.a11yViolations} automated a11y issue types, phone overflow=${x.observed.mobileOverflow}` : `unreachable (${x.observed.error})`}` : ""}`),
    `Differentiation: ${c.differentiation}`,
    `Reason to exist: ${c.reasonToExist} — ${c.necessityVerdict}`,
    c.originality ? `ORIGINALITY ANCHOR (from comparing against the sites above): ${c.originality.points}/15 — ${c.originality.rationale}` : "Originality anchor: not available.",
  ].join("\n");
}

export function imagePart(dir: string, e: Evidence | undefined): Part | null {
  if (!e?.screenshot) return null;
  const p = path.join(dir, e.screenshot);
  if (!fs.existsSync(p)) return null;
  return { type: "image", mediaType: "image/jpeg", base64: fs.readFileSync(p).toString("base64") };
}

export function pickPersonaImages(items: Evidence[], r: ScriptedResults, persona: PersonaId, dir: string): Part[] {
  const byId = (id?: string) => items.find((e) => e.id === id);
  const picks: (Evidence | undefined)[] = [byId(r.home.evidence.desktop), byId(r.mobile.evidence)];
  if (persona === "impatient") picks.push(byId(r.primary.evidence));
  if (persona === "inexperienced") picks.push(byId(r.mobile.menu.evidence));
  if (persona === "skeptical") picks.push(items.find((e) => e.journeyId === "navigation"));
  const steps = items.filter((e) => e.persona === persona);
  const confused = steps.filter((e) => /CONFUSED/.test(e.detail));
  picks.push(confused[0] ?? steps[1], steps.at(-1));
  const seen = new Set<string>();
  const out: Part[] = [];
  for (const e of picks) {
    if (!e || !e.screenshot || seen.has(e.screenshot)) continue;
    seen.add(e.screenshot);
    const part = imagePart(dir, e);
    if (part) {
      out.push({ type: "text", text: `Screenshot for ${e.id} (${e.title}):` });
      out.push(part);
    }
    if (out.length >= 12) break;
  }
  return out;
}
