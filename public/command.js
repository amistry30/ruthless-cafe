// The controls around the cafe: start a run, read what came out of it, ask about it.
import { fixForm } from "./fix.js";
import { payWith } from "./pay.js";
import { planButton, week, weekHtml } from "./plan.js";
import { esc, promptBlock, showSummary } from "./report.js";

const SAVED = "ruthless-idea-form", TAB = "ruthless-tab";
const lastTab = () => { try { const t = localStorage.getItem(TAB); return ["idea", "own"].includes(t) ? t : "audit"; } catch { return "audit"; } };
const load = () => { try { return JSON.parse(localStorage.getItem(SAVED)) ?? {}; } catch { return {}; } };

/** The form on the front page. `update` is called with the server's state every couple of seconds. */
export function command(el, api, state, paid, onKind = () => {}) {
  let kind = lastTab(), shown = "", way = state.pay;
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
    onKind(kind);
    el.innerHTML = `<div class="card">
      <div class="tabs" role="group" aria-label="What would you like?"><button data-kind="audit" aria-pressed="${kind === "audit"}">Grade a website</button><button data-kind="idea" aria-pressed="${kind === "idea"}">Brainstorm ideas</button><button data-kind="own" aria-pressed="${kind === "own"}">Judge my idea</button></div>
      <form novalidate>${kind === "audit" ? `
        <label for="o-url">Website address</label>
        <div class="urlrow"><input id="o-url" type="text" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://example.com"><button class="primary">Start</button></div>
        <details><summary>Give the visitors a task (optional)</summary><label for="o-tasks">One per line, up to 5</label><textarea id="o-tasks" placeholder="Find out how much delivery costs"></textarea></details>
        <p><label class="tick"><input type="checkbox" id="o-fresh"><span><b>Look for similar sites again</b><br><span class="hint">Otherwise a search from the last two weeks is reused, which saves usage.</span></span></label></p>` : `
        <fieldset><legend>${kind === "own" ? "What kind of idea?" : "What kind of ideas?"}</legend><label><input type="radio" name="goal" value="startup" ${f.goal === "passion" ? "" : "checked"}> A startup</label><label><input type="radio" name="goal" value="passion" ${f.goal === "passion" ? "checked" : ""}> A passion project</label></fieldset>
        ${kind === "own" ? `<label for="o-own">What's your idea?</label><textarea id="o-own" class="tall" data-max="1500" aria-describedby="o-own-n" placeholder="A page where parents on a youth soccer team swap snack and carpool turns, so the coach stops chasing people by text. $3 a month per team.">${esc(f.ownIdea)}</textarea><p class="count" id="o-own-n"></p>` : `<label for="o-interests">What are you interested in?</label><textarea id="o-interests" data-max="1500" aria-describedby="o-interests-n" placeholder="The behind-the-scenes work of running a youth soccer club. I refereed for two years.">${esc(f.interests)}</textarea><p class="count" id="o-interests-n"></p>`}
        <div class="pair"><div><label for="o-skills">What can you do? <span class="hint">optional</span></label><input id="o-skills" type="text" data-max="600" aria-describedby="o-skills-n" placeholder="Beginner Python, good with strangers" value="${esc(f.skills)}"><p class="count" id="o-skills-n"></p></div>
        <div><label for="o-time">How much time do you have? <span class="hint">optional</span></label><input id="o-time" type="text" placeholder="6 hours a week" value="${esc(f.time)}"></div></div>
        <label for="o-constraints">Anything else? <span class="hint">optional</span></label><textarea id="o-constraints" class="short" data-max="600" aria-describedby="o-constraints-n" placeholder="Under $200 to start. I know six local coaches. No social networks.">${esc(f.constraints)}</textarea><p class="count" id="o-constraints-n"></p>
        ${kind === "own" ? `<details><summary>What to include</summary><ul class="small"><li><b>Who it's for</b> and what goes wrong for them today.</li><li><b>What you'd make first</b>, and what it would cost them.</li><li><b>Anything you already know:</b> who you've asked, who has paid, what they use now.</li><li>Leave something out and the critic will notice. That's useful too.</li></ul></details>` : `<details><summary>How to get better ideas</summary><ul class="small"><li><b>Describe a problem you've watched happen</b>, with numbers if you have them: “the organizer spends four hours every Sunday fixing the schedule by text”.</li><li><b>Say who you can talk to this week.</b> An idea scores higher when you can reach the people it's for.</li><li><b>Want it to make money?</b> Say who should pay, roughly how much, and how soon.</li><li><b>Rule things out.</b> Four or five firm limits get rid of the ideas everybody gets.</li></ul></details>`}
        <p><button class="primary">Start</button></p>`}
        <p class="error" role="alert"></p>
        <p class="small muted" style="margin-bottom:0">${kind === "audit" ? "Usually takes 4 to 10 minutes" : kind === "own" ? "Your idea is judged next to three changed versions of it. Usually takes about 4 minutes" : "Usually takes about 5 minutes"}.</p>
      </form><div class="pay"></div></div>`;
    payWith(el.querySelector(".pay"), api, way, async () => { way = (await paid()).pay; });
    el.querySelectorAll("[data-kind]").forEach((b) => (b.onclick = () => { kind = b.dataset.kind; try { localStorage.setItem(TAB, kind); } catch { /* private window */ } draw(); el.querySelector(`[data-kind="${kind}"]`).focus(); }));
    el.querySelector("form").onsubmit = submit;
    el.querySelectorAll("[data-max]").forEach(counter);
  };
  const v = (id) => el.querySelector(id)?.value.trim() ?? "";
  async function submit(e) {
    e.preventDefault();
    let body;
    if (kind === "audit") {
      const url = v("#o-url");
      body = { kind, url: url && !/^https?:\/\//i.test(url) ? `https://${url}` : url, tasks: v("#o-tasks").split("\n").map((t) => t.trim()).filter(Boolean).slice(0, 5), fresh: el.querySelector("#o-fresh").checked };
    } else {
      Object.assign(f, { goal: el.querySelector("[name=goal]:checked").value, ...(kind === "own" ? { ownIdea: v("#o-own") } : { interests: v("#o-interests") }), skills: v("#o-skills"), time: v("#o-time"), constraints: v("#o-constraints") });
      try { localStorage.setItem(SAVED, JSON.stringify(f)); } catch { /* private window */ }
      const { interests, ownIdea, ...rest } = f;
      body = { kind: "idea", ...rest, ...(kind === "own" ? { ownIdea } : { interests }) };
    }
    const button = el.querySelector("form .primary"), error = el.querySelector(".error");
    button.disabled = true;
    error.textContent = "";
    try {
      update({ job: await api("/api/jobs", { method: "POST", body: JSON.stringify(body) }) });
    } catch (err) {
      error.textContent = err.message;
      button.disabled = false;
      el.querySelector({ audit: "#o-url", idea: "#o-interests", own: "#o-own" }[kind]).focus();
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
      if (job) kind = job.kind !== "idea" ? "audit" : kind === "audit" ? "idea" : kind;
      draw();
      el.querySelector(".error").textContent = job?.message ?? "";
    }
  }
  draw();
  if (state.job?.status === "running") update(state);
  return { update };
}

/** Says how much room is left once a box is nearly full. Cutting pasted text short without a word would be worse. */
function counter(box) {
  const max = Number(box.dataset.max), note = document.getElementById(box.getAttribute("aria-describedby"));
  const show = () => {
    const n = box.value.trim().length;
    note.textContent = n > max ? `${n - max} characters too many. The limit is ${max.toLocaleString("en")}.` : n > max * 0.8 ? `${max - n} characters left` : "";
    note.classList.toggle("over", n > max);
  };
  box.addEventListener("input", show);
  show();
}

// ---------------------------------------------------------------- results
/** Fills in the result. False when there's nothing to ask about. */
export async function resultFor(el, api, kind, id, jobs, ideaId) {
  if (kind === "idea") {
    const d = await api(`/api/runs/idea/${id}/result`);
    const here = jobs.enabled && jobs.installed;
    showIdeas(el, d, here);
    el.querySelectorAll("[data-change]").forEach((b) => (b.onclick = () => startFrom(d, b.closest("[data-idea]").dataset.idea)));
    if (here) testForms(el, api, id, d);
    if (ideaId) goTo(el.querySelector(`[data-idea="${CSS.escape(ideaId)}"]`));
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
function showIdeas(el, d, here) {
  const idea = Object.fromEntries(d.ideas.map((i) => [i.id, i]));
  const total = Object.fromEntries(d.verdict.ratings.map((r) => [r.idea_id, r.total]));
  const tests = (id) => (d.tests ?? []).filter((t) => t.ideaId === id);
  const prompt = Object.fromEntries((d.prompts ?? []).map((p) => [p.ideaId, p.prompt]));
  const votes = (id) => Object.entries(d.reactions).map(([p, list]) => ({ p, ...list.find((x) => x.idea_id === id) })).filter((x) => x.would_use);
  const rating = Object.fromEntries(d.verdict.ratings.map((r) => [r.idea_id, r]));
  const scores = (id) => { const now = tests(id).at(-1)?.scores ?? rating[id]?.scores ?? {}; return (d.criteria ?? []).filter((c) => now[c.id] != null).map((c) => `${esc(c.label)} ${now[c.id]}`).join(", "); };
  const change = (id) => `<p class="row">${here ? `<button data-change>Change this idea</button>` : ""}<a class="btn" href="/api/runs/idea/${esc(d.id)}/share/${esc(id)}" title="One file that opens in any browser.">Download to share</a></p><p class="hint">The file to share leaves out what you wrote about your tests and the rest of what you typed, but the idea itself can mention it. Read it before you send it.</p>`;
  const links = (sites) => sites.map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.name)}</a>`).join(", ");
  const reactions = (id) => votes(id).map((x) => `<li><b>${WHO[x.p]}: ${esc(x.would_use)}.</b> <span class="hand">${esc(x.reaction)}</span> ${esc(x.objection)}</li>`).join("");
  const picked = (p) => { const i = idea[p.idea_id]; const sites = (d.sites[p.idea_id] ?? []).filter((s) => s.observed?.reachable); return `<article class="card pick" data-idea="${esc(p.idea_id)}">
      <h3>${esc(i.title)} <span class="muted small total">${tests(p.idea_id).at(-1)?.total ?? total[p.idea_id]} out of 20</span></h3><p>${esc(i.pitch)}</p>
      <dl><dt>For</dt><dd>${esc(i.audience)}</dd><dt>Biggest risk</dt><dd>${esc(p.biggest_risk)}</dd><dt>Test it this week</dt><dd>${esc(p.test_this_week)}</dd><dt>It costs</dt><dd>${esc(p.test_cost)}</dd><dt>Keep going if</dt><dd>${esc(p.keep_going_if)}</dd><dt>Stop if</dt><dd>${esc(p.stop_if)}</dd>${scores(p.idea_id) ? `<dt>Scores out of 5</dt><dd class="marks">${scores(p.idea_id)}</dd>` : ""}</dl>
      <div class="tested">${tests(p.idea_id).map(testResult).join("")}</div><div class="testform"></div>
      <details><summary>Why it survived, reactions and what's already out there</summary>
        <p class="small">${esc(p.why)}</p><p class="small"><b>First version:</b> ${esc(i.first_version)}</p>
        <ul class="small">${reactions(p.idea_id)}</ul>
        ${sites.length ? `<p class="small"><b>Already out there:</b> ${links(sites)}</p>` : ""}
      </details>${promptBlock(prompt[p.idea_id], "Copy prompt to build this")}${change(p.idea_id)}</article>`; };
  const own = d.profile.ownIdea ? "I1" : null, ownPick = own && d.verdict.picks.find((p) => p.idea_id === own), ownCut = own && d.verdict.cut.find((c) => c.idea_id === own);
  const picks = d.verdict.picks.filter((p) => p.idea_id !== own), cuts = d.verdict.cut.filter((c) => c.idea_id !== own);
  const n = d.verdict.picks.length;
  // Their own idea is what they came for, so it's shown in full even when it was turned down
  const cutOwn = () => { const i = idea[own], sites = (d.sites[own] ?? []).filter((s) => s.observed?.reachable); return `<article class="card pick" data-idea="${own}" data-cut>
      <h3>${esc(i.title)} <span class="muted small total">${tests(own).at(-1)?.total ?? total[own]} out of 20</span></h3><p>${esc(ownCut.reason)}</p>
      <dl><dt>Nobody has checked</dt><dd>${esc(i.key_assumption)}</dd>${d.research[own] ? `<dt>What others leave open</dt><dd>${esc(d.research[own].gap)}</dd>` : ""}${sites.length ? `<dt>Already out there</dt><dd>${links(sites)}</dd>` : ""}<dt>Scores out of 5</dt><dd class="marks">${scores(own)}</dd></dl>
      <ul class="small">${reactions(own)}</ul>
      <div class="tested">${tests(own).map(testResult).join("")}</div><div class="testform"></div>${promptBlock(prompt[own], "Copy prompt anyway")}${change(own)}</article>`; };
  el.innerHTML = `<h2 tabindex="-1">${!own ? `Result: ${n} ${n === 1 ? "idea" : "ideas"} worth testing` : ownPick ? "Your idea is worth testing" : "Your idea didn't make it"}</h2>
    <p>${esc(d.verdict.bottom_line)}</p>
    <p class="notice small">These ideas have been criticized, not proven. The people reacting are simulated. Only a test with real people can show that anyone wants one.</p>
    ${ownPick ? picked(ownPick) : ownCut ? cutOwn() : ""}
    ${own ? (picks.length ? `<h2>${picks.length === 1 ? "A changed version" : "Changed versions"} worth testing</h2>` : `<p>None of the changed versions ${ownPick ? "did better" : "was worth testing either"}.</p>`) : ""}
    <div class="grid">${picks.map(picked).join("")}</div>
    ${d.prompts?.length ? `<details class="card" style="margin-top:14px"><summary>How to use a prompt</summary><p>Each prompt tells Claude Code about the idea, your skills, the risks and the test. It gets you ready for the test first, then builds the first version once you say so.</p>
      <ol><li>Open the Terminal and paste this. It makes an empty folder and starts Claude Code in it:<pre class="prompt">mkdir -p ~/my-idea && cd ~/my-idea && claude</pre></li><li>Press <b>Copy prompt to build this</b> under the idea you like, then paste it into Claude Code.</li></ol>
      <p class="small muted">Building uses your Claude plan like any other Claude Code session.</p></details>` : ""}
    <p id="copystatus" class="sr-only" aria-live="polite"></p>
    ${cuts.length ? `<details class="card" style="margin-top:14px"><summary>${own ? (cuts.length === 1 ? "The changed version that was cut" : `The ${cuts.length} changed versions that were cut`) : `The ${cuts.length} that were cut`}, and why</summary><ul class="small">${cuts.map((c) => `<li data-idea="${esc(c.idea_id)}"><b>${esc(idea[c.idea_id]?.title)}</b> (${total[c.idea_id]}/20): ${esc(c.reason)}${promptBlock(prompt[c.idea_id], "Copy prompt anyway")}</li>`).join("")}</ul></details>` : ""}`;
}

/** Opens the form with this idea in it, to edit and have judged as their own. Nothing runs until they press Start. */
function startFrom(d, id) {
  const i = d.ideas.find((x) => x.id === id), p = d.profile;
  const said = id === "I1" && p.ownIdea ? p.ownIdea : `${i.title}. ${i.pitch}\n\nFor: ${i.audience}\n\nFirst version: ${i.first_version}`;
  try {
    localStorage.setItem(SAVED, JSON.stringify({ ...load(), goal: p.goal, ownIdea: said, skills: p.skills ?? "", time: p.time ?? "", constraints: p.constraints ?? "" }));
    localStorage.setItem(TAB, "own");
  } catch { /* private window: the form just opens empty */ }
  location.hash = "#/";
}

const DECISION = { "keep-going": "Keep going", "change-it": "Change it", stop: "Stop" };
const testResult = (t) => `<div class="retested" tabindex="-1"><p><b>After your test: ${esc(DECISION[t.decision])}.</b> ${t.total === t.before ? `Still ${t.total} out of 20.` : `From ${t.before} to ${t.total} out of 20.`}</p><p>${esc(t.why)}</p>
  ${t.changes.length ? `<ul class="small">${t.changes.map((c) => `<li><b>${esc(c.label)} went ${c.to > c.from ? "up" : "down"} from ${c.from} to ${c.to}.</b> ${esc(c.because)}</li>`).join("")}</ul>` : ""}<p><b>Next:</b> ${esc(t.next)}</p>
  <details><summary>What you told the critic on ${esc(new Date(t.at).toLocaleDateString([], { month: "short", day: "numeric" }))}</summary><p class="small said">${esc(t.happened)}</p></details></div>`;

/** For a link to one idea: its week if there's one going, otherwise the idea itself. */
function goTo(card) {
  if (!card) return;
  const h = card.querySelector(".week h4") ?? card.querySelector("h3, b");
  card.closest("details")?.setAttribute("open", "");
  h.tabIndex = -1;
  h.scrollIntoView();
  h.focus({ preventScroll: true });
}

/** Under each idea: plan a week to test it, then say how that went, and only that idea is judged again. */
function testForms(el, api, id, d) {
  for (const card of el.querySelectorAll(".pick")) follow(card);

  function follow(card) {
    const ideaId = card.dataset.idea, slot = card.querySelector(".testform"), box = `t-${ideaId}`;
    const last = (d.tests ?? []).filter((t) => t.ideaId === ideaId).at(-1), plan = (d.plans ?? []).find((p) => p.ideaId === ideaId);
    const canPlan = last ? last.decision !== "stop" : !card.hasAttribute("data-cut");
    const form = `<form novalidate>
      <label for="${box}">${plan ? "Anything else the critic should know?" : "What happened?"}</label><textarea id="${box}" class="${plan ? "short" : ""}" data-max="3000" aria-describedby="${box}-n"${plan ? "" : ` placeholder="I messaged 12 organizers. 7 replied, and 3 paid $20 for next month."`}></textarea><p class="count" id="${box}-n"></p>
      <p class="hint">${plan ? "Put any other numbers your steps asked for here, because missing ones count against the idea. The critic also reads your sheet, without the names in the name boxes." : "Count what people did, not what they said they'd do."} The score can go down too. This takes a few seconds and uses far less than a new brainstorm.</p><button class="primary">Judge it again</button><p class="error" role="alert"></p><p class="sr-only" role="status"></p></form>`;
    slot.innerHTML = plan ? `${weekHtml(plan)}${form}`
      : `${canPlan ? planButton(!!last) : ""}<details><summary>${last ? "Tested it again?" : card.hasAttribute("data-cut") ? "Know something the critic doesn't?" : "Tried the test?"} Get a new score</summary>${form}</details>`;
    const saved = week(slot, api, id, ideaId, plan, (p) => {
      d.plans = [...(d.plans ?? []).filter((x) => x.ideaId !== ideaId), p];
      follow(card);
      slot.querySelector(".week h4").focus();
    });
    const input = slot.querySelector("textarea[data-max='3000']"), f = input.closest("form"), button = f.querySelector("button"), error = f.querySelector(".error"), status = f.querySelector("[role=status]");
    counter(input);
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (button.disabled) return;
      button.disabled = true;
      error.textContent = "";
      button.textContent = status.textContent = "The critic is reading…";
      try {
        await saved();
        const t = await api(`/api/runs/idea/${id}/tests`, { method: "POST", body: JSON.stringify({ ideaId, happened: input.value }) });
        card.querySelector(".tested").insertAdjacentHTML("beforeend", testResult(t));
        card.querySelector(".total").textContent = `${t.total} out of 20`;
        const marks = card.querySelector(".marks");
        if (marks) marks.textContent = d.criteria.map((c) => `${c.label} ${t.scores[c.id]}`).join(", ");
        d.tests = [...(d.tests ?? []), t];
        d.plans = (d.plans ?? []).filter((p) => p.ideaId !== ideaId);
        follow(card);
        return card.querySelector(".tested").lastElementChild.focus();
      } catch (err) {
        error.textContent = err.message;
      }
      button.disabled = false;
      button.textContent = "Judge it again";
      status.textContent = "";
    };
  }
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
