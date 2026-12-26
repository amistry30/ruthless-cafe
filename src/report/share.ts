import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PERSONAS } from "../personas.js";
import { JOURNEYS } from "../engine/journeys.js";
import { CATEGORIES, SEVERITY_RANK, type AuditReport, type Evidence, type Finding } from "../types.js";

/**
 * The report as one file for someone who has never heard of Ruthless: plain words, pictures inside,
 * no scripts and nothing loaded from the internet. It may be sent to strangers, so what only concerns
 * the person who ran the audit stays out: the test account and everything seen while signed in, their
 * own tasks, and anything after the "?" in an address.
 */
export const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** Prose without "(E2, E9)": the numbers mean nothing without the evidence list. */
const prose = (s: string) => esc(s.replace(/\s*[([]E\d+(?:\s*(?:,|and|-|–|to)\s*E\d+)*[)\]]/g, "").trim());
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return "website"; } };
const address = (u: string) => { try { const x = new URL(u); return `${host(u)}${x.pathname === "/" ? "" : x.pathname}`; } catch { return ""; } };
export const link = (u: string, label: string) => (/^https?:\/\//i.test(u) ? `<a href="${esc(u.split(/[?#]/)[0])}" rel="noopener noreferrer">${esc(label)}</a>` : esc(label));
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

export const shareName = (r: AuditReport) => `ruthless-${host(r.finalUrl).replace(/[^a-z0-9.-]/gi, "")}-${r.generatedAt.slice(0, 10)}.html`;

/** Evidence from inside an account: the signed-in journey, and each visitor's steps from the sign-in on. */
export function signedInEvidence(r: AuditReport, evidence: Evidence[]): Set<string> {
  const ids = new Set(evidence.filter((e) => e.journeyId === JOURNEYS.loggedIn.id).map((e) => e.id));
  for (const j of r.journeys) {
    const from = j.steps.findIndex((s) => s.action.type === "log_in");
    if (from >= 0) for (const s of j.steps.slice(from)) ids.add(s.evidence);
  }
  return ids;
}

const asset = (f: string) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../public", f)).toString("base64");
const font = (family: string, file: string, more = "") => `@font-face{font-family:${family};src:url(data:font/woff2;base64,${asset(`fonts/${file}.woff2`)}) format("woff2")${more}}`;
const CSS = `${font("Shrikhand", "shrikhand-latin-400-normal")}${font("Alegreya", "alegreya-sans-latin-400-normal")}${font("Alegreya", "alegreya-sans-latin-700-normal", ";font-weight:700")}${font("Alegreya", "alegreya-sans-latin-800-normal", ";font-weight:800")}${font("Pen", "caveat-brush-latin-400-normal")}${font("Hand", "patrick-hand-latin-400-normal")}
:root{--bg:#fff;--line:#cfccc2;--text:#222;--soft:#5e5c56;--bad:#c42d1c;--warn:#a84300;--mid:#7d5a00;--ok:#23743f;--link:#1a4fbf;color-scheme:light}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font:20px/1.5 Alegreya,"Gill Sans",sans-serif;font-variant-numeric:lining-nums;overflow-wrap:break-word}
main{max-width:820px;margin:0 auto;padding:40px 20px 72px}a{color:var(--link)}h1,h2{font-weight:800;text-wrap:balance}h1{font-size:46px;line-height:1.05;margin:0 0 8px}h2{font-size:31px;line-height:1.2;margin:48px 0 14px}h3{font-size:23px;line-height:1.35;margin:0 0 8px}p{margin:0 0 12px}
.soft{color:var(--soft)}.small{font-size:18px}.verdict{display:flex;gap:28px;align-items:flex-start;margin:28px 0;flex-wrap:wrap}.score{width:180px;text-align:center}.score b{display:block;font:98px/1 Pen,cursive;color:var(--bad);padding:14px 0 20px;background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 200 150' preserveAspectRatio='none' fill='none' stroke='%23c42d1c' stroke-width='4' stroke-linecap='round'%3E%3Cpath d='M128 14C80 2 22 22 12 66c-9 42 34 72 92 70 52-2 88-32 84-72C184 24 132 6 74 17c-14 3-27 8-36 15'/%3E%3C/svg%3E") center/100% 100% no-repeat;transform:rotate(-4deg);print-color-adjust:exact;-webkit-print-color-adjust:exact}.score small{display:block;font-size:19px;margin-top:8px}.verdict>div:last-child{flex:1 1 320px}
.v{color:var(--bad)}.v.Good,.v.Excellent{color:var(--ok)}.v.Mediocre{color:var(--mid)}
.sign{font:26px/1 Shrikhand,Georgia,serif;padding:12px 20px 32px;position:relative;print-color-adjust:exact;-webkit-print-color-adjust:exact}.sign div{max-width:780px;margin:0 auto;display:flex;align-items:center;gap:12px}.sign img{border:0;width:52px}.sign::after{content:"";position:absolute;inset:auto 0 0;height:20px;--c:rgb(196 45 28/.5);background:repeating-linear-gradient(90deg,var(--c) 0 10px,transparent 10px 20px),repeating-linear-gradient(var(--c) 0 10px,transparent 10px 20px)}
blockquote{font:23px/1.3 Hand,cursive}
.card{border:1.5px solid var(--text);border-radius:14px 5px 11px 4px/5px 12px 4px 13px;padding:20px;margin:0 0 16px}.sev{font-weight:700;text-transform:capitalize;color:var(--soft)}.sev.critical{color:var(--bad)}.sev.high{color:var(--warn)}.sev.medium{color:var(--mid)}
figure{margin:16px 0 0}img{display:block;max-width:100%;max-height:720px;height:auto;width:auto;border:1px solid var(--line)}img.phone{max-width:min(260px,100%)}figcaption{font-size:17px;color:var(--soft);margin-top:6px}
blockquote{margin:0 0 12px;padding:0 0 0 14px;border-left:0;padding-left:0}ul{padding-left:20px;margin:0}li{margin:0 0 12px}.wide{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:19px}th,td{text-align:left;padding:8px 10px 8px 0;border-bottom:1px solid var(--line);vertical-align:top}td+td,th+th{text-align:right}
@media (max-width:520px){h1{font-size:33px}h2{font-size:27px}}
@page{margin:15mm}
@media print{body{background:#fff;font-size:11pt}main{max-width:none;padding:0}.card,figure,tr,li{break-inside:avoid}h2,h3{break-after:avoid}img{max-height:4.8cm}h2{margin-top:24px}.verdict{margin:16px 0}.card{padding:14px;margin-bottom:12px}.sign{padding:6px 14px 14px}}
`;

/** One file that works offline: no scripts, and nothing loaded from anywhere. `title` and `body` are HTML already. */
export const sharePage = (title: string, body: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; font-src data:; style-src 'unsafe-inline'">
<title>${title}</title><style>${CSS}</style></head><body id="top"><header class="sign"><div><img src="data:image/svg+xml;base64,${asset("logo.svg")}" alt="">Ruthless Cafe</div></header><main>
${body}
<p class="small soft">Made with Ruthless Cafe.</p>
</main></body></html>
`;

export function toShareable(r: AuditReport, evidence: Evidence[], dir: string): string {
  const hidden = signedInEvidence(r, evidence);
  const usable = new Map(evidence.filter((e) => e.screenshot && !hidden.has(e.id) && /^[\w.-]+\.jpg$/.test(e.screenshot) && fs.existsSync(path.join(dir, e.screenshot))).map((e) => [e.id, e]));
  // Every visitor's first look is the same first screen, saved again under another name
  const firstSteps = new Set(r.journeys.map((j) => j.steps[0]?.evidence));
  const firstHome = [JOURNEYS.homeDesktop.id, JOURNEYS.homeMobile.id].map((id) => evidence.find((e) => e.journeyId === id && usable.has(e.id))?.id);
  const sight = (e: Evidence) => (firstSteps.has(e.id) || firstHome.includes(e.id) ? `first screen, ${e.viewport}` : e.screenshot!);
  const shown = new Map<string, number>(); // sight → the problem that already shows it
  const image = (e: Evidence, alt: string) => `<img${e.viewport === "mobile" ? ` class="phone"` : ""} src="data:image/jpeg;base64,${fs.readFileSync(path.join(dir, e.screenshot!)).toString("base64")}" alt="${esc(alt)}">`;
  const picture = (f: Finding, n: number): string => {
    const cited = f.evidence.map((id) => usable.get(id)).filter((e): e is Evidence => !!e);
    const e = cited.find((x) => !shown.has(sight(x))) ?? cited[0];
    if (!e) return "";
    const where = `${esc(address(e.url))} on a ${e.viewport === "mobile" ? "phone" : "computer"}`;
    const before = shown.get(sight(e));
    if (before !== undefined) return `<p class="small soft">Seen at ${where}. ${before ? `The picture is under <a href="#p${before}">problem ${before}</a>.` : `The picture is at the <a href="#top">top of this report</a>.`}</p>`;
    shown.set(sight(e), n);
    return `<figure>${image(e, `Screenshot of ${address(e.url)}: ${f.title}`)}<figcaption>${where}</figcaption></figure>`;
  };
  const home = evidence.find((e) => e.journeyId === JOURNEYS.homeDesktop.id && usable.has(e.id));
  if (home) shown.set(sight(home), 0);

  const inside = (f: Finding) => f.evidence.length > 0 && f.evidence.every((id) => hidden.has(id));
  const open = r.findings.filter((f) => !inside(f));
  const top = r.biggestProblems.map((k) => open.find((f) => f.key === k)).filter((f): f is Finding => !!f);
  const rest = open.filter((f) => !top.includes(f)).sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
  const unsure = (f: Finding) => (f.certainty === "observed" ? "" : ` <span class="soft">(${f.certainty === "inferred" ? "a conclusion, not seen directly" : "not confirmed"})</span>`);
  const problems = top.map((f, i) => `<article class="card" id="p${i + 1}"><h3>${i + 1}. ${esc(f.title)}</h3>
<p><span class="sev ${esc(f.severity)}">${esc(f.severity)}</span>${unsure(f)}</p>
<p>${prose(f.whatHappened)}</p><p><b>How to fix it:</b> ${prose(f.fix)}</p>${picture(f, i + 1)}</article>`).join("\n");
  const similar = r.competitors.performed ? r.competitors.competitors.filter((c) => c.relevant !== false) : [];
  // Only notes that matter to a stranger: the others can mention the test account or our own setup
  const limits = r.limitations.filter((l) => /^(The site isn't in English|These menu pages showed a bot check|Originality was not scored)/.test(l));
  if (hidden.size) limits.push("Part of the site was seen while signed in. Pictures from there, and problems found only there, are left out.");
  const ai = r.mode !== "heuristic";
  const name = host(r.finalUrl);

  return sharePage(`${esc(name)}: what first-time visitors run into`, `<h1>${esc(name)}: what first-time visitors run into</h1>
<p class="soft">${link(r.finalUrl, address(r.finalUrl))}, checked on ${day(r.generatedAt)}</p>
<div class="verdict"><div class="score"><b>${r.combinedScore}</b><small>out of 100</small></div><div><h2 style="margin:0 0 8px" class="v ${esc(r.finalVerdict.verdict.split(" ")[0])}">${esc(r.finalVerdict.verdict)}</h2>${r.finalVerdict.explanation.split(/\n+/).map((x) => `<p>${prose(x)}</p>`).join("")}</div></div>
${home ? `<figure>${image(home, `The first screen of ${name} on a computer`)}<figcaption>The first screen on a computer</figcaption></figure>` : ""}
<h2>The biggest problems</h2>
${problems || "<p>No problems were found.</p>"}
<h2>What each visitor thought</h2>
${r.personas.map((p) => `<section class="card"><h3>${esc(PERSONAS[p.persona].name)}: ${p.normalized} out of 100, ${esc(p.verdict)}</h3><blockquote>${prose(p.firstImpression)}</blockquote><p>${prose(p.summary)}</p></section>`).join("\n")}
<div class="wide" tabindex="0" role="region" aria-label="Points for each visitor"><table><thead><tr><th scope="col">Points for</th>${r.personas.map((p) => `<th scope="col">${esc(PERSONAS[p.persona].short)}</th>`).join("")}</tr></thead><tbody>
${CATEGORIES.map((c) => `<tr><td>${esc(c.label)}</td>${r.personas.map((p) => `<td>${p.scores[c.id].points === null ? "not scored" : `${p.scores[c.id].points} of ${c.max}`}</td>`).join("")}</tr>`).join("\n")}</tbody></table></div>
${rest.length ? `<h2>Smaller problems</h2><ul>${rest.map((f) => `<li><b>${esc(f.title)}.</b>${unsure(f)} ${prose(f.fix)}</li>`).join("\n")}</ul>` : ""}
${similar.length ? `<h2>Similar sites</h2><p>${prose(r.competitors.differentiation)}</p><ul>${similar.map((c) => `<li>${link(c.url, c.name)}: ${prose(c.whatItOffers)}</li>`).join("\n")}</ul>` : ""}
<h2>How this was checked</h2>
<p>${ai ? "Three simulated visitors, played by AI, used the site in a real browser: one who isn't good with computers, one who is impatient and one who is skeptical. They aren't real people, so treat their views as a careful first opinion, not as user research." : "This report comes from automated checks only. No AI or person judged the site."} Automated checks measured things like loading time, text size and accessibility.</p>
<p>Nothing was bought, sent or signed up for. ${esc(r.accessibility.disclaimer)}</p>
${limits.length ? `<ul class="small">${limits.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>` : ""}`);
}
