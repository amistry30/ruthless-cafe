// The controls around the cafe: start a run, read what came out of it, ask about it.
import { fixForm } from "./fix.js";
import { payWith } from "./pay.js";
import { esc, promptBlock, showSummary } from "./report.js";

const SAVED = "ruthless-idea-form";
const load = () => { try { return JSON.parse(localStorage.getItem(SAVED)) ?? {}; } catch { return {}; } };

/** The form on the front page. `update` is called with the server's state every couple of seconds. */
export function command(el, api, state, paid) {
  let kind = "audit", shown = "", way = state.pay;
  if (!state.enabled) {
    el.innerHTML = `<p class="notice">The visitors can only be started from the computer Ruthless runs on. You can still <a href="#/sites">read past grades</a>.</p>`;
    return { update() {} };
  }
  if (!state.installed) {
    el.innerHTML = `<p class="notice"><b>Claude Code isn't installed on this computer.</b> The visitors run on it, using your Claude plan or your own API key. <a href="https://claude.com/claude-code">Install it</a>, sign in once by typing <code>claude</code> in Terminal, then reload this page.</p>`;
    return { update() {} };
  }
  const f = load();
  const draw = () => {
    el.innerHTML = `<div class="card">
      <div class="tabs" role="group" aria-label="What would you like?"><button data-kind="audit" aria-pressed="${kind === "audit"}">Grade a website</button><button data-kind="idea" aria-pressed="${kind === "idea"}">Brainstorm ideas</button></div>
      <form novalidate>${kind === "audit" ? `
        <label for="o-url">Website address</label>
        <div class="urlrow"><input id="o-url" type="text" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://example.com"><button class="primary">Start</button></div>
        <details><summary>Give the visitors a task (optional)</summary><label for="o-tasks">One per line, up to 5</label><textarea id="o-tasks" placeholder="Find out how much delivery costs"></textarea></details>
        <p><label class="tick"><input type="checkbox" id="o-fresh"><span><b>Look for similar sites again</b><br><span class="hint">Otherwise a search from the last two weeks is reused, which saves usage.</span></span></label></p>` : `
        <fieldset><legend>What kind of ideas?</legend><label><input type="radio" name="goal" value="startup" ${f.goal === "passion" ? "" : "checked"}> A startup</label><label><input type="radio" name="goal" value="passion" ${f.goal === "passion" ? "checked" : ""}> A passion project</label></fieldset>
        <label for="o-interests">What are you interested in?</label><textarea id="o-interests" placeholder="The more specific, the better the ideas">${esc(f.interests)}</textarea>
        <div class="pair"><div><label for="o-skills">What can you do? <span class="hint">optional</span></label><input id="o-skills" type="text" value="${esc(f.skills)}"></div>
        <div><label for="o-time">How much time do you have? <span class="hint">optional</span></label><input id="o-time" type="text" placeholder="6 hours a week" value="${esc(f.time)}"></div></div>
        <label for="o-constraints">Anything else? <span class="hint">budget, who you can reach, things to avoid; optional</span></label><input id="o-constraints" type="text" value="${esc(f.constraints)}">
        <p><button class="primary">Start</button></p>`}
        <p class="error" role="alert"></p>
        <p class="small muted" style="margin-bottom:0">${kind === "audit" ? "Usually takes 4 to 10 minutes" : "Usually takes about 5 minutes"}.</p>
      </form><div class="pay"></div></div>`;
    payWith(el.querySelector(".pay"), api, way, async () => { way = (await paid()).pay; });
    el.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { kind = b.dataset.kind; draw(); el.querySelector(`[data-kind="${kind}"]`).focus(); }));
    el.querySelector("form").onsubmit = submit;
  };
  const v = (id) => el.querySelector(id)?.value.trim() ?? "";
  async function submit(e) {
    e.preventDefault();
    let body;
    if (kind === "audit") {
      const url = v("#o-url");
      body = { kind, url: url && !/^https?:\/\//i.test(url) ? `https://${url}` : url, tasks: v("#o-tasks").split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 5), fresh: el.querySelector("#o-fresh").checked };
    } else {
      Object.assign(f, { goal: el.querySelector("[name=goal]:checked").value, interests: v("#o-interests"), skills: v("#o-skills"), time: v("#o-time"), constraints: v("#o-constraints") });
      try { localStorage.setItem(SAVED, JSON.stringify(f)); } catch { /* private window */ }
      body = { kind, ...f };
    }
    const button = el.querySelector("form .primary"), error = el.querySelector(".error");
    button.disabled = true;
    error.textContent = "";
    try {
      update({ job: await api("/api/jobs", { method: "POST", body: JSON.stringify(body) }) });
    } catch (err) {
      error.textContent = err.message;
      button.disabled = false;
      el.querySelector(kind === "audit" ? "#o-url" : "#o-interests").focus();
    }
  }
  function update({ job }) {
    const next = job ? `${job.id}${job.status}` : "";
    if (next === shown) return;
    const waiting = shown.endsWith("running");
    shown = next;
    if (job?.status === "running") {
      el.innerHTML = `<div class="card"><p role="status" tabindex="-1"><span class="spinner" aria-hidden="true"></span> <b>Opening the cafe…</b> ${esc(job.kind !== "idea" ? job.title : "They're reading what you wrote.")}</p><button>Stop</button></div>`;
      el.querySelector("[role=status]").focus({ preventScroll: true });
      el.querySelector("button").onclick = (e) => { e.target.disabled = true; api(`/api/jobs/${job.id}/stop`, { method: "POST" }).catch(() => {}); };
    } else if (waiting) {
      if (job) kind = job.kind === "idea" ? "idea" : "audit";
      draw();
      el.querySelector(".error").textContent = job?.message ?? "";
    }
  }
  draw();
  if (state.job?.status === "running") update(state);
  return { update };
}

// ---------------------------------------------------------------- results
/** Fills in the result. False when there's nothing to ask about. */
export async function resultFor(el, api, kind, id, jobs) {
  if (kind === "idea") {
    showIdeas(el, await api(`/api/runs/idea/${id}/result`));
    return true;
  }
  const a = await api(`/api/audits/${id}`);
  if (!a.report) return false;
  a.prompts = await api(`/api/audits/${id}/prompts`).catch(() => null);
  const rerun = async (url) => { await api("/api/jobs", { method: "POST", body: JSON.stringify({ kind: "audit", url }) }); location.hash = "#/"; };
  const recheck = async () => { await api("/api/jobs", { method: "POST", body: JSON.stringify({ kind: "recheck", auditId: id }) }); location.hash = "#/"; };
  const here = jobs.enabled && jobs.installed;
  showSummary(el, a, { rerun: here ? rerun : null, recheck: here && a.report.findings.length ? recheck : null });
  if (here && a.report.findings.length) fixForm(el.querySelector(".fixhere"), api, id, jobs.canPick);
  return true;
}

const WHO = { inexperienced: "Inexperienced", impatient: "Impatient", skeptical: "Skeptical" };
const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : "#");
function showIdeas(el, d) {
  const idea = Object.fromEntries(d.ideas.map((i) => [i.id, i]));
  const total = Object.fromEntries(d.verdict.ratings.map((r) => [r.idea_id, r.total]));
  const prompt = Object.fromEntries((d.prompts ?? []).map((p) => [p.ideaId, p.prompt]));
  const votes = (id) => Object.entries(d.reactions).map(([p, list]) => ({ p, ...list.find((x) => x.idea_id === id) })).filter((x) => x.would_use);
  el.innerHTML = `<h2 tabindex="-1">Result: ${d.verdict.picks.length} ${d.verdict.picks.length === 1 ? "idea" : "ideas"} worth testing</h2>
    <p>${esc(d.verdict.bottom_line)}</p>
    <p class="notice small">These ideas have been criticized, not proven. The people reacting are simulated. Only a test with real people can show that anyone wants one.</p>
    <div class="grid">${d.verdict.picks.map((p) => { const i = idea[p.idea_id]; const sites = (d.sites[p.idea_id] ?? []).filter((s) => s.observed?.reachable); return `<article class="card pick">
      <h3>${esc(i.title)} <span class="muted small">${total[p.idea_id]} out of 20</span></h3><p>${esc(i.pitch)}</p>
      <dl><dt>For</dt><dd>${esc(i.audience)}</dd><dt>Biggest risk</dt><dd>${esc(p.biggest_risk)}</dd><dt>Test it this week</dt><dd>${esc(p.test_this_week)}</dd><dt>It costs</dt><dd>${esc(p.test_cost)}</dd><dt>Keep going if</dt><dd>${esc(p.keep_going_if)}</dd><dt>Stop if</dt><dd>${esc(p.stop_if)}</dd></dl>
      <details><summary>Why it survived, reactions and what's already out there</summary>
        <p class="small">${esc(p.why)}</p><p class="small"><b>First version:</b> ${esc(i.first_version)}</p>
        <ul class="small">${votes(p.idea_id).map((x) => `<li><b>${WHO[x.p]}: ${esc(x.would_use)}.</b> <span class="hand">${esc(x.reaction)}</span> ${esc(x.objection)}</li>`).join("")}</ul>
        ${sites.length ? `<p class="small"><b>Already out there:</b> ${sites.map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>`).join(", ")}</p>` : ""}
      </details>${promptBlock(prompt[p.idea_id], "Copy prompt to build this")}</article>`; }).join("")}</div>
    ${d.prompts?.length ? `<details class="card" style="margin-top:14px"><summary>How to use a prompt</summary><p>Each prompt tells Claude Code about the idea, your skills, the risks and the test. It gets you ready for the test first, then builds the first version once you say so.</p>
      <ol><li>Open the Terminal and paste this. It makes an empty folder and starts Claude Code in it:<pre class="prompt">mkdir -p ~/my-idea && cd ~/my-idea && claude</pre></li><li>Press <b>Copy prompt to build this</b> under the idea you like, then paste it into Claude Code.</li></ol>
      <p class="small muted">Building uses your Claude plan like any other Claude Code session.</p></details>` : ""}
    <p id="copystatus" class="sr-only" aria-live="polite"></p>
    <details class="card" style="margin-top:14px"><summary>The ${d.verdict.cut.length} that were cut, and why</summary><ul class="small">${d.verdict.cut.map((c) => `<li><b>${esc(idea[c.idea_id]?.title)}</b> (${total[c.idea_id]}/20): ${esc(c.reason)}${promptBlock(prompt[c.idea_id], "Copy prompt anyway")}</li>`).join("")}</ul></details>`;
}

// ---------------------------------------------------------------- questions
export function answerBox(el, kind, id, past, after) {
  const pair = (x) => `<p class="q">${esc(x.q)}</p><p class="a">${esc(x.a)}</p>`;
  el.innerHTML = `<div class="card"><h2>Ask the critic</h2><div class="talk">${past.map(pair).join("")}</div>
    <form><label for="o-q">Ask about this result</label><div class="urlrow"><input id="o-q" type="text" maxlength="1000" placeholder="${kind === "audit" ? "Which problem should I fix first?" : "How would I find ten people to test this with?"}"><button class="primary">Send</button></div><p class="error" role="alert"></p><p class="sr-only" role="status"></p></form></div>`;
  const talk = el.querySelector(".talk"), input = el.querySelector("input"), button = el.querySelector("button"), error = el.querySelector(".error"), status = el.querySelector("[role=status]");
  el.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const q = input.value.trim();
    if (!q || button.disabled) return;
    button.disabled = true;
    error.textContent = "";
    status.textContent = "Thinking";
    const box = document.createElement("div");
    box.innerHTML = pair({ q, a: "Thinking…" });
    talk.append(box);
    const a = box.querySelector(".a");
    let said = "", finished = false;
    try {
      const res = await fetch(`/api/runs/${kind}/${id}/ask`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ question: q }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      const read = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      for (let part; !(part = await read.read()).done; ) {
        buf += part.value;
        const lines = buf.split("\n");
        buf = lines.pop();
        for (const m of lines.filter(Boolean).map((l) => JSON.parse(l))) {
          if (m.error) throw new Error(m.error);
          if (m.text) a.textContent = said += m.text;
          if (m.done) { a.textContent = m.done; finished = true; }
        }
      }
      if (!finished) throw new Error("The answer was cut off. Try again.");
      status.textContent = a.textContent;
      input.value = "";
    } catch (err) {
      box.remove();
      status.textContent = "";
      error.textContent = err.message;
    }
    button.disabled = false;
    after();
  };
}
