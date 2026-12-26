// The cafe: the agents as pixel characters. (Its code and addresses still say "office", from before it was a cafe.)
// Live and replay both work the same way: recorded events
// go through one reducer (`apply`) and the canvas draws whatever state comes out. Bubbles, faces and
// scores come only from those events; walking and idling are decoration.
import { removable, removeButton } from "./remove.js";
import { fill, fillButton, filled } from "./fullscreen.js";
import { answerBox, command, resultFor } from "./command.js";
import { showRecheck } from "./recheck.js";
import { showFix } from "./fix.js";
import { esc, fmtDate } from "./report.js";
import { INK, LOOK, SPRITE, sprite } from "./sprites.js";

const VISITORS = ["inexperienced", "impatient", "skeptical"];
const RW = 264, RH = 176, S = 6; // room size in art pixels, and how finely it's drawn
const OX = 12; // positions are measured from here, so there's a margin for shelves on both sides
const DESK = { inexperienced: 42, impatient: 120, skeptical: 198 }; // the middle of each visitor's table
const SEAT = 26; // how far left of that they sit, with their screen on the right
const COUNTER = { x: 80, y: 62, w: 98 };
const SPOT = {
  researcher: { x: 214, y: 84 }, critic: { x: 96, y: 70 }, generator: { x: 34, y: 84 }, fixer: { x: 34, y: 84 },
  ...Object.fromEntries(VISITORS.map((v) => [v, { x: DESK[v] - SEAT, y: 131 }])),
};
const QUEUE = { inexperienced: { x: 124, y: 91 }, impatient: { x: 144, y: 91 }, skeptical: { x: 164, y: 91 } };
const DOOR = { x: 264, y: 97 };
const HALL = 97;
const FONT = 'Alegreya, "Gill Sans", sans-serif';
const PEN = '"Caveat Brush", cursive';
const HAND = '6.1px "Patrick Hand"';
const PACE = { start: 800, note: 450, enter: 700, look: 350, act: 1800, leave: 900, visit: 1100, report: 1600, score: 1700, idea: 900, crowd: 700, vote: 450, edit: 900, cut: 700, pick: 1300, verdict: 3000, end: 0 };
const MOOD_WORD = { happy: "Confident", confused: "Confused", annoyed: "Fed up", blocked: "Stopped", neutral: "Working" };

// ---------------------------------------------------------------- what the events mean
export const crew = (kind) => (kind === "fix" ? ["fixer"] : kind === "recheck" ? ["skeptical"] : kind === "idea" ? ["generator", "researcher", ...VISITORS, "critic"] : [...VISITORS, "researcher", "critic"]);
export function initial(kind) {
  return { kind, agents: Object.fromEntries(crew(kind).map((id) => [id, { on: false, place: "door", mood: "neutral" }])), pins: [], cards: [], files: [], board: null, news: "", ended: null };
}
export function apply(s, e) {
  const a = s.agents[e.agent];
  if (a && !VISITORS.includes(e.agent)) s.floor = e.agent; // who has the floor at the back of the room
  if (/^(cut|pick|verdict)$/.test(e.type)) s.closing = true;
  if (a) {
    if (e.type !== "look" && (e.text || e.action)) { a.text = e.text; a.action = e.action; a.said = (a.said || 0) + 1; }
    if (e.mood) a.mood = e.mood;
    if (e.shot) a.shot = e.shot;
    if (e.type !== "leave") { a.on = true; if (a.place === "door") a.place = "work"; }
  }
  const card = s.cards.find((c) => c.id === e.ideaId);
  switch (e.type) {
    case "start": case "note": s.news = e.action || s.news; break;
    case "enter": a.place = "work"; break;
    case "leave": a.ok = e.ok; if (e.ok === false) a.place = "door"; break;
    case "visit": s.pins.push({ shot: e.shot, ok: e.ok }); a.mood = e.ok ? "happy" : "annoyed"; break;
    case "score": a.score = e.score; a.place = "critic"; a.mood = "neutral"; break;
    case "idea": s.cards.push({ id: e.ideaId, title: e.action, votes: {} }); break;
    case "crowd": if (card) card.crowded = e.ok === false; break;
    case "vote": if (card) card.votes[e.agent] = e.vote; a.vote = { id: e.ideaId, vote: e.vote, title: card?.title }; break;
    case "pick": if (card) card.fate = "pick"; break;
    case "cut": if (card) card.fate = "cut"; break;
    case "edit": if (!s.files.includes(e.file)) s.files.push(e.file); break;
    case "verdict": s.board = { score: e.score, text: e.action }; s.gavel = true; break;
    case "end": s.ended = e.ok === false ? "failed" : "done"; s.news = e.action || s.news; break;
  }
  return s;
}
/** The recorded wording, as a person would say it: "Clicked X, now on shop.com/cart". */
const plain = (t) => String(t ?? "").replace(/\babout:blank\b/g, "an empty page").replace(/https?:\/\/(www\.)?([^\s"]+)/g, (_, w, u) => u.replace(/\/$/, "")).replace(/\s*→ now on /g, ", now on ").replace(/\s*→\s*/g, ", ").replace(/ — /g, ": ");
export const stateAt = (kind, events, n) => events.slice(0, n).reduce(apply, initial(kind));

// ---------------------------------------------------------------- page
/** The badge in the header: how much of the person's Claude plan is used, as Claude Code last reported it. */
async function showUsage(api) {
  const j = await api("/api/jobs/current").catch(() => ({ enabled: false }));
  const el = document.querySelector("#provider"), p = (n) => `${Math.round(n * 100)}%`;
  if (el) el.textContent = !j.enabled ? "Watching only" : j.pay?.with === "key" ? "Paid with your API key" : j.usage?.fiveHour != null ? `Claude usage: ${p(j.usage.fiveHour)} of 5-hour limit${j.usage.week != null ? `, ${p(j.usage.week)} of weekly` : ""}` : "Uses your Claude plan";
  return j;
}

const SHOWN = 20; // past runs on the front page before "Show older"
export async function renderOffice({ main, api, openShot, ready, replay, ideaId }, kind, id) {
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let closed = false, timer, es, raf, unwatch;
  const cleanup = () => { closed = true; clearTimeout(timer); clearInterval(timer); es?.close(); cancelAnimationFrame(raf); unwatch?.(); };

  if (!id) {
    const runs = await api("/api/runs?all=1");
    const open = (r) => location.replace(`#/office/${r.kind}/${r.id}`);
    const jobs = await showUsage(api);
    const live = runs.find((r) => r.status === "running");
    if (live) { open(live); return cleanup; }
    main.innerHTML = `<div class="front"><div><div class="pitch"></div><div class="command"></div></div>
      <div><div class="stage"><canvas width="${RW * S}" height="${RH * S}" role="img" aria-label="A pixel-art cafe. The visitors are walking around, waiting for a website."></canvas>${fillButton() ? `<div class="controls">${fillButton()}</div>` : ""}</div><div class="scribble"><svg viewBox="0 0 62 46" fill="none" stroke="#c42d1c" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M58 38C36 42 16 32 9 7M2 17 9 5l11 8"/></svg><p>They're bored. Give them a website or an idea to criticize.</p></div></div></div>
      ${runs.filter((r) => r.testing).slice(0, 3).map((r) => `<p class="notice"><b>You're testing “${esc(r.testing.title)}”.</b> ${r.testing.day > 7 ? "The week is up. How did it go?" : `Day ${r.testing.day} of 7.`}${r.testing.asked ? ` ${r.testing.asked} ${r.testing.asked === 1 ? "person" : "people"} on your sheet so far.` : ""} <a href="#/office/idea/${r.id}/${esc(r.testing.ideaId)}">Open your week</a></p>`).join("")}<h2 id="past" tabindex="-1">Past runs</h2><p class="sr-only" id="gone" role="status"></p>${runs.length ? `<div class="tablewrap"><table><thead><tr><th>What</th><th>When</th><th>Result</th>${jobs.enabled ? `<th><span class="sr-only">Delete</span></th>` : ""}</tr></thead><tbody>${runs.map((r, n) => `<tr${n >= SHOWN ? " hidden" : ""}><td><a href="#/office/${r.kind}/${r.id}">${esc(r.title.replace(/^https?:\/\/(www\.)?|\/$/g, ""))}</a></td><td class="date">${fmtDate(r.createdAt)}</td><td>${r.status === "failed" ? "Didn't finish" : r.score != null ? `<b>${r.score}</b> out of 100` : r.own ? `${r.own.picked ? "Worth testing" : "Cut"}, <b>${r.own.total}</b> out of 20` : r.kind === "idea" && r.status === "completed" ? (r.best ? `Best: ${esc(r.best.title)}, <b>${r.best.total}</b> out of 20` : "No idea was good enough") : "Finished"}</td>${jobs.enabled ? `<td class="end">${removeButton(r.kind, r.id, `${r.title.replace(/^https?:\/\/(www\.)?|\/$/g, "")} from ${fmtDate(r.createdAt)}`)}</td>` : ""}</tr>`).join("")}</tbody></table></div>${runs.length > SHOWN ? `<p><button id="older">Show ${runs.length - SHOWN} older</button></p>` : ""}` : `<p class="muted">Nothing yet. Your first run will appear here.</p>`}`;
    const older = main.querySelector("#older");
    if (older) older.onclick = () => {
      const rest = [...main.querySelectorAll("tbody tr[hidden]")];
      for (const tr of rest) tr.hidden = false;
      older.parentElement.remove();
      rest[0].querySelector("a").focus();
    };
    removable(main, api, (b) => {
      const table = b.closest(".tablewrap");
      b.closest("tr").remove();
      if (!table.querySelector("tbody tr")) table.outerHTML = `<p class="muted">Nothing here any more.</p>`;
      main.querySelector("#gone").textContent = `Deleted ${b.dataset.name}.`;
      main.querySelector("#past").focus({ preventScroll: true });
    });
    const pitch = (what) => { main.querySelector(".pitch").innerHTML = what === "own" ? `<h1>Find out what's wrong with your idea</h1><p>Three hard-to-please visitors react to it, a researcher checks who already does it, and a critic gives it a score. Better now than after you've built it.</p>` : what === "idea" ? `<h1>Find an idea worth trying</h1><p>The cafe comes up with eight, checks what already exists, and lets three hard-to-please visitors pick them apart. The ones left standing come with a cheap test.</p>` : `<h1>Find out what's wrong with your website</h1><p>Three hard-to-please visitors try it, then tell you where they got lost, what got on their nerves and what to fix first.</p>`; };
    pitch("audit");
    const panel = command(main.querySelector(".command"), api, jobs, () => showUsage(api), pitch);
    const view = stage(main.querySelector("canvas"), { calm, idle: true, image: () => null });
    view.set(initial("idle"));
    const bar = main.querySelector(".controls");
    if (bar) {
      const relabel = () => { bar.querySelector("button").textContent = filled() ? "Exit full screen" : "Full screen"; };
      bar.onclick = (e) => { if (e.target.dataset.k === "full") fill(bar.parentElement); };
      document.addEventListener("fullscreenchange", relabel);
      unwatch = () => document.removeEventListener("fullscreenchange", relabel);
    }
    const loop = (t) => { if (closed) return; view.draw(t); raf = requestAnimationFrame(loop); }; // when calm, draw does nothing until something changed
    raf = requestAnimationFrame(loop);
    if (jobs.job?.status !== "running") ready?.();
    timer = setInterval(async () => {
      const [now, state] = await Promise.all([api("/api/runs"), api("/api/jobs/current")]).catch(() => []);
      if (closed || !now) return;
      const next = now.find((r) => r.status === "running");
      if (next) open(next);
      else if (state.job?.status === "done" && state.job.id !== jobs.job?.id) open({ kind: state.job.kind, id: state.job.runId }); // over before we looked
      else panel.update(state);
    }, 1500);
    return cleanup;
  }

  const [run, jobs] = await Promise.all([api(`/api/runs/${kind}/${id}/scene`), showUsage(api)]);
  let mine = jobs.job?.runId === id && jobs.job.status === "running" ? jobs.job.id : null; // started from this page, so it can be stopped here
  const events = run.events;
  let live = run.status === "running";
  const people = crew(kind);
  // replay: a saved run shown on the public website, with its pictures in that folder and no result to load
  const fileUrl = (f) => (replay ? replay + encodeURIComponent(f) : kind === "idea" || kind === "recheck" ? `/files/${kind}/${id}/${encodeURIComponent(f)}` : `/files/${id}/${encodeURIComponent(f)}`);
  main.innerHTML = `<div class="officehead"><h1 class="runtitle">${esc(run.title.replace(/^https?:\/\/(www\.)?|\/$/g, ""))}</h1><p><a href="#/" class="again"${live ? " hidden" : ""}>Start something new</a></p></div>
    ${!events.length && !live ? `<p class="notice">No record of what the agents did in this run.</p>` : ""}
    <div class="stage"><canvas width="${RW * S}" height="${RH * S}" role="img" aria-label="Animation of the visitors and the critic at work in the cafe. Everything in it is also in the transcript."></canvas><div class="controls"></div></div>
    <p class="ready" role="status"></p>
    <section class="result" aria-label="Result"></section><section class="ask" aria-label="Questions"></section><p class="used small muted"></p>
    <div class="team">${people.map((p) => `<section class="card mate" style="--c:${LOOK[p].color}" data-mate="${p}" aria-label="${LOOK[p].name}"></section>`).join("")}</div>
    <section class="card transcript" aria-label="Transcript"><h2>Transcript</h2><p class="muted small">${fmtDate(run.createdAt)}. Everything the characters say was recorded from the AI playing them.${run.rebuilt ? " This run was saved before these recordings existed, so it's rebuilt from the report and the order between agents is approximate." : ""}</p><ol tabindex="0" aria-label="Everything that happened"></ol></section>`;
  const $ = (q) => main.querySelector(q);
  const list = $(".transcript ol"), controls = $(".controls");

  let resultIn = false;
  async function showResult(justFinished) {
    if (resultIn || closed || replay) return;
    resultIn = true;
    void showUsed(justFinished ? 15 : 0);
    const ok = await (kind === "fix" ? showFix($(".result"), api, id) : kind === "recheck" ? showRecheck($(".result"), api, id, { openShot, fileUrl }) : resultFor($(".result"), api, kind, id, jobs, ideaId)).catch((e) => { $(".result").innerHTML = `<p class="error">${esc(e.message)}</p>`; return false; });
    if (closed) return;
    if (ok && (kind === "audit" || kind === "idea") && jobs.enabled && jobs.installed) answerBox($(".ask"), kind, id, await api(`/api/runs/${kind}/${id}/chat`), () => showUsage(api));
    if (!ok || !justFinished) return;
    $(".ready").innerHTML = `${kind === "fix" ? "The fixer has finished. Nothing in your folder has changed yet." : "The visitors have finished."} <button class="primary">See the result</button>`;
    $(".ready button").onclick = toResult;
    drawControls();
  }
  function toResult() {
    const h = $(".result h2");
    h.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
    h.focus({ preventScroll: true });
    $(".ready").textContent = "";
  }
  /** Known a few seconds after the result, once the background program has closed. */
  async function showUsed(tries) {
    const u = await api(`/api/runs/${kind}/${id}/usage`).catch(() => null);
    if (closed) return;
    if (!u) { if (tries > 0) setTimeout(() => showUsed(tries - 1), 2000); return; }
    const n = (x) => (x >= 1e6 ? `${(x / 1e6).toFixed(1)} million` : x >= 1000 ? `${Math.round(x / 1000)},000` : String(x));
    const share = u.fiveHour == null ? "" : u.fiveHour < 0.01 ? "This run used less than 1% of your 5-hour limit. " : `Your 5-hour limit went up by about ${Math.round(u.fiveHour * 100)}% during this run, counting anything else you did with Claude. `;
    $(".used").textContent = `${u.byKey ? `This run cost about $${u.listPrice.toFixed(2)} on your API key. ` : share}Tokens: ${n(u.read)} read, ${n(u.reread)} re-read at a much lower cost, ${n(u.written)} written.`;
    showUsage(api);
  }
  const failed = (why) => { $(".result").innerHTML = `<div class="notice"><b>This run didn't finish.</b> ${esc(why || "")}</div>`; };

  const images = new Map();
  const image = (f) => {
    if (!f) return null;
    if (!images.has(f)) {
      const i = new Image();
      i.onload = () => { i.ready = true; view.dirty = true; };
      i.src = fileUrl(f);
      images.set(f, i);
    }
    return images.get(f).ready ? images.get(f) : null;
  };
  const view = stage($("canvas"), { calm, image });

  let cursor = 0, state = initial(kind), playing = live || !calm, speed = 1, due = 0;
  const row = (e, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<button data-i="${i + 1}" style="--c:${LOOK[e.agent]?.color ?? "var(--border)"}"><b>${esc(LOOK[e.agent]?.name ?? "Cafe")}</b> ${esc(plain(e.action))}${e.text && e.text !== e.action ? `<q class="hand">${esc(e.text)}</q>` : ""}</button>`;
    return li;
  };
  const shown = (e) => e.type !== "look";
  events.forEach((e, i) => shown(e) && list.append(row(e, i)));

  const seek = (n) => { cursor = Math.max(0, Math.min(events.length, n)); state = stateAt(kind, events, cursor); view.set(state, true); refresh(); };
  const step = () => { apply(state, events[cursor++]); view.set(state); refresh(); };

  let mates = {};
  function refresh() {
    const cur = [...list.querySelectorAll("button")].filter((b) => Number(b.dataset.i) <= cursor).at(-1);
    list.querySelector("[aria-current]")?.removeAttribute("aria-current");
    if (cur) {
      cur.setAttribute("aria-current", "true");
      const top = cur.offsetTop - list.offsetTop; // scroll the list only, never the page
      if (top < list.scrollTop || top + cur.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top - list.clientHeight / 2;
    }
    const bar = controls.querySelector("input");
    if (bar) { bar.value = cursor; bar.setAttribute("aria-valuetext", `Step ${cursor} of ${events.length}`); }
    for (const p of people) {
      const a = state.agents[p];
      const status = a.score != null ? `${a.score} out of 100` : !a.on ? (state.ended ? "Wasn't here" : "Not here yet") : a.ok === false ? "Walked out" : p === "critic" || p === "researcher" || p === "generator" || p === "fixer" ? (state.ended ? "Done" : "Working") : MOOD_WORD[a.mood];
      const html = `<h2>${LOOK[p].name} <span class="muted small">${status}</span></h2><p class="small muted">${LOOK[p].job}</p>${a.text ? `<p class="hand">${esc(a.text)}</p>` : ""}${a.action ? `<p class="small">${esc(plain(a.action))}</p>` : state.ended && !a.on ? `<p class="small muted">No record</p>` : ""}${a.shot ? `<button data-see="${p}">See their screen</button>` : ""}`;
      if (mates[p] !== html) { // don't steal keyboard focus by redrawing an unchanged card
        const el = $(`[data-mate="${p}"]`), had = el.contains(document.activeElement);
        el.innerHTML = mates[p] = html;
        if (had) el.querySelector("button")?.focus();
      }
    }
    drawControls();
  }
  let shape = "";
  function drawControls() {
    const next = `${mine}|${live}|${playing}|${speed}|${events.length}|${cursor >= events.length}|${filled()}|${resultIn}`;
    if (next === shape) return;
    shape = next;
    const focus = document.activeElement?.closest?.(".controls") ? document.activeElement.dataset.k : null;
    controls.innerHTML = live
      ? `<span class="livebadge">Live</span><span class="small">${mine ? "You can leave this page and come back." : "Started outside this page, so stop it there."}</span>${mine ? `<button data-k="stop" class="right">Stop</button>` : ""}${fillButton()}`
      : `<button data-k="play" class="primary">${cursor >= events.length ? "Replay" : playing ? "Pause" : "Play"}</button><input data-k="bar" type="range" min="0" max="${events.length}" value="${cursor}" aria-label="Position in the replay"><span role="group" aria-label="Speed" class="row">${[1, 2, 4].map((x) => `<button data-k="x${x}" aria-pressed="${speed === x}">${x}x</button>`).join("")}</span>${filled() && resultIn && $(".result h2") ? `<button data-k="result">See the result</button>` : ""}${fillButton()}`;
    if (focus) controls.querySelector(`[data-k="${focus}"]`)?.focus();
  }
  controls.onclick = (e) => {
    const k = e.target.dataset.k;
    if (k === "stop") {
      e.target.disabled = true;
      e.target.textContent = "Stopping…";
      api(`/api/jobs/${mine}/stop`, { method: "POST" }).catch(() => {});
      return;
    }
    if (k === "full") return void fill($(".stage"));
    if (k === "result") return void document.exitFullscreen().then(toResult);
    if (k === "play") { if (cursor >= events.length) { seek(0); playing = true; } else playing = !playing; due = 0; }
    else if (/^x\d/.test(k ?? "")) speed = Number(k.slice(1));
    else return;
    refresh();
  };
  document.addEventListener("fullscreenchange", drawControls);
  unwatch = () => document.removeEventListener("fullscreenchange", drawControls);
  controls.oninput = (e) => { if (e.target.dataset.k === "bar") { playing = false; seek(Number(e.target.value)); } };
  list.onclick = (e) => { const b = e.target.closest("button"); if (b && !live) { playing = false; seek(Number(b.dataset.i)); } };
  const see = (p) => { const a = state.agents[p]; if (a?.shot) openShot(fileUrl(a.shot), `What the ${LOOK[p].name.toLowerCase()} ${VISITORS.includes(p) ? "visitor" : "character"} was looking at`); };
  $(".team").onclick = (e) => { if (e.target.dataset.see) see(e.target.dataset.see); };
  $("canvas").onclick = (e) => {
    const b = e.target.getBoundingClientRect();
    const p = view.hit(((e.clientX - b.left) / b.width) * RW - OX, ((e.clientY - b.top) / b.height) * RH);
    main.querySelectorAll(".mate.sel").forEach((x) => x.classList.remove("sel"));
    if (!p) return;
    if (filled()) return see(p); // their card isn't on the screen
    const el = $(`[data-mate="${p}"]`);
    el.classList.add("sel");
    el.scrollIntoView({ block: "nearest", behavior: calm ? "auto" : "smooth" });
  };

  if (live) {
    seek(events.length); // catch up at once, then follow
    es = new EventSource(`/api/runs/${kind}/${id}/live?from=${events.length}`);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data);
      events.push(e);
      if (shown(e)) list.append(row(e, events.length - 1));
      if (e.type === "end") es.close();
    };
  }
  const loop = (t) => {
    if (closed) return;
    if (playing && cursor < events.length && t >= due) {
      const e = events[cursor];
      step();
      // Live: only spread out bursts, such as eight votes saved at once
      due = t + (live ? (events.length - cursor > 12 ? 60 : 350) : (PACE[e.type] ?? 800) / speed);
      if (live && state.ended) {
        live = false; mine = null;
        $(".again").removeAttribute("hidden");
        if (state.ended === "done") showResult(true); else failed(e.action);
        showUsage(api);
        refresh();
      }
      else if (cursor >= events.length && !live) { playing = false; refresh(); }
    }
    view.speed = live ? 1.5 : speed;
    view.draw(t);
    raf = requestAnimationFrame(loop);
  };
  // Without animation nothing plays by itself, so show how it ended instead of an empty room
  if (calm && !live) seek(events.length); else { view.set(state, true); refresh(); }
  if (run.status === "completed") showResult(false);
  else if (!live) failed(events.at(-1)?.type === "end" ? events.at(-1).action : "");
  raf = requestAnimationFrame(loop);
  return cleanup;
}

// ---------------------------------------------------------------- drawing
function stage(canvas, { calm, idle, image }) {
  const g = canvas.getContext("2d");
  const pos = Object.fromEntries(Object.keys(LOOK).map((id) => [id, { ...DOOR, path: [], still: 0 }]));
  let room, state = initial("audit"), last = 0, gavelAt = -9999;
  const view = { speed: 1, dirty: true, set, draw, hit };
  Promise.all([`700 12px ${FONT}`, `400 12px ${FONT}`, `12px ${PEN}`, HAND].map((f) => document.fonts?.load(f))).then(() => { room = undefined; view.dirty = true; }, () => {}); // the room has words on it too
  const small = () => canvas.clientWidth < 520; // phones: words in the room would be unreadable, the cards carry them

  const spotFor = (id, a) => (a.place === "critic" ? QUEUE[id] : a.place === "work" ? SPOT[id] : DOOR);
  function walk(p, to) {
    // Out to the walkway, along it, and in: around the end of the counter rather than through it
    const side = (q) => (q.y === SPOT.critic.y ? [{ x: COUNTER.x - 8, y: q.y }, { x: COUNTER.x - 8, y: HALL }] : [{ x: q.x, y: HALL }]);
    const from = side({ x: Math.round(p.x), y: Math.round(p.y) });
    p.path = [...from, ...side(to).reverse(), { ...to }];
    p.to = to;
  }
  function set(s, snap) {
    if (s.gavel && !state.gavel) gavelAt = performance.now();
    state = { ...s };
    view.dirty = true;
    if (idle) return; // they wander by themselves
    for (const [id, a] of Object.entries(s.agents)) {
      const p = pos[id], to = spotFor(id, a);
      if (snap || calm) { Object.assign(p, to, { path: [], to }); continue; }
      if (p.to?.x !== to.x || p.to?.y !== to.y) walk(p, to);
    }
  }
  if (idle) Object.keys(LOOK).forEach((id, i) => Object.assign(pos[id], { x: 18 + i * 34, y: i % 2 ? 93 : 99 }));

  function move(dt, t) {
    for (const [id, p] of Object.entries(pos)) {
      if (idle && !p.path.length && t > p.still) {
        p.path = [{ x: 10 + Math.random() * 215, y: 92 + Math.random() * 8 }];
        p.still = t + 4000 + Math.random() * 9000;
      }
      let left = (idle ? 14 : 62) * view.speed * dt;
      while (left > 0 && p.path.length) {
        const n = p.path[0], dx = n.x - p.x, dy = n.y - p.y, d = Math.hypot(dx, dy);
        if (d <= left) { p.x = n.x; p.y = n.y; p.path.shift(); left -= d; }
        else { p.x += (dx / d) * left; p.y += (dy / d) * left; left = 0; }
      }
    }
  }

  const box = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const label = (t, x, y, size, c, align = "center", weight = 700) => { g.font = `${weight} ${size}px ${FONT}`; g.textAlign = align; g.textBaseline = "middle"; g.fillStyle = c; g.fillText(t, x, y); };
  function wrap(t, width, lines) {
    const out = [""];
    for (let w of t.split(" ")) {
      if (g.measureText(w).width > width) while (g.measureText(`${w}…`).width > width) w = w.slice(0, -1);
      const next = out.at(-1) ? `${out.at(-1)} ${w}` : w;
      if (g.measureText(next).width <= width) out[out.length - 1] = next;
      else if (out.length < lines) out.push(w);
      else { out[lines - 1] = `${out[lines - 1].replace(/.{2}$/, "")}…`; break; }
    }
    return out;
  }
  function bubble(t, x, y, w, lines, tail, color) {
    g.font = HAND;
    const rows = wrap(t, w - 6, lines), h = rows.length * 5.5 + 3;
    if (tail.up === false) y -= h; // grows upwards
    box(x - 1, y, w + 2, h, INK); box(x, y - 1, w, h + 2, INK);
    box(x, y, w, h, "#fff"); box(x, y, w, 1, color);
    const ty = tail.up === false ? y + h : y - 1;
    box(tail.x - 1, ty, 3, 1, "#fff"); box(tail.x, ty + (tail.up === false ? 1 : -1), 1, 1, "#fff");
    rows.forEach((r, i) => { g.font = HAND; g.textAlign = "left"; g.textBaseline = "middle"; g.fillStyle = "#222"; g.fillText(r, x + 3, y + 4.6 + i * 5.5); });
  }
  function cover(img, x, y, w, h) {
    const k = Math.max(w / img.width, h / img.height), sw = w / k, sh = h / k;
    g.imageSmoothingEnabled = true;
    g.drawImage(img, (img.width - sw) / 2, 0, sw, sh, x, y, w, h);
  }

  const GREEN = "#3f7f71", DEEP = "#336a5e", MUSTARD = "#f2b632", WOOD = "#a9713f", WOOD2 = "#8a5a32", BOARD = "#24453b";
  function lamp(x, y) { // green enamel shade on a cord
    box(x - 0.4, 0, 0.8, y, INK); box(x - 3, y - 1, 6, 2, INK); box(x - 8, y + 1, 16, 5, INK); box(x - 7, y + 1, 14, 4, MUSTARD); box(x - 7, y + 1, 4, 4, "#ffd36b"); box(x - 3, y + 6, 6, 2, "#fff6d2");
  }
  function cup(x, y, c) { box(x, y, 6, 5, INK); box(x + 6, y + 1, 2, 3, INK); box(x + 1, y, 4, 4, "#fff"); box(x + 1, y + 1.5, 4, 1, c); }
  function drawRoom() {
    const L = -OX;
    // white wall over green tiles with a mustard line
    box(L, 0, RW, 58, "#fdf0c9");
    box(L, 40, RW, 18, GREEN); for (let y = 40, n = 0; y < 58; y += 6, n++) { box(L, y + 5.4, RW, 0.6, DEEP); for (let x = L + (n % 2) * 6; x < RW; x += 12) box(x, y, 0.6, 5.4, DEEP); }
    box(L, 38, RW, 2, "#c2493f");
    // checkered floor, soft enough to read words over
    box(L, 58, RW, RH - 58, "#fffdf8"); for (let y = 58, n = 0; y < RH; y += 11, n++) for (let x = L + (n % 2) * 11; x < RW; x += 22) box(x, y, 11, 11, "#eee8dc");
    box(L, 58, RW, 2, "#d3cab8");
    // shelves of cups behind the counter
    for (const y of [20, 35]) { box(84, y, 90, 2, INK); box(84, y, 90, 1, WOOD); }
    ["#d1564c", GREEN, MUSTARD, "#5b8fd0", "#d1564c", GREEN].forEach((c, i) => cup(114 + i * 10, 30, c));
    for (let i = 0; i < 4; i++) { const x = 116 + i * 14; box(x, 9, 8, 11, INK); box(x + 1, 10, 6, 9, ["#fff3d0", "#cfe2d7", "#f3c9a5", "#fff3d0"][i]); box(x + 1, 13, 6, 3, ["#8a5a32", GREEN, "#8a5a32", "#d1564c"][i]); box(x - 0.5, 8, 9, 2, INK); }
    // coffee machine
    box(152, 47, 21, 15, INK); box(153, 48, 19, 13, "#c9d6d0"); box(153, 48, 19, 3, "#e9f1ed"); box(156, 53, 13, 6, INK); box(158, 53, 2, 2, "#e9f1ed"); box(165, 53, 2, 2, "#e9f1ed"); box(169, 49, 2, 1, "#d1564c");
    // jukebox by the left wall
    box(-10, 55, 17, 34, INK); box(-9, 53, 15, 3, INK); box(-9, 56, 15, 32, "#c2493f"); box(-8, 54, 13, 2, MUSTARD); box(-7, 58, 11, 10, "#ffe7a3"); for (let i = 0; i < 3; i++) box(-6, 60 + i * 2.6, 9, 1, "#8a5a32"); for (const [i, c] of [MUSTARD, "#fff", GREEN].entries()) box(-6 + i * 3.4, 70, 2.4, 2, c); box(-7, 75, 11, 11, DEEP); for (let i = 0; i < 4; i++) box(-6 + i * 2.7, 76, 1, 9, MUSTARD);
    // plant by the door
    box(238, 78, 11, 12, INK); box(239, 79, 9, 10, "#fff"); box(239, 82, 9, 2, "#d1564c"); for (const [dx, y, c] of [[-5, 67, "#3f8f63"], [4, 65, "#3f8f63"], [-1, 59, "#5fae7c"], [-3, 70, "#5fae7c"], [3, 71, "#2f7850"]]) { box(243 + dx - 0.5, y - 0.5, 5, 9, INK); box(243 + dx, y, 4, 8, c); }
    // high-backed seats at the tables
    for (const v of VISITORS) { const x = DESK[v] - 37; box(x, 107, 27, 30, INK); box(x + 1, 108, 25, 29, "#c2493f"); box(x + 1, 108, 25, 3, "#dd6a5f"); for (let i = 1; i < 4; i++) box(x + 1 + i * 6.2, 111, 0.7, 26, "#9c352d"); }
    lamp(103, 4); lamp(178, 9); lamp(76, 9);
  }
  function drawCounter(t) {
    const { x, y, w } = COUNTER;
    for (const v of VISITORS) { const q = QUEUE[v]; box(q.x - 1, y + 14, 2, 14, INK); box(q.x - 5, y + 27, 10, 2, INK); }
    box(x - 1, y - 1, w + 2, 24, INK); box(x, y, w, 4, "#fff"); box(x, y + 3, w, 1, "#cfe2d7"); box(x, y + 5, w, 17, GREEN);
    for (let i = 0; i < w; i += 4) { box(x + i, y + 5, 2, 2, "#fff"); box(x + i + 2, y + 7, 2, 2, "#fff"); }
    box(x, y + 20, w, 2, DEEP); label("Critic", x + 16, y + 14.4, 6, "#fff");
    for (const v of VISITORS) { const q = QUEUE[v]; box(q.x - 6, y + 11, 12, 4, INK); box(q.x - 5, y + 12, 10, 2, MUSTARD); }
    // the bell, rung for the verdict
    const ring = !calm && t - gavelAt < 1500 ? Math.floor((t - gavelAt) / 90) % 2 : 0;
    box(112 + ring, y - 5, 7, 4, INK); box(113 + ring, y - 4, 5, 2, MUSTARD); box(115 + ring, y - 6, 1, 1, INK); box(111, y - 1, 9, 1, INK);
    if (!calm && t - gavelAt < 1500) for (const [dx, dy] of [[-4, -7], [0, -10], [4, -7]]) box(115 + dx, y + dy, 1, 2, "#b3241b");
    // the cat, asleep on the warm end of the counter
    const cx = 134, breathe = calm ? 0 : Math.floor(t / 1100) & 1, tail = calm ? 0 : Math.floor(t / 600) % 3;
    box(cx - 1, y - 6 - breathe, 16, 7 + breathe, INK); box(cx, y - 5 - breathe, 14, 5 + breathe, "#f0a860"); for (const i of [5, 8, 11]) box(cx + i, y - 5 - breathe, 1, 2, "#cf7f3c");
    box(cx - 5, y - 9, 9, 9, INK); box(cx - 4, y - 8, 7, 7, "#f6b775"); box(cx - 4, y - 10, 2, 2, "#f0a860"); box(cx + 1, y - 10, 2, 2, "#f0a860"); box(cx - 3, y - 5, 2, 1, INK); box(cx + 1, y - 5, 2, 1, INK); box(cx - 0.5, y - 4, 1, 1, "#d1564c");
    box(cx + 12, y, 2.4, 5 + tail, INK); box(cx + 12.6, y, 1.2, 4.4 + tail, "#f0a860");
  }
  /** What each visitor is looking at: a laptop on their table, or a phone on a stand. */
  function drawScreen(v) {
    const a = state.agents[v];
    const phone = v === "impatient" && state.kind !== "idea";
    const w = phone ? 19 : 48, h = phone ? 28 : 28, sx = DESK[v] + 12 - w / 2, sy = phone ? 99 : 98;
    box(sx - 2, sy - 2, w + 4, h + 4, INK); box(sx - 1, sy - 1, w + 2, h + 2, phone ? "#3a4a45" : "#c9d6d0"); box(sx, sy, w, h, BOARD);
    const img = a?.on && image(a.shot), x = sx + w / 2;
    if (img) cover(img, sx, sy, w, h);
    else if (a?.vote) {
      const c = { yes: "#8fe3a2", maybe: "#ffd36b", no: "#ff9d92" }[a.vote.vote];
      g.font = `700 4.6px ${FONT}`;
      if (!small()) wrap(a.vote.title ?? a.vote.id, w - 4, 3).forEach((r, i) => label(r, x, sy + 4.5 + i * 5.2, 4.6, "#fff"));
      label({ yes: "Yes", maybe: "Maybe", no: "No" }[a.vote.vote], x, sy + h - 5.5, 9, c);
    } else if (a?.on) label("...", x, sy + h / 2, 6, "#a9c5b9");
  }
  function drawTable(v) {
    const x = DESK[v];
    box(x - 31, 143, 4, 10, INK); box(x + 27, 143, 4, 10, INK);
    box(x - 37, 128, 75, 17, INK); box(x - 36, 129, 73, 4, "#fff"); box(x - 36, 132, 73, 1, "#cfe2d7"); box(x - 36, 134, 73, 10, LOOK[v].color); box(x - 36, 134, 73, 1, "#ffffff66");
    box(x - 21, 135, 42, 8, "#fff"); label(LOOK[v].name, x, 139.3, 5.6, INK);
    cup(x - 36, 124, LOOK[v].color); // their coffee
  }
  function drawBoards() {
    // similar sites, pinned up by the researcher
    box(183, 3, 62, 33, INK); box(184, 4, 60, 31, WOOD); box(186, 6, 56, 27, "#f1d3a6");
    state.pins.slice(-6).forEach((p, i) => {
      const x = 187.5 + (i % 3) * 18, y = 7.5 + Math.floor(i / 3) * 13;
      box(x, y, 16.5, 11.5, "#fff");
      const img = image(p.shot);
      if (img) cover(img, x + 0.7, y + 0.7, 15.1, 10.1);
      if (!p.ok) label("X", x + 8, y + 6, 10, "#b3241b");
      box(x + 7.5, y - 1, 1.5, 1.5, "#b3241b");
    });
    if (!state.pins.length) label("Similar sites", 214, 19.5, 6, "#5d3a1c");
    // the menu board: the score, the idea cards or the changed files
    box(-4, 3, 74, 34, INK); box(-3, 4, 72, 32, WOOD); box(-1.5, 5.5, 69, 29, state.kind === "idea" ? "#fff" : BOARD);
    if (state.kind === "fix") {
      label(state.files.length === 1 ? "1 file changed" : `${state.files.length} files changed`, 33, 10, 5.4, "#ffd36b");
      if (!small()) state.files.slice(-4).forEach((f, i) => label(f.length > 26 ? `…${f.slice(-25)}` : f, 1, 16.5 + i * 5, 4.6, "#fff", "left", 400));
    } else if (state.kind === "idea") {
      const across = Math.max(5, Math.ceil(state.cards.length / 2)), gap = 67 / across, wide = Math.min(12, gap - 1);
      state.cards.forEach((c, i) => {
        const x = (i % across) * gap, y = 6.5 + Math.floor(i / across) * 14;
        g.globalAlpha = c.fate === "cut" ? 0.35 : 1;
        if (c.fate === "pick") box(x - 0.8, y - 0.8, wide + 1.6, 14.4, "#1b7f3b");
        box(x, y, wide, 12.8, "#ffd978"); label(String(c.id).replace(/^I/, ""), x + wide / 2, y + 4.7, 6.4, INK);
        VISITORS.forEach((v, n) => box(x + wide / 2 - 4.5 + n * 3.2, y + 9, 2.6, 2.6, { yes: "#1b7f3b", maybe: "#fff", no: "#c2281e" }[c.votes[v]] ?? "#d9b04e"));
        g.globalAlpha = 1;
        if (c.fate === "cut") label("X", x + wide / 2, y + 6.5, 11, "#c2281e");
      });
      if (!state.cards.length) label("Ideas go here", 33, 20, 6.4, INK);
    } else {
      const n = state.board?.score;
      if (n == null) { g.font = `15px ${PEN}`; g.textBaseline = "middle"; g.textAlign = "center"; g.fillStyle = "#fff"; g.fillText("Today's", 33, 15); g.fillStyle = "#ffd36b"; g.fillText("score", 33, 27.5); }
      else { g.font = `28px ${PEN}`; g.textBaseline = "middle"; g.textAlign = "center"; g.fillStyle = n >= 70 ? "#a9e5a0" : n >= 50 ? "#ffd36b" : "#ffa79c"; g.fillText(String(n), 33, 18); label("out of 100", 33, 31, 5, "#fff"); }
    }
  }
  function drawPerson(id, t) {
    const p = pos[id], a = state.agents[id] ?? { mood: "neutral", on: idle };
    if (p.x > 262) return;
    const walking = !calm && p.path.length > 0;
    const n = id.length * 700;
    const legs = walking ? 1 + (Math.floor(t / 130) & 1) : 0;
    const bob = walking ? Math.floor(t / 130) & 1 : !calm && Math.floor((t + n) / 700) & 1 && a.on ? 1 : 0;
    const x = Math.round(p.x), y = Math.round(p.y);
    if (p.y < 110 && p.y !== SPOT.critic.y) { g.fillStyle = "#6b3f2a55"; g.fillRect(x - 6, y - 1, 12, 2); }
    g.imageSmoothingEnabled = false;
    g.drawImage(sprite(id, legs, a.mood, !calm && (t + n * 3) % 3900 < 130), x - SPRITE.footX, y - SPRITE.footY - bob);
    const seated = p.y > 110, ex = seated ? x - 4 : x + 9, ey = y - (seated ? 36 : 27) - (calm ? 0 : Math.floor(t / 400) & 1);
    if (walking && a.place !== "door") return;
    const sign = (c, s) => { box(ex, ey, 7, 7, INK); box(ex + 0.5, ey + 0.5, 6, 6, c); label(s, ex + 3.5, ey + 3.9, 5.5, "#fff"); };
    if (a.mood === "confused") sign("#8a5a00", "?");
    else if (a.mood === "blocked") sign("#c1271c", "!");
    else if (a.mood === "annoyed") { box(ex, ey + 2, 2, 2, "#ff8a4c"); box(ex + 2, ey, 2, 2, "#ff8a4c"); box(ex + 4, ey + 3, 2, 2, "#ff8a4c"); }
  }
  function drawWords() {
    if (small()) return;
    const say = (id) => { const a = state.agents[id]; return a?.on && !pos[id].path.length ? a.text || plain(a.action) : null; };
    const front = (id) => state.floor === id && say(id); // one voice at a time there, so bubbles never collide
    for (const v of VISITORS) {
      const a = state.agents[v];
      if (!(state.closing && state.kind === "idea") && a?.place === "work" && say(v)) bubble(say(v), DESK[v] - 38, 150.5, 76, 4, { x: DESK[v] - SEAT }, LOOK[v].color);
      if (a?.score != null && !pos[v].path.length) { box(pos[v].x - 6, 78, 12, 8, INK); box(pos[v].x - 5.5, 78.5, 11, 7, "#fff"); label(String(a.score), pos[v].x, 82.4, 6.4, INK); }
    }
    if (front("researcher")) { const a = state.agents.researcher; bubble(plain(a.action || a.text), 180, 52, 68, 3, { x: 214, up: false }, LOOK.researcher.color); }
    if (front("generator")) bubble(state.agents.generator.action, -4, 52, 78, 3, { x: 34, up: false }, LOOK.generator.color);
    if (front("fixer")) { const a = state.agents.fixer; bubble(a.text || a.action, -4, 52, 120, 3, { x: 34, up: false }, LOOK.fixer.color); }
    if (front("critic")) { const a = state.agents.critic; bubble(state.board ? `${a.action}. ${a.text ?? ""}` : a.action, 76, 40, 102, 5, { x: 96, up: false }, LOOK.critic.color); }
  }
  function draw(t) {
    const dt = Math.min(0.1, (t - last) / 1000 || 0);
    last = t;
    if (calm && !view.dirty) return;
    view.dirty = false;
    if (!calm) move(dt, t);
    g.setTransform(S, 0, 0, S, OX * S, 0);
    if (!room) { drawRoom(); room = document.createElement("canvas"); room.width = canvas.width; room.height = canvas.height; room.getContext("2d").drawImage(canvas, 0, 0); }
    g.imageSmoothingEnabled = false;
    g.drawImage(room, -OX, 0, RW, RH);
    drawBoards();
    // Nearer things in front: people, counter and tables together, by how far down the room they stand
    const things = [
      ...Object.keys(LOOK).filter((id) => idle || state.agents[id]).map((id) => ({ y: pos[id].y, f: () => drawPerson(id, t) })),
      { y: 80, f: () => drawCounter(t) },
      ...VISITORS.map((v) => ({ y: 139, f: () => { drawTable(v); drawScreen(v); } })),
    ].sort((a, b) => a.y - b.y);
    for (const x of things) x.f();
    drawWords();
  }
  function hit(x, y) {
    return Object.keys(state.agents).find((id) => Math.abs(pos[id].x - x) < 10 && y < pos[id].y + 2 && y > pos[id].y - 28)
      ?? VISITORS.find((v) => state.agents[v] && Math.abs(DESK[v] - x) < 38 && y > 100);
  }
  return view;
}
