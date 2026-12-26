// Ruthless Cafe, the pages: plain JS, no build step. Everything from audited sites / AI is escaped.
import { removable, removeButton } from "./remove.js";
import { renderIdeas } from "./shelf.js";
import { renderOffice } from "./office.js";
import { delta, esc, fmtDate, NOISE, PERSONA, showReport, vclass } from "./report.js";
import { versusForm, versusHtml, wireVersus } from "./versus.js";
import { welcome, welcomeOnce } from "./welcome.js";

const $ = (s, el = document) => el.querySelector(s);
const main = $("#main");
async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { "content-type": "application/json" }, ...opts });
  if (res.status === 401) {
    renderLogin();
    throw new Error("unauthorized");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function renderLogin() {
  main.innerHTML = `<div class="card" style="max-width:440px"><h1>Sign in</h1><p class="muted">This cafe is private. Enter the access token to come in.</p>
  <form id="login"><label for="tok">Access token</label><input id="tok" type="text" autocomplete="current-password" required><p><button class="primary">Sign in</button></p><p id="lerr" class="error" role="alert"></p></form></div>`;
  $("#login").onsubmit = async (e) => {
    e.preventDefault();
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: $("#tok").value }) });
    if (r.ok) route();
    else $("#lerr").textContent = "That token is wrong.";
  };
}

// ---------------- lightbox ----------------
const bare = (u) => String(u ?? "").replace(/^https?:\/\/(www\.)?|\/$/g, "");
$("#how").onclick = welcome;
const lb = $("#lightbox");
let lastFocus = null;
function openShot(src, caption) {
  lastFocus = document.activeElement;
  $("img", lb).src = src;
  $("img", lb).alt = caption;
  $("figcaption", lb).textContent = caption;
  (document.fullscreenElement ?? document.body).append(lb); // nothing outside the full-screen cafe can be seen
  lb.hidden = false;
  $(".close", lb).focus();
}
function closeShot() {
  lb.hidden = true;
  document.body.append(lb);
  lastFocus?.focus();
}
$(".close", lb).onclick = closeShot;
lb.onclick = (e) => { if (e.target === lb) closeShot(); };
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !lb.hidden) closeShot(); });
document.addEventListener("click", (e) => {
  const t = e.target.closest("[data-shot]");
  if (t) openShot(t.dataset.shot, t.dataset.caption || "");
});

// ---------------- routing ----------------
let cleanup = null;
async function route() {
  if (cleanup) { cleanup(); cleanup = null; }
  if (!lb.hidden) closeShot();
  const h = location.hash || "#/";
  const at = h.match(/^#\/(\w+)/)?.[1];
  for (const a of document.querySelectorAll("[data-nav]")) if (a.dataset.nav.split("|").includes(at)) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  try {
    let m;
    if ((m = h.match(/^#\/audit\/([\w-]+)/))) { await renderAudit(m[1]); if (h.endsWith("/competitors")) document.getElementById("competitors")?.scrollIntoView(); }
    else if ((m = h.match(/^#\/site\/(\d+)/))) await renderSite(m[1]);
    else if ((m = h.match(/^#\/versus\/([\w-]+)\/([\w-]+)/))) await renderVersus(m[1], m[2]);
    else if (h.startsWith("#/sites")) await renderSites();
    else if (h.startsWith("#/ideas")) await renderIdeas(main, api);
    else if ((m = h.match(/^#\/office(?:\/(audit|idea|fix|recheck)\/([\w-]+)(?:\/(I\d+))?)?/))) cleanup = await renderOffice({ main, api, openShot, ideaId: m[3] }, m[1], m[2]);
    else cleanup = await renderOffice({ main, api, openShot, ready: welcomeOnce });
  } catch (e) {
    if (e.message !== "unauthorized") main.innerHTML = `<p class="error">${esc(e.message)}</p><p><a href="#/">Back to the cafe</a></p>`;
  }
  main.focus({ preventScroll: true });
  $("#provider").hidden = !(h === "#/" || h.startsWith("#/office"));
}
// A "before" picture belongs to an earlier run, which may have been deleted since
document.addEventListener("error", (e) => {
  if (!e.target.matches?.(".compare img")) return;
  const s = document.createElement("span");
  s.className = "muted small";
  s.textContent = "This picture was deleted with its run.";
  e.target.replaceWith(s);
}, true);
window.addEventListener("hashchange", () => { scrollTo(0, 0); route(); });

// ---------------- graded sites ----------------
async function renderSites() {
  const [cfg, sites] = await Promise.all([api("/api/config").catch(() => null), api("/api/sites")]);
  const ai = cfg?.mode === "ai";
  main.innerHTML = `
  <h1>Graded sites</h1>
  ${sites.length ? `<div class="tablewrap"><table><thead><tr><th>Site</th><th>Latest score</th><th>Verdict</th><th>Times graded</th><th>Last graded</th></tr></thead><tbody>
    ${sites.map((s) => `<tr><td><a href="#/audit/${esc(s.latest_audit_id)}">${esc(bare(s.origin))}</a></td><td>${s.latest_score != null ? `<b>${s.latest_score}</b> out of 100` : "No score yet"}</td><td>${s.latest_verdict ? `<span class="verdict ${vclass(s.latest_verdict)}">${esc(s.latest_verdict)}</span>` : ""}</td><td><a href="#/site/${s.id}" aria-label="History of ${esc(bare(s.origin))}: graded ${s.audit_count} times">${s.audit_count}</a></td><td>${fmtDate(s.latest_at)}</td></tr>`).join("")}
  </tbody></table></div>` : `<p>No sites yet. <a href="#/">Grade your first one</a>.</p>`}
  ${versusForm(sites) && `<h2>Put two next to each other</h2>${versusForm(sites)}`}
  <h2>${ai ? "Grade a site with your AI provider" : "Run only the automated checks"}</h2>
  <p>${ai ? "This uses the API key set up on this server, not a Claude plan." : `A quick check of things a program can measure, like speed, text size and broken links. No visitors and no opinions. For those, <a href="#/">go to the cafe</a>.`}</p>
  ${ai && cfg.originality !== "web-search" ? `<p class="notice"><b>Originality:</b> ${esc(cfg.originalityNote)}</p>` : ""}
  <form id="newAudit" novalidate style="max-width:760px">
    <label for="url">Website address</label>
    <div class="urlrow"><input id="url" type="url" inputmode="url" placeholder="https://example.com" required autocomplete="url"><button class="primary" id="go">${ai ? "Grade it" : "Run the checks"}</button></div>
    <p id="err" class="error" role="alert"></p>
    ${ai ? `<details><summary>Similar sites and things to try (optional)</summary>
      <label for="comps">Similar websites <span class="hint">one per line, up to 5</span></label>
      <textarea id="comps" placeholder="https://competitor-one.com"></textarea>
      <label for="tasks">Things the visitors should try <span class="hint">one per line</span></label>
      <textarea id="tasks" placeholder="Find out how much a 60-minute walk costs"></textarea>
    </details>` : ""}
  </form>`;
  wireVersus(main);
  $("#newAudit").onsubmit = async (e) => {
    e.preventDefault();
    const url = $("#url").value.trim();
    if (!url) { $("#err").textContent = "Enter a website address first."; $("#url").focus(); return; }
    $("#go").disabled = true;
    $("#err").textContent = "";
    try {
      const lines = (id) => ($(id)?.value ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
      const r = await api("/api/audits", { method: "POST", body: JSON.stringify({ url, competitorUrls: lines("#comps"), customTasks: lines("#tasks") }) });
      location.hash = `#/audit/${r.id}`;
    } catch (err) {
      $("#err").textContent = err.message;
      $("#go").disabled = false;
    }
  };
}

/** Grade a site again: with the visitors when they can be started from here, otherwise the way this server is set up. */
async function rerun(url) {
  const jobs = await api("/api/jobs/current").catch(() => ({}));
  if (jobs.enabled && jobs.installed) {
    await api("/api/jobs", { method: "POST", body: JSON.stringify({ kind: "audit", url }) });
    location.hash = "#/";
    return;
  }
  const n = await api("/api/audits", { method: "POST", body: JSON.stringify({ url }) });
  location.hash = `#/audit/${n.id}`;
}

// ---------------- audit (progress + report) ----------------
async function renderAudit(id) {
  const a = await api(`/api/audits/${id}`);
  if (a.status === "completed" && a.report) {
    a.prompts = await api(`/api/audits/${id}/prompts`).catch(() => null);
    const sites = await api("/api/sites").catch(() => []);
    showReport(main, a, { rerun, api, versus: versusForm(sites, a.id, a.siteId) });
    return wireVersus(main);
  }
  main.innerHTML = `<p><a href="#/sites">All graded sites</a></p><h1>Checking ${esc(bare(a.url))}</h1>
    <p id="state">${a.status === "failed" ? `<span class="error">Failed: ${esc(a.error)}</span>` : `<span class="spinner" aria-hidden="true"></span> <span id="stagetxt">Working…</span> <span class="muted small">This usually takes 2 to 8 minutes.</span>`} <a href="#/office/audit/${a.id}">Watch in the cafe</a></p>
    <div class="log" id="log" aria-live="polite" aria-label="Audit progress"></div>`;
  const logEl = $("#log");
  const add = (e) => {
    if (!e.message || e.done) return;
    const d = document.createElement("div");
    d.innerHTML = `${esc(e.message)}`;
    if (e.level === "error" || e.level === "warn") d.className = "error";
    logEl.appendChild(d);
    logEl.scrollTop = logEl.scrollHeight;
    const st = $("#stagetxt");
    if (st) st.textContent = e.message;
  };
  if (a.status === "failed") { a.log.forEach(add); return; }
  const es = new EventSource(`/api/audits/${id}/events`);
  es.onmessage = (m) => {
    const e = JSON.parse(m.data);
    add(e);
    if (e.done) {
      es.close();
      setTimeout(() => route(), 400);
    }
  };
  cleanup = () => es.close();
}

async function renderVersus(a, b) {
  const both = await Promise.all([a, b].map((id) => api(`/api/audits/${id}`)));
  if (both.some((x) => !x.report)) throw new Error("One of these hasn't been graded yet, so there's nothing to compare.");
  main.innerHTML = versusHtml(...both);
}

// ---------------- site history ----------------
async function renderSite(id) {
  const [s, jobs] = await Promise.all([api(`/api/sites/${id}`), api("/api/jobs/current").catch(() => ({}))]);
  const done = s.audits.filter((x) => x.status === "completed");
  main.innerHTML = `<p><a href="#/sites">All graded sites</a></p><h1>${esc(bare(s.origin))}</h1>
    <p>Graded ${s.audits.length} ${s.audits.length === 1 ? "time" : "times"}. Every run goes through the same steps${s.customTasks.length ? ` and your tasks (${esc(s.customTasks.join("; "))})` : ""}, so the scores can be compared. A change of ${NOISE} points or less can be chance.</p>
    <div class="row"><button class="primary" id="again">Grade it again</button><span id="aerr" class="error" role="alert"></span></div>
    <h2>Score history</h2>
    <div class="chart" id="chart" tabindex="0" role="region" aria-label="Score history">${done.length < 2 ? `<p class="muted">Grade this site at least twice to see a trend.</p>` : ""}</div>
    <h2 id="every" tabindex="-1">Every run</h2>
    <div class="tablewrap"><table><thead><tr><th>Date</th><th>Overall</th>${Object.values(PERSONA).map((p) => `<th>${p}</th>`).join("")}<th>Verdict</th><th>How</th><th>Status</th>${jobs.enabled ? `<th><span class="sr-only">Delete</span></th>` : ""}</tr></thead><tbody>
      ${[...s.audits].reverse().map((x, i, arr) => { const prev = arr.slice(i + 1).find((y) => y.status === "completed"); return `<tr><td class="date"><a href="#/audit/${esc(x.id)}">${fmtDate(x.created_at)}</a></td><td><b>${x.combined_score ?? "none"}</b> ${prev && x.combined_score != null ? delta(x.combined_score - prev.combined_score) : ""}</td>${Object.keys(PERSONA).map((p) => `<td>${x.persona_scores?.[p] ?? "none"}</td>`).join("")}<td>${x.final_verdict ? `<span class="verdict ${vclass(x.final_verdict)}">${esc(x.final_verdict)}</span>` : ""}</td><td class="small">${esc({ subagents: "Visitors", ai: "AI provider", heuristic: "Automated checks only" }[x.mode] ?? "")}</td><td class="small">${x.status === "failed" ? `<span class="error" title="${esc(x.error)}">failed</span>` : esc(x.status)}</td>${jobs.enabled ? `<td class="end">${/queued|running/.test(x.status) ? "" : removeButton("audit", x.id, `${bare(s.origin)} from ${fmtDate(x.created_at)}`)}</td>` : ""}</tr>`; }).join("")}
    </tbody></table></div>`;
  removable(main, api, async () => {
    if (s.audits.length < 2) { location.hash = "#/sites"; return; } // that was the last one, so the site is gone too
    await renderSite(id);
    $("#every").focus({ preventScroll: true });
  });
  $("#again").onclick = async () => {
    $("#again").disabled = true;
    try {
      await rerun(s.audits.at(-1).url);
    } catch (e) { $("#aerr").textContent = e.message; $("#again").disabled = false; }
  };
  if (done.length >= 2) drawChart($("#chart"), done);
}

function drawChart(el, audits) {
  const W = 900, H = 300, L = 40, R = 150, T = 16, B = 34;
  const series = [
    ["combined", "Overall", "var(--combined)", (x) => x.combined_score],
    ["inexperienced", "Inexperienced", "var(--s1)", (x) => x.persona_scores?.inexperienced],
    ["impatient", "Impatient", "var(--s2)", (x) => x.persona_scores?.impatient],
    ["skeptical", "Skeptical", "var(--s3)", (x) => x.persona_scores?.skeptical],
  ];
  const n = audits.length;
  const xs = (i) => L + (n === 1 ? 0 : (i * (W - L - R)) / (n - 1));
  const ys = (v) => T + (1 - v / 100) * (H - T - B);
  const grid = [0, 25, 50, 75, 100].map((v) => `<line x1="${L}" x2="${W - R}" y1="${ys(v)}" y2="${ys(v)}"/><text x="${L - 8}" y="${ys(v) + 4}" text-anchor="end">${v}</text>`).join("");
  // end-of-line labels, nudged apart so equal values don't collide
  const ends = series.map(([k, label, , get]) => {
    const pts = audits.map((a, i) => [xs(i), get(a)]).filter((p) => p[1] != null);
    return pts.length ? { k, label, x: pts.at(-1)[0], v: pts.at(-1)[1], y: ys(pts.at(-1)[1]) + 4 } : null;
  }).filter(Boolean).sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 15) ends[i].y = ends[i - 1].y + 15;
  const labels = ends.map((e) => `<text x="${e.x + 10}" y="${e.y}" style="fill:var(--text)">${e.label} ${e.v}</text>`).join("");
  const lines = series.map(([k, label, color, get]) => {
    const pts = audits.map((a, i) => [xs(i), get(a)]).filter((p) => p[1] != null);
    if (!pts.length) return "";
    return `<polyline fill="none" stroke="${color}" stroke-width="${k === "combined" ? 3 : 2}" ${k === "combined" ? 'stroke-dasharray="6 4"' : ""} stroke-linejoin="round" stroke-linecap="round" points="${pts.map((p) => `${p[0]},${ys(p[1])}`).join(" ")}"/>
      ${pts.map((p) => `<circle cx="${p[0]}" cy="${ys(p[1])}" r="4" fill="${color}" stroke="var(--surface)" stroke-width="2"/>`).join("")}`;
  }).join("") + labels;
  const xl = audits.map((a, i) => `<text x="${xs(i)}" y="${H - 10}" text-anchor="middle">${esc(new Date(a.created_at).toLocaleDateString(undefined, { month: "short", day: "numeric" }))}</text>`).join("");
  el.style.position = "relative";
  el.innerHTML = `<div class="legend">${series.map(([, l, c], i) => `<span><i style="background:${c}${i === 0 ? ";height:3px" : ""}"></i>${l}</span>`).join("")}</div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Scores over ${n} runs; see the table below for exact values"><g class="grid">${grid}</g>${lines}${xl}<line id="xh" y1="${T}" y2="${H - B}" stroke="var(--border)" stroke-width="1" visibility="hidden"/><rect id="hit" x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent"/></svg><div class="tip" hidden></div>`;
  const svg = $("svg", el), tip = $(".tip", el), xh = $("#xh", el);
  $("#hit", el).addEventListener("mousemove", (e) => {
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const loc = pt.matrixTransform(svg.getScreenCTM().inverse());
    const i = Math.max(0, Math.min(n - 1, Math.round(((loc.x - L) / (W - L - R)) * (n - 1))));
    const a = audits[i];
    xh.setAttribute("x1", xs(i)); xh.setAttribute("x2", xs(i)); xh.setAttribute("visibility", "visible");
    tip.hidden = false;
    tip.innerHTML = `<b>${esc(fmtDate(a.created_at))}</b><br>${series.map(([, l, , g]) => `${l}: <b>${g(a) ?? "none"}</b>`).join("<br>")}<br><span class="muted">${esc(a.final_verdict || "")}</span>`;
    const r = el.getBoundingClientRect();
    tip.style.left = `${Math.min(e.clientX - r.left + 14, r.width - 180)}px`;
    tip.style.top = `${e.clientY - r.top + 10}px`;
  });
  $("#hit", el).addEventListener("mouseleave", () => { tip.hidden = true; xh.setAttribute("visibility", "hidden"); });
}

route();
