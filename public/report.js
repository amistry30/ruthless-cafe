import { reasonHtml, wireReason } from "./reason.js";
import { sprite } from "./sprites.js";
// The audit report, shared by the report page and the cafe. Everything from audited sites / AI is escaped.
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
export const PERSONA = { inexperienced: "Inexperienced", impatient: "Impatient", skeptical: "Skeptical" };
export const CATS = [
  ["understanding", "Ease of Understanding", 20], ["navigation", "Navigation and Usability", 20], ["accessibility", "Accessibility and Inclusivity", 20],
  ["purpose", "Clarity of Purpose", 15], ["trust", "User Trust and Confidence", 10], ["originality", "Originality and Reason to Exist", 15],
];
export const fmtDate = (s) => (s ? new Date(s).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "");
export const vclass = (v) => `v-${String(v).replace(/\s+/g, "-")}`;
/** How far a score moves by itself when the same site is graded twice. */
export const NOISE = 5;
/** Only a change bigger than chance gets a color. */
export const delta = (d, noise = NOISE) => (!d ? `<span class="muted">same</span>` : `<span class="${Math.abs(d) <= noise ? "muted" : d > 0 ? "delta-up" : "delta-down"}">${d > 0 ? "up" : "down"} ${Math.abs(d)}</span>`);

export const shotUrl = (auditId, file) => `/files/${auditId}/${encodeURIComponent(file)}`;
function thumbs(ids, a) {
  const items = ids.map((id) => a.evidence.find((e) => e.id === id)).filter(Boolean);
  if (!items.length) return "";
  return `<div class="thumbs">${items.map((e) => e.screenshot
    ? `<button class="thumb" data-shot="${esc(shotUrl(a.id, e.screenshot))}" data-caption="${esc(`${e.id}: ${e.title}. ${e.detail}`)}"><img loading="lazy" src="${esc(shotUrl(a.id, e.screenshot))}" alt=""><span>${esc(e.id)}: ${esc(e.title.replace(/_/g, " "))}</span></button>`
    : `<span class="pill" title="${esc(e.detail)}">${esc(e.id)}: ${esc(e.title)}</span>`).join("")}</div>`;
}

/** The verdict in paragraphs, without "(E2, E9)": those numbers only help next to the screenshots. */
const verdictText = (r) => r.finalVerdict.explanation.replace(/\s*[([]E\d+(?:\s*(?:,|and|-|–|to)\s*E\d+)*[)\]]/g, "").split(/\n+/).map((x) => `<p>${esc(x)}</p>`).join("");
const REASON = { convincing: ["Convincing", "v-Good"], weak: ["Weak", "v-Mediocre"], "none-found": ["None found", "v-Poor"] };
/** Near the top, because the section itself is a long way down. */
const reasonLine = (a) => { const [word] = REASON[a.report.competitors?.reasonToExist] ?? []; return a.canReason && word ? `<p><b>Reason to exist:</b> ${word.toLowerCase()}. <a href="#/audit/${a.id}/competitors" data-jump="competitors">${a.reason ? "See the reasons it could have" : "Find a better one"}</a></p>` : ""; };
/** What the three of them said, handwritten. */
const guestNotes = (r, p) => `<div class="notes">${r.personas.map((x) => { const d = p?.scoreDeltas.find((y) => y.persona === x.persona)?.delta; return `<div class="note"><img src="${sprite(x.persona, 0, x.normalized >= 70 ? "happy" : x.normalized >= 50 ? "confused" : "annoyed", false).toDataURL()}" alt=""><p><b>${esc(PERSONA[x.persona])}</b>, ${esc(x.verdict)}<br>${x.normalized} out of 100${d == null ? "" : ` <span class="small">(${d ? delta(d, p.noiseFloor ?? NOISE) : "same as last time"})</span>`}</p><p class="hand">${esc(x.firstImpression)}</p></div>`; }).join("")}</div>`;

// ---------------- copy to clipboard (prompts) ----------------
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}
globalThis.document?.addEventListener("click", async (e) => {
  const b = e.target.closest("[data-copy]");
  if (!b) return;
  const src = document.getElementById(b.dataset.copy);
  if (!src) return;
  const ok = await copyText(src.textContent);
  const label = b.dataset.label || b.textContent;
  b.dataset.label = label;
  b.textContent = ok ? "Copied" : "Couldn't copy. Select the text below";
  const live = document.querySelector("#copystatus");
  if (live) live.textContent = ok ? "Copied" : "Copy failed";
  if (!ok) src.closest("details")?.setAttribute("open", "");
  setTimeout(() => (b.textContent = label), 2200);
});

let promptSeq = 0;
export function promptBlock(text, buttonLabel, summary = "Show the prompt") {
  if (!text) return "";
  const id = `prompt-${++promptSeq}`;
  return `<div class="promptblock"><button class="copybtn" data-copy="${id}">${esc(buttonLabel)}</button>
    <details><summary>${esc(summary)}</summary><pre class="prompt" id="${id}" tabindex="0">${esc(text)}</pre></details></div>`;
}

const SURE = { inferred: "a conclusion, not seen directly", unverified: "not confirmed" };
const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);
function findingCard(f, a) {
  const hist = f.history ? (f.history.status === "new" ? "New since last time" : `Also there last time${f.history.change && f.history.change !== "same" ? `, now ${esc(f.history.change)}` : ""}`) : "";
  return `<article class="finding" data-sev="${f.severity}" data-personas="${esc(f.personas.join(" "))}">
    <h3>${esc(f.title)}</h3>
    <div class="row" style="gap:4px 22px"><span class="sev sev-${f.severity}">${esc(f.severity)}</span>${f.personas.length ? `<span class="pill">Noticed by ${esc(list(f.personas.map((p) => PERSONA[p] || p)))}</span>` : `<span class="pill">Found by an automated check</span>`}${SURE[f.certainty] ? `<span class="pill">This is ${SURE[f.certainty]}</span>` : ""}${hist ? `<span class="pill">${hist}</span>` : ""}</div>
    <dl>
      <dt>What happened</dt><dd>${esc(f.whatHappened)}</dd>
      ${f.whyConfusing && f.whyConfusing !== f.whatHappened ? `<dt>Why it matters</dt><dd>${esc(f.whyConfusing)}</dd>` : ""}
      ${f.visitorThought ? `<dt>What a visitor thinks</dt><dd class="hand">${esc(f.visitorThought)}</dd>` : ""}
      <dt>Chance they leave</dt><dd>${esc(f.abandonmentRisk[0].toUpperCase() + f.abandonmentRisk.slice(1))}</dd>
      <dt>How to fix it</dt><dd>${esc(f.fix)}${f.fixBenefit ? ` ${esc(f.fixBenefit)}` : ""}</dd>
      ${f.url ? `<dt>Page</dt><dd>${esc(bare(f.url))}</dd>` : ""}
    </dl>
    ${thumbs(f.evidence, a)}
    ${promptBlock(a.prompts?.perFinding.find((p) => p.key === f.key)?.prompt, "Copy prompt to fix this")}
  </article>`;
}

/** The part people came for, under the cafe: the score, the worst problems and what to do about them. */
/** The cafe's short version of the report's Progress section: did the last changes help? */
function sinceLast(p) {
  const d = p?.scoreDeltas.find((x) => x.persona === "combined");
  if (!d) return "";
  const of = (...s) => p.previousFindings.filter((x) => s.includes(x.status));
  const fixed = of("fixed-verified"), worse = of("worse"), left = of("still-present", "improved"), unseen = of("not-re-observed");
  const list = (title, items) => items.length ? `<details><summary>${title}: ${items.length}</summary><ul class="small">${items.map((x) => `<li>${esc(x.title)}</li>`).join("")}</ul></details>` : `<p class="small">${title}: none</p>`;
  const small = Math.abs(d.delta) <= (p.noiseFloor ?? NOISE); // not calibrated: repeat audits have stayed within about 5
  return `<section class="since" aria-label="Since last time"><h3>Since last time (${fmtDate(p.previousDate)})</h3>
    <p>Score: ${d.previous} before, <b>${d.current}</b> now.${small ? ` ${d.delta ? "A change this small can be chance, so go" : "Go"} by the problems below.` : ""}</p>
    ${list("Fixed, and checked", fixed)}${list("Still there", left)}${worse.length ? list("Got worse", worse) : ""}${p.newProblems.length ? list("Reported for the first time", p.newProblems) : ""}
    ${unseen.length ? `<p class="small muted">${unseen.length} earlier ${unseen.length === 1 ? "problem wasn't" : "problems weren't"} seen this time. That doesn't prove ${unseen.length === 1 ? "it's" : "they're"} fixed.</p>` : ""}</section>`;
}

export function showSummary(el, a, { rerun, recheck }) {
  const r = a.report;
  const byKey = Object.fromEntries(r.findings.map((f) => [f.key, f]));
  const worst = r.biggestProblems.map((k) => byKey[k]).filter(Boolean);
  const item = (f) => `<li><b>${esc(f.title)}</b> <span class="sev sev-${f.severity}" style="margin-left:8px">${esc(f.severity)}</span><br>${esc(f.fix)}</li>`;
  el.innerHTML = `<div class="card">
    <div class="hero">
      <div class="bigscore" ><b>${r.combinedScore}</b><span>out of 100</span></div>
      <div><h2 tabindex="-1" style="margin:0 0 8px"><span class="sr-only">Result: </span><span class="verdict ${vclass(r.finalVerdict.verdict)}">${esc(r.finalVerdict.verdict)}</span></h2>
        ${verdictText(r)}${reasonLine(a)}
      </div>
    </div>
    ${guestNotes(r)}
    ${sinceLast(r.progress)}
    <h3>Biggest problems</h3>
    <ol class="ranked">${worst.slice(0, 5).map(item).join("") || "<li>No problems found.</li>"}</ol>
    ${worst.length > 5 ? `<details><summary>${worst.length - 5} more</summary><ol class="ranked" start="6">${worst.slice(5).map(item).join("")}</ol></details>` : ""}
    ${a.prompts ? promptBlock(a.prompts.combined.prompt, "Copy prompt: fix the top problems") : ""}
    <p id="copystatus" class="sr-only" aria-live="polite"></p>
    <div class="row" style="margin-top:14px"><a class="btn" href="#/audit/${a.id}">Read the full report</a><a class="btn" href="/api/audits/${a.id}/share" title="One file with the pictures inside. Opens in any browser.">Download to share</a>${rerun ? `<button id="rerun">Grade it again</button>` : ""}${recheck ? `<button id="recheck">Check my fixes</button>` : ""}</div>
    ${recheck ? `<p class="small muted">Check my fixes: once your changes are online, one visitor looks at whether these problems are gone. It uses much less than grading again, and gives no new score.</p>` : ""}
    <p id="rerr" class="error" role="alert"></p><div class="fixhere"></div></div>`;
  wireRerun(el, a, rerun);
  wireRerun(el, a, recheck, "#recheck");
}
function wireRerun(el, a, rerun, id = "#rerun") {
  const b = el.querySelector(id);
  if (b) b.onclick = async () => {
    b.disabled = true;
    try { await rerun(a.url); } catch (e) { el.querySelector("#rerr").textContent = e.message; b.disabled = false; }
  };
}

const bare = (u) => String(u ?? "").replace(/^https?:\/\/(www\.)?|\/$/g, "");
const outcome = (o) => ({ succeeded: "Got it done", gave_up: "Gave up", step_limit: "Ran out of time", stopped_for_safety: "Stopped for safety", error: "Hit an error" })[o] ?? o;
const USE = { "would use": "v-Good", "might use": "v-Mediocre" };

export function showReport(main, a, { rerun, api, versus = "" }) {
  const r = a.report;
  const byKey = Object.fromEntries(r.findings.map((f) => [f.key, f]));
  const p = r.progress;
  const worst = r.biggestProblems.map((k) => byKey[k]).filter(Boolean);
  const sections = [["verdict", "Result"], ...(p ? [["progress", "What changed"]] : []), ["problems", "Biggest problems"], ["prompts", "Fix them with Claude"], ["first", "First impressions"], ["overall", "Would they use it?"], ["scores", "Points"], ["confusion", "Every problem"], ["recs", "All suggestions"], ["walk", "Step by step"], ["abandon", "Where they'd leave"], ["competitors", "Reason to exist"], ["a11y", "Accessibility"], ["evidence", "All screenshots"]];

  main.innerHTML = `<div class="report">
  <nav class="toc" aria-label="Report sections">${sections.map(([id, l]) => `<a href="#/audit/${a.id}" data-jump="${id}">${esc(l)}</a>`).join("")}</nav>
  <div>
  <section id="verdict">
    <h1 style="overflow-wrap:anywhere">${esc(bare(r.finalUrl))}</h1>
    <p>Graded ${fmtDate(r.generatedAt)} ${r.mode === "subagents" ? "by three visitors, a researcher and a critic, all played by Claude" : r.mode === "ai" ? `by three visitors played by ${esc(r.model)}` : "with automated checks only, so no visitor has tried it"}. <a href="#/site/${a.siteId}">See its earlier grades</a></p>
    <div class="hero" style="margin-top:24px">
      <div class="bigscore"><b>${r.combinedScore}</b><span>out of 100</span></div>
      <div>
        <p class="verdict ${vclass(r.finalVerdict.verdict)}">${esc(r.finalVerdict.verdict)}</p>
        ${verdictText(r)}${reasonLine(a)}
      </div>
    </div>
    ${guestNotes(r, p)}
    <div class="row" style="margin-top:24px"><button class="primary" id="rerun">Grade it again</button><a class="btn" href="#/office/audit/${a.id}">Watch the replay</a><a class="btn" href="/api/audits/${a.id}/share" title="One file with the pictures inside. Opens in any browser.">Download to share</a><a class="btn" href="/api/audits/${a.id}/report.md">Download as text</a></div>
    <p id="rerr" class="error" role="alert"></p>
    ${r.limitations.length ? `<div class="notice"><b>What this report can't tell you</b><ul>${r.limitations.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>` : ""}
    ${r.safetyStops.length ? `<details><summary>Where the visitors stopped on purpose</summary><p>Going further would have had real consequences, such as a payment or a message to someone.</p><ul>${r.safetyStops.map((s) => `<li>${esc(s)}</li>`).join("")}</ul></details>` : ""}
  </section>

  ${p ? renderProgress(a, p) : ""}

  <h2 id="problems">Biggest problems</h2>
  <ol class="ranked">${worst.map((f) => `<li><b>${esc(f.title)}</b> <span class="sev sev-${f.severity}" style="margin-left:8px">${esc(f.severity)}</span><br>${esc(f.whatHappened)}</li>`).join("") || "<li>No problems found.</li>"}</ol>

  <h2 id="prompts">Fix them with Claude</h2>
  <p>Copy a prompt and paste it into Claude Code, opened in your website's folder. It explains what's wrong, where to look and how to tell when it's fixed. It also tells Claude never to make up facts about your business.</p>
  ${a.prompts ? `${promptBlock(a.prompts.combined.prompt, "Copy prompt: fix the top problems")}
  <p style="margin-top:14px"><a class="btn" href="/api/audits/${a.id}/prompts.md">Download all ${a.prompts.perFinding.length} prompts</a></p><p class="muted">Each problem further down also has its own prompt.</p>` : `<p>The prompts couldn't be loaded. Reload the page to try again.</p>`}
  <p id="copystatus" class="sr-only" aria-live="polite"></p>

  <h2 id="first">First impressions</h2>
  <p>${esc(r.firstImpressions)}</p>${thumbs(a.evidence.filter((e) => e.journeyId === "home-desktop" || e.journeyId === "home-mobile").map((e) => e.id), a)}

  <h2 id="overall">Would they use it?</h2>
  <div class="grid g3">${r.personas.map((pp) => `<section><h3 style="margin-top:0">${esc(PERSONA[pp.persona])}</h3>
    <p><span class="verdict ${USE[pp.verdict] ?? "v-Poor"}">${esc(pp.verdict[0].toUpperCase() + pp.verdict.slice(1))}</span>, and ${pp.recommend ? "would recommend it" : "wouldn't recommend it"}.</p><p>${esc(pp.summary)}</p></section>`).join("")}</div>

  <h2 id="scores">Points</h2>
  <div class="tablewrap" tabindex="0" role="region" aria-label="Points from each visitor"><table><thead><tr><th>Points for</th><th>Most possible</th>${r.personas.map((pp) => `<th>${esc(PERSONA[pp.persona])}</th>`).join("")}</tr></thead><tbody>
    ${CATS.map(([id, label, max]) => `<tr><td>${esc(label)}</td><td>${max}</td>${r.personas.map((pp) => { const s = pp.scores[id]; return `<td>${s.points === null ? `<span class="muted" title="${esc(s.rationale)}">Not scored</span>` : `<b>${s.points}</b><div class="bar" aria-hidden="true"><i style="width:${(s.points / max) * 100}%"></i></div>`}</td>`; }).join("")}</tr>`).join("")}
    <tr><td><b>Total</b></td><td>100</td>${r.personas.map((pp) => `<td><b>${pp.normalized}</b>${pp.scoredMax < 100 ? `<br><span class="muted small">${pp.total} of the ${pp.scoredMax} points that could be scored</span>` : ""}</td>`).join("")}</tr>
  </tbody></table></div>
  ${r.personas.map((pp) => `<details><summary>Why ${esc(PERSONA[pp.persona])} gave ${pp.normalized}</summary><p>${esc(pp.firstImpression)}</p>${CATS.map(([id, label, max]) => `<p><b>${esc(label)}, ${pp.scores[id].points ?? "not scored"}${pp.scores[id].points == null ? "" : ` of ${max}`}.</b> ${esc(pp.scores[id].rationale)} ${pp.scores[id].evidence.length ? `<span class="muted">(${esc(pp.scores[id].evidence.join(", "))})</span>` : ""}</p>`).join("")}</details>`).join("")}

  <h2 id="confusion">Every problem</h2>
  <p>${r.findings.length} in all. Choose whose problems you want to see, and how serious.</p>
  <div class="filters" role="group" aria-label="Filter problems">
    ${["all", "inexperienced", "impatient", "skeptical"].map((f) => `<button data-pf="${f}" aria-pressed="${f === "all"}">${f === "all" ? "Everyone" : esc(PERSONA[f])}</button>`).join("")}
    <span style="width:18px"></span>${["critical", "high", "medium", "low"].map((s) => `<button data-sf="${s}" aria-pressed="true">${s[0].toUpperCase()}${s.slice(1)}</button>`).join("")}
  </div>
  <div id="findings">${r.findings.map((f) => findingCard(f, a)).join("")}</div>

  <h2 id="recs">All suggestions</h2>
  ${["critical", "high", "medium", "low"].filter((k) => r.recommendations[k].length).map((k) => `<h3><span class="sev sev-${k}">${k}</span></h3><ul class="ranked">${r.recommendations[k].map((x) => `<li><b>${esc(x.title)}</b><br>${esc(x.solution)} <span class="muted">${esc(x.benefit)}</span></li>`).join("")}</ul>`).join("") || "<p>None.</p>"}

  <h2 id="walk">Step by step</h2>
  ${r.journeys.map((j) => renderJourney(j, a)).join("")}

  <h2 id="abandon">Where they'd leave</h2>
  <div class="grid g3">${r.personas.map((pp) => { const j = r.journeys.find((x) => x.persona === pp.persona); return `<section><h3 style="margin-top:0">${esc(PERSONA[pp.persona])}</h3>${j && j.outcome !== "not_run" ? `<p><span class="outcome">${esc(outcome(j.outcome))}</span> after ${j.steps.length} steps.</p>` : ""}<ul style="padding-left:20px">${pp.abandonmentPoints.map((x) => `<li><b>${esc(x.where)}:</b> ${esc(x.why)} ${x.evidence.length ? `<span class="muted small">(${esc(x.evidence.join(", "))})</span>` : ""}</li>`).join("") || "<li>No particular place.</li>"}</ul></section>`; }).join("")}</div>

  <h2 id="competitors">Reason to exist</h2>
  ${renderCompetitors(r.competitors, a)}
  ${a.canReason && api ? `<div class="findreason">${reasonHtml(a.reason)}</div>` : ""}
  ${versus}

  <h2 id="a11y">Accessibility</h2>
  <p>${esc(r.accessibility.automatedSummary)}</p><p class="muted">${esc(r.accessibility.disclaimer)}</p>
  <div class="grid g3">${[["technical", "For assistive technology"], ["practical", "Everyday use"], ["cognitive", "Easy to follow"]].map(([k, l]) => `<div><h3>${l}</h3><ul style="padding-left:20px">${r.accessibility[k].map((x) => `<li>${esc(x)}</li>`).join("") || "<li>Nothing found, which doesn't prove there's nothing.</li>"}</ul></div>`).join("")}</div>
  <details><summary>All ${r.checks.length} automated checks</summary><div class="tablewrap" tabindex="0" role="region" aria-label="Automated checks"><table><thead><tr><th>Check</th><th>Result</th><th>How serious</th></tr></thead><tbody>${r.checks.map((c) => `<tr><td>${esc(c.label)}</td><td>${c.skipped ? "Skipped" : c.passed ? `<span class="status-fixed-verified">Passed</span>` : `<span class="status-still-present">Failed</span>`}</td><td>${c.passed ? "" : `<span class="sev sev-${c.severity}">${esc(c.severity)}</span>`}</td></tr>`).join("")}</tbody></table></div></details>

  <h2 id="evidence">All screenshots and observations</h2>
  <details><summary>Show all ${a.evidence.length}</summary><div class="tablewrap" tabindex="0" role="region" aria-label="Screenshots and observations"><table><thead><tr><th>Number</th><th>What was seen</th><th>Screenshot</th></tr></thead><tbody>
    ${a.evidence.map((e) => `<tr><td>${esc(e.id)}${e.persona ? `<br><span class="small">${esc(PERSONA[e.persona])}</span>` : ""}</td><td><b>${esc(e.title)}</b><br>${esc(e.detail)}<div class="small muted" style="overflow-wrap:anywhere">${esc(e.url)}</div></td><td>${e.screenshot ? `<button class="thumb" data-shot="${esc(shotUrl(a.id, e.screenshot))}" data-caption="${esc(`${e.id}: ${e.title}`)}"><img loading="lazy" src="${esc(shotUrl(a.id, e.screenshot))}" alt="Screenshot for ${esc(e.id)}"></button>` : ""}</td></tr>`).join("")}
  </tbody></table></div></details></div></div>`;

  main.querySelectorAll("[data-jump]").forEach((l) => (l.onclick = (e) => { e.preventDefault(); document.getElementById(l.dataset.jump)?.scrollIntoView({ behavior: "smooth" }); }));
  wireRerun(main, a, rerun);
  const why = main.querySelector(".findreason");
  if (why) wireReason(why, api, a.id, a.reason);
  // finding filters
  let pf = "all";
  const sev = new Set(["critical", "high", "medium", "low"]);
  const apply = () => main.querySelectorAll("#findings .finding").forEach((el) => {
    el.hidden = !(sev.has(el.dataset.sev) && (pf === "all" || el.dataset.personas.split(" ").includes(pf)));
  });
  main.querySelectorAll("[data-pf]").forEach((b) => (b.onclick = () => { pf = b.dataset.pf; main.querySelectorAll("[data-pf]").forEach((x) => x.setAttribute("aria-pressed", x === b)); apply(); }));
  main.querySelectorAll("[data-sf]").forEach((b) => (b.onclick = () => { const s = b.dataset.sf; sev.has(s) ? sev.delete(s) : sev.add(s); b.setAttribute("aria-pressed", sev.has(s)); apply(); }));
}

const DOES = { click: "Clicks", search: "Searches", scroll_down: "Scrolls down", scroll_up: "Scrolls up", scroll_right: "Scrolls right", scroll_left: "Scrolls left", go_back: "Goes back", give_up: "Gives up", done: "Finishes", log_in: "Signs in" };
function renderJourney(j, a) {
  if (j.outcome === "not_run") return `<h3>${esc(PERSONA[j.persona])}</h3><p>${esc(j.note || "Not run.")}</p>`;
  const lost = j.steps.filter((s) => s.confusion).length;
  return `<details><summary>${esc(PERSONA[j.persona])}: ${esc(outcome(j.outcome).toLowerCase())} after ${j.steps.length} steps${lost ? `, confused ${lost === 1 ? "once" : `${lost} times`}` : ""}</summary>
    <p>Trying to: ${esc(j.goal)}${j.note ? ` ${esc(j.note)}` : ""}</p>
    <ol class="steps">${j.steps.map((s) => { const e = a.evidence.find((x) => x.id === s.evidence); return `<li class="step ${s.confusion ? "confused" : ""}">
      <div>${e?.screenshot ? `<button class="thumb" data-shot="${esc(shotUrl(a.id, e.screenshot))}" data-caption="${esc(`Step ${s.step}: ${s.observation}`)}"><img loading="lazy" src="${esc(shotUrl(a.id, e.screenshot))}" alt=""><span>Step ${s.step}</span></button>` : `Step ${s.step}`}</div>
      <div><p class="small muted">${esc(bare(s.url))}</p><p><b>Sees:</b> ${esc(s.observation)}</p><p class="hand">${esc(s.thought)}</p>${s.confusion ? `<p><b>Confused by:</b> ${esc(s.confusion)}</p>` : ""}<p><b>${esc(DOES[s.action.type] ?? s.action.type.replace(/_/g, " "))}</b>${s.action.elementLabel ? ` “${esc(s.action.elementLabel)}”` : ""}${s.action.text ? ` “${esc(s.action.text)}”` : ""}. ${esc(s.outcome)}</p></div></li>`; }).join("")}</ol></details>`;
}

function renderCompetitors(c, a) {
  if (!c.performed) return `<p><b>Nobody looked for similar sites.</b> ${esc(c.limitation || "")}</p>`;
  return `${c.problemSolved ? `<p><b>What this site is for:</b> ${esc(c.problemSolved)}</p>` : ""}
    <p><b>Is there one?</b> <span class="verdict ${REASON[c.reasonToExist]?.[1] ?? ""}">${esc(REASON[c.reasonToExist]?.[0] ?? c.reasonToExist)}</span>. ${esc((c.necessityVerdict || "").replace(/^(convincing|weak|none[ -]found)\.\s*/i, ""))}</p>
    ${c.originality ? `<p><b>Originality, ${c.originality.points} of 15:</b> ${esc(c.originality.rationale)}</p>` : ""}
    ${c.differentiation ? `<p><b>What sets it apart:</b> ${esc(c.differentiation)}</p>` : ""}
    ${c.underservedAudience ? `<p><b>Who nobody serves well yet:</b> ${esc(c.underservedAudience)}</p>` : ""}
    <h3>Similar sites</h3>
    <div class="tablewrap" tabindex="0" role="region" aria-label="Similar sites"><table class="rivals"><thead><tr><th>Site</th><th>What it offers</th><th>When we opened it</th></tr></thead><tbody>
      ${c.competitors.map((x) => `<tr><td><b>${esc(x.name)}</b><div class="small" style="overflow-wrap:anywhere">${esc(bare(x.url))}</div>${x.origin === "user-supplied" ? `<div class="small">You added this one</div>` : ""}</td><td>${esc(x.whatItOffers)}</td><td>${x.observed?.reachable ? `Loaded in ${(x.observed.loadMs / 1000).toFixed(1)} seconds and ${x.observed.mobileOverflow ? "doesn't fit" : "fits"} a phone${x.observed.evidence ? thumbs([x.observed.evidence], a) : ""}` : `Couldn't be opened. ${esc(x.observed?.error || "")}`}</td></tr>`).join("")}
    </tbody></table></div>
    ${c.comparison.length ? `<details><summary>Compare them in detail</summary><div class="tablewrap" tabindex="0" role="region" aria-label="Comparison"><table><thead><tr><th>Compared with</th><th>Ease of use</th><th>Accessibility</th><th>What it can do</th><th>Clarity</th><th>What's different</th><th>Value</th></tr></thead><tbody>${c.comparison.map((x) => `<tr class="small"><td><b>${esc(x.competitor)}</b></td><td>${esc(x.easeOfUse)}</td><td>${esc(x.accessibility)}</td><td>${esc(x.functionality)}</td><td>${esc(x.clarity)}</td><td>${esc(x.differentiation)}</td><td>${esc(x.valueProposition)}</td></tr>`).join("")}</tbody></table></div></details>` : ""}
    <details><summary>What was checked, and what is opinion</summary><p class="small">${esc(c.method)} ${esc(c.limitation || "")}</p><h3>Checked</h3><ul>${c.facts.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>Nothing</li>"}</ul><h3>Opinion</h3><ul>${c.opinions.map((x) => `<li>${esc(x)}</li>`).join("") || "<li>Nothing</li>"}</ul></details>`;
}

function renderProgress(a, p) {
  const groups = ["fixed-verified", "improved", "still-present", "worse", "not-re-observed"];
  const label = { "fixed-verified": "Fixed, and checked", improved: "Improved", "still-present": "Still there", worse: "Worse", "not-re-observed": "Not seen this time" };
  return `<h2 id="progress">What changed since ${fmtDate(p.previousDate)}</h2>
  <div>
    <div class="chips">${p.scoreDeltas.map((d) => `<div class="chip">${esc(d.persona === "combined" ? "Overall" : PERSONA[d.persona])}: <b>${d.current}</b> ${delta(d.delta, p.noiseFloor ?? NOISE)}</div>`).join("")}</div>
    <p class="small muted">${p.noiseFloor == null ? "Scores move by a few points by chance, even when nothing changed, so go by the problems rather than the number." : `Scores can move by up to ${p.noiseFloor} points by chance, so ignore smaller changes.`}</p>
    <p style="margin-top:14px"><b>Easier to use?</b> ${esc(p.narrative.easierToUse)}</p>
    <div class="grid g3">
      <div><h3>Better</h3><ul class="small">${p.narrative.improved.map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>Nothing</li>"}</ul></div>
      <div><h3>Worse</h3><ul class="small">${p.narrative.worse.map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>Nothing</li>"}</ul></div>
      <div><h3>Still a problem</h3><ul class="small">${p.narrative.remaining.map((x) => `<li>${esc(x)}</li>`).join("") || "<li class='muted'>Nothing</li>"}</ul></div>
    </div>
    <h3>Fix next</h3><ol class="small">${p.narrative.nextSteps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol>
    <details><summary>All ${p.previousFindings.length} earlier problems, and how we know</summary><div class="tablewrap"><table><thead><tr><th>Problem</th><th>Was</th><th>Now</th><th>How we know</th></tr></thead><tbody>
      ${[...p.previousFindings].sort((x, y) => groups.indexOf(x.status) - groups.indexOf(y.status)).map((x) => `<tr><td>${esc(x.title)}</td><td><span class="sev sev-${x.previousSeverity}">${esc(x.previousSeverity)}</span></td><td class="status-${x.status}">${esc(label[x.status])}</td><td class="small">${esc(x.how)}</td></tr>`).join("")}
    </tbody></table></div></details>
    ${p.newProblems.length ? `<details><summary>${p.newProblems.length} new since last time</summary><ul class="small">${p.newProblems.map((n) => `<li><span class="sev sev-${n.severity}">${esc(n.severity)}</span> ${esc(n.title)}</li>`).join("")}</ul></details>` : ""}
    <h3>Before and after</h3>
    <div class="grid g2">${p.journeyComparisons.filter((j) => j.before || j.after).map((j) => `<div><b class="small">${esc(j.label)}</b>
      <div class="compare">
        <figure>${j.before ? `<img loading="lazy" src="${esc(shotUrl(j.beforeAuditId, j.before))}" alt="Before: ${esc(j.label)}" data-shot="${esc(shotUrl(j.beforeAuditId, j.before))}" data-caption="Before: ${esc(j.label)}">` : "<span class='muted small'>no screenshot</span>"}<figcaption>Before${j.metricBefore ? `: ${esc(j.metricBefore)}` : ""}</figcaption></figure>
        <figure>${j.after ? `<img loading="lazy" src="${esc(shotUrl(a.id, j.after))}" alt="After: ${esc(j.label)}" data-shot="${esc(shotUrl(a.id, j.after))}" data-caption="After: ${esc(j.label)}">` : "<span class='muted small'>no screenshot</span>"}<figcaption>After${j.metricAfter ? `: ${esc(j.metricAfter)}` : ""}</figcaption></figure>
      </div></div>`).join("")}</div>
  </div>`;
}

