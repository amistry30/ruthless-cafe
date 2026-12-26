import { CATS, esc, fmtDate, shotUrl, vclass } from "./report.js";
/** Two graded sites next to each other. Built from the two saved reports, so opening it uses no Claude. */
const NOISE = 5; // the same site graded twice has stayed within about this many points
const bare = (u) => String(u ?? "").replace(/^https?:\/\/(www\.)?|\/$/g, "");
const RANK = { critical: 0, high: 1, medium: 2, low: 3 };

/** A category's points, averaged over the visitors who could score it. */
function average(r, id) {
  const p = r.personas.map((x) => x.scores[id].points).filter((x) => x !== null);
  return p.length ? Math.round((p.reduce((s, x) => s + x, 0) / p.length) * 10) / 10 : null;
}
/** Who's ahead: "a", "b", or null when it's too close to say. A tenth of the points, because visitors differ by less than that by chance. */
const ahead = (a, b, by) => (a === null || b === null || Math.abs(a - b) < by ? null : a > b ? "a" : "b");

export function compare(a, b) {
  const other = new Map(b.checks.map((c) => [c.id, c]));
  const only = { a: [], b: [] }; // checks that only this site fails
  for (const c of a.checks) {
    const d = other.get(c.id);
    if (d && !c.skipped && !d.skipped && c.passed !== d.passed) (c.passed ? only.b : only.a).push(c.passed ? d : c);
  }
  for (const k of ["a", "b"]) only[k].sort((x, y) => RANK[x.severity] - RANK[y.severity]);
  return {
    overall: ahead(a.combinedScore, b.combinedScore, NOISE + 1),
    points: CATS.map(([id, label, max]) => { const x = average(a, id), y = average(b, id); return { label, max, a: x, b: y, ahead: ahead(x, y, max / 10) }; }),
    only,
    alike: a.mode === b.mode,
  };
}

/** A way in, for wherever there's a site to compare: only finished reports, and never a site with itself. */
export function versusForm(sites, id, siteId) {
  const others = sites.filter((s) => s.graded_audit_id && s.id !== siteId);
  if (!id && others.length < 2) return "";
  if (!others.length) return `<p class="small muted">To see one of these next to your site, grade it from <a href="#/">the cafe</a> first.</p>`;
  const pick = (name, label, chosen) => `<div><label for="vs-${name}">${label}</label><select id="vs-${name}">${others.map((s, i) => `<option value="${esc(s.graded_audit_id)}"${i === chosen ? " selected" : ""}>${esc(bare(s.origin))}, ${s.latest_score} out of 100</option>`).join("")}</select></div>`;
  return `<form class="versusform row"${id ? ` data-a="${esc(id)}"` : ""}>${id ? "" : pick("a", "One site", 0)}${pick("b", id ? "Put it next to" : "The other", id ? 0 : 1)}<button>Compare</button></form><p class="small muted">This uses reports you already have, so it costs nothing.</p>`;
}
export function wireVersus(el) {
  const f = el.querySelector(".versusform");
  if (!f) return;
  const a = f.querySelector("#vs-a"), b = f.querySelector("#vs-b"), go = f.querySelector("button");
  const same = () => { go.disabled = !!a && a.value === b.value; };
  f.onchange = same;
  f.onsubmit = (e) => { e.preventDefault(); location.hash = `#/versus/${a?.value ?? f.dataset.a}/${b.value}`; };
  same();
}

const home = (x, how) => x.evidence.find((e) => e.journeyId === how && e.screenshot);
export function versusHtml(x, y) {
  const A = x.report, B = y.report, c = compare(A, B), name = { a: bare(A.finalUrl), b: bare(B.finalUrl) };
  const gap = Math.abs(A.combinedScore - B.combinedScore);
  const col = (z, r) => `<section><h2 style="overflow-wrap:anywhere"><a href="#/audit/${esc(z.id)}">${esc(bare(r.finalUrl))}</a></h2>
    <div class="bigscore"><b>${r.combinedScore}</b><span>out of 100</span></div><p class="verdict ${vclass(r.finalVerdict.verdict)}">${esc(r.finalVerdict.verdict)}</p><p class="small muted">Graded ${fmtDate(r.generatedAt)}</p></section>`;
  const shot = (z, how, r) => { const e = home(z, how); return `<figure>${e ? `<button class="look" data-shot="${esc(shotUrl(z.id, e.screenshot))}" data-caption="${esc(bare(r.finalUrl))}"><img loading="lazy" src="${esc(shotUrl(z.id, e.screenshot))}" alt="${esc(`The homepage of ${bare(r.finalUrl)}`)}"></button>` : `<span class="muted small">No picture</span>`}<figcaption>${esc(bare(r.finalUrl))}</figcaption></figure>`; };
  const worst = (r) => r.biggestProblems.map((k) => r.findings.find((f) => f.key === k)).filter(Boolean).slice(0, 3);
  const items = (list) => `<ul class="ranked">${list.map((k) => `<li>${esc(k.plain)} <span class="sev sev-${esc(k.severity)}">${esc(k.severity)}</span></li>`).join("")}</ul>`;
  const fails = (list, mine, theirs) => `<section><h3>Problems only ${esc(mine)} has</h3>${list.length ? `${items(list.slice(0, 5))}${list.length > 5 ? `<details><summary>${list.length - 5} more</summary>${items(list.slice(5))}</details>` : ""}` : `<p>Nothing. ${esc(theirs)} fails every check that ${esc(mine)} fails.</p>`}</section>`;
  const points = (v) => (v === null ? `<span class="muted">Not scored</span>` : v);
  return `<p><a href="#/sites">All graded sites</a></p><h1>Side by side</h1>
  ${c.alike ? `<p class="lead">${c.overall ? `<b>${esc(name[c.overall])}</b> is ahead by ${gap} points.` : gap ? `Too close to call. The same site graded twice can differ by about ${NOISE} points, and these are ${gap} apart.` : "They have the same score."}</p>` : ""}
  ${c.alike ? "" : `<p class="notice"><b>These two weren't graded the same way.</b> One was tried by visitors and the other only had automated checks, so don't compare their scores. The checks below can still be compared.</p>`}
  <div class="versus scores">${col(x, A)}${col(y, B)}</div>
  <h2>What you see first</h2>
  <div class="versus shots">${shot(x, "home-desktop", A)}${shot(y, "home-desktop", B)}</div>
  <h2>Where the points went</h2>
  <p>The average of the three visitors. Each site was graded by itself, so nobody saw the other one.</p>
  <div class="tablewrap" tabindex="0" role="region" aria-label="Points for both sites"><table><thead><tr><th>Points for</th><th>${esc(name.a)}</th><th>${esc(name.b)}</th><th>Ahead</th></tr></thead><tbody>
    ${c.points.map((p) => `<tr><td>${esc(p.label)} <span class="small muted">out of ${p.max}</span></td><td>${points(p.a)}</td><td>${points(p.b)}</td><td>${p.ahead && c.alike ? `<b>${esc(name[p.ahead])}</b>` : `<span class="muted">${!c.alike || p.a === null || p.b === null ? "Can't say" : "Too close"}</span>`}</td></tr>`).join("")}
  </tbody></table></div>
  <h2>What one gets right and the other doesn't</h2>
  <p>From the automated checks, so these are measured and not opinions. A site can also pass because it doesn't have the thing at all, like a form.</p>
  <div class="versus">${fails(c.only.a, name.a, name.b)}${fails(c.only.b, name.b, name.a)}</div>
  <h2>The worst of each</h2>
  <div class="versus">${[[x, A], [y, B]].map(([z, r]) => `<section><h3>${esc(bare(r.finalUrl))}</h3><ol class="ranked">${worst(r).map((f) => `<li><b>${esc(f.title)}</b> <span class="sev sev-${esc(f.severity)}">${esc(f.severity)}</span><br>${esc(f.whatHappened)}</li>`).join("") || "<li>No problems found.</li>"}</ol><p><a href="#/audit/${esc(z.id)}">Read the full report</a></p></section>`).join("")}</div>`;
}
