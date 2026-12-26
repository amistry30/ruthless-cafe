// Every idea from every brainstorm on one page. Made from saved results, so opening it uses no Claude.
import { esc, fmtDate } from "./report.js";

const GOAL = { startup: "Startups", passion: "Passion projects" };
const AFTER = { "keep-going": "After your test: keep going.", "change-it": "After your test: change it.", stop: "After your test: stop." };
const TAB = "ruthless-shelf";

const row = (i) => `<li><h3><a href="#/office/idea/${esc(i.runId)}/${esc(i.ideaId)}">${esc(i.title)}</a> <span class="muted small">${i.total} out of 20</span></h3>
  <p>${esc(i.pitch)}</p>
  <p class="small muted">${i.state === "testing" ? `<b>${i.day > 7 ? "The week is up. How did it go?" : `Day ${i.day} of 7.`}</b> ` : ""}${i.decision ? `<b>${AFTER[i.decision]}</b> ` : ""}${i.own ? "Your own idea" : "From the cafe"}, ${fmtDate(i.at)}</p>
  ${i.next && i.state === "worth" ? `<p class="small"><b>Next:</b> ${esc(i.next)}</p>` : ""}</li>`;
const group = (title, list, none) => (list.length ? `<h2>${title}</h2><ul class="shelf">${list.map(row).join("")}</ul>` : none ? `<h2>${title}</h2><p>${none}</p>` : "");

export async function renderIdeas(main, api) {
  const all = await api("/api/ideas");
  if (!all.length) {
    main.innerHTML = `<h1>Your ideas</h1><p>No ideas yet. <a href="#/">Go to the cafe</a> and choose <b>Brainstorm ideas</b>, or <b>Judge my idea</b> if you have one.</p>`;
    return;
  }
  const has = Object.keys(GOAL).filter((g) => all.some((i) => i.goal === g));
  let goal;
  try { goal = localStorage.getItem(TAB); } catch { /* private window */ }
  if (!has.includes(goal)) goal = [...all].sort((a, b) => b.at.localeCompare(a.at))[0].goal;
  const draw = () => {
    const mine = all.filter((i) => i.goal === goal), is = (s) => mine.filter((i) => i.state === s), cut = is("cut");
    main.innerHTML = `<h1>Your ideas</h1><p>Everything the critic has scored, best first. Brainstorms are scored one at a time, so a point or two between them doesn't mean much.</p>
      ${has.length > 1 ? `<div class="filters" role="group" aria-label="Which ideas?">${has.map((g) => `<button data-goal="${g}" aria-pressed="${g === goal}">${GOAL[g]}</button>`).join("")}</div>` : ""}
      ${group("You're testing", is("testing"))}
      ${group("Worth testing", is("worth"), is("testing").length ? "" : "None of these made it. Try a brainstorm about a problem you've watched happen.")}
      ${cut.length ? `<details class="cuts"><summary>${cut.length} that ${cut.length === 1 ? "was" : "were"} cut or stopped</summary><ul class="shelf">${cut.map(row).join("")}</ul></details>` : ""}`;
    main.querySelectorAll("[data-goal]").forEach((b) => (b.onclick = () => {
      goal = b.dataset.goal;
      try { localStorage.setItem(TAB, goal); } catch { /* private window */ }
      draw();
      main.querySelector(`[data-goal="${goal}"]`).focus();
    }));
  };
  draw();
}
