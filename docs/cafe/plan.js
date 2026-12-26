// The week after the verdict: steps, a message, questions, and a sheet that saves itself.
import { esc } from "./report.js";

const WEEK = 7;
const OUTCOMES = (proof) => [["none", "No answer yet"], ["no", "Not interested"], ["maybe", "Said they would"], ["did", `Did it: ${proof}`]];

export const planButton = (again) => `<div class="planner"><button class="primary" data-plan>${again ? "Plan the next week" : "Plan my week"}</button><p class="hint">${again ? "Steps for what the critic said to do next." : "Day-by-day steps to test this with real people, what to say to them, and a sheet for what they do."} It takes under a minute and uses far less than a brainstorm.</p><p class="error" role="alert"></p><p class="sr-only" role="status"></p></div>`;

const personRow = (p, i, proof) => `<div class="sheet" role="group" aria-label="Person ${i + 1}">
  <input data-f="who" maxlength="40" value="${esc(p.who)}" placeholder="First name or initials" aria-label="Who">
  <select data-f="outcome" aria-label="What they did">${OUTCOMES(proof).map(([v, t]) => `<option value="${v}"${p.outcome === v ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>
  <button type="button" data-remove>Remove</button>
  <input class="note" data-f="note" maxlength="300" value="${esc(p.note)}" placeholder="What they said about the last time this happened" aria-label="Notes"></div>`;

export function weekHtml({ plan: p, sheet, day }) {
  return `<section class="week"><h4 tabindex="-1">Your week: ${day > WEEK ? "time to add it up" : `day ${day} of ${WEEK}`}</h4>
    <p class="small"><b>What counts:</b> ${esc(p.enough)}</p>
    <h5>Steps</h5><ul class="steps">${p.steps.map((s, i) => `<li><label><input type="checkbox" data-step="${i}"${sheet.done[i] ? " checked" : ""}><span><b>${esc(s.when)}:</b> ${esc(s.what)}</span></label></li>`).join("")}</ul>
    ${p.with_people ? `<h5>Who to ask</h5><p>${esc(p.find)}</p>
    <h5>What to send them</h5><p class="message">${esc(p.message)}</p><p><button type="button" data-copymsg>Copy message</button> <span class="small muted" role="status" data-copied></span></p><p class="hint">Fill in the parts in [brackets] and put it in your own words. You send it yourself, to one person at a time.</p>
    <h5>What to ask</h5><ul>${p.questions.map((q) => `<li>${esc(q)}</li>`).join("")}</ul>
    <h5>What happened</h5><p class="hint">The name box stays on this computer, so keep names out of the notes. Leave out phone numbers and addresses.</p><div class="people">${sheet.people.map((x, i) => personRow(x, i, p.proof)).join("")}</div><button type="button" data-add>Add a person</button>` : ""}
    <p class="small"><button type="button" data-remind>Remind me in my calendar</button> <button type="button" data-plan data-new>Make a different plan</button> <span class="muted" role="status" data-saved></span></p><p class="error" role="alert"></p></section>`;
}

/** An all-day event on the last day, as a file any calendar opens. Nothing is sent anywhere. */
function reminder(plan) {
  const d = new Date(plan.at), pad = (n) => String(n).padStart(2, "0"), ymd = (x) => `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}`;
  d.setDate(d.getDate() + WEEK - 1);
  const next = new Date(d); next.setDate(next.getDate() + 1);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Ruthless Cafe//EN", "BEGIN:VEVENT", `UID:${Date.parse(plan.at)}-${plan.ideaId}@ruthless-cafe`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, "")}`, `DTSTART;VALUE=DATE:${ymd(d)}`, `DTEND;VALUE=DATE:${ymd(next)}`, "SUMMARY:Tell the Ruthless Cafe how your test went", "DESCRIPTION:Open the cafe\\, fill in your sheet and get a new score.", "END:VEVENT", "END:VCALENDAR", ""];
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([lines.join("\r\n")], { type: "text/calendar" }));
  a.download = "ruthless-cafe-test.ics";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Makes the plan button and the sheet work. Returns a function that waits until the sheet is saved. */
export function week(slot, api, runId, ideaId, plan, onPlan) {
  const box = slot.querySelector(".week, .planner"), url = `/api/runs/idea/${runId}/plans`;
  if (!box) return async () => {};
  const error = box.querySelector(".error"), maker = box.querySelector("[data-plan]");
  maker.onclick = async () => {
    const was = maker.textContent, status = box.querySelector("[role=status]");
    maker.disabled = true;
    error.textContent = "";
    maker.textContent = status.textContent = "Writing your plan…";
    try {
      return onPlan(await api(url, { method: "POST", body: JSON.stringify({ ideaId }) }));
    } catch (e) {
      error.textContent = e.message;
    }
    maker.disabled = false;
    maker.textContent = was;
    status.textContent = "";
  };
  if (!plan) return async () => {};

  const people = box.querySelector(".people"), says = box.querySelector("[data-saved]"), proof = plan.plan.proof;
  const read = () => ({
    done: [...box.querySelectorAll("[data-step]")].map((c) => c.checked),
    people: [...box.querySelectorAll(".sheet")].map((r) => Object.fromEntries([...r.querySelectorAll("[data-f]")].map((f) => [f.dataset.f, f.value]))),
  });
  const started = () => { const s = read(); maker.hidden = s.done.some(Boolean) || s.people.some((p) => p.who.trim() || p.note.trim() || p.outcome !== "none"); };
  let timer, waiting = false, failed = false, last = Promise.resolve();
  const send = (more = {}) => {
    clearTimeout(timer);
    waiting = false;
    plan.sheet = read();
    // One after the other, so an older version never lands on top of a newer one
    last = last.catch(() => {}).then(() => api(`${url}/${ideaId}`, { method: "PUT", body: JSON.stringify(plan.sheet), ...more })).then(() => { says.textContent = "Saved."; error.textContent = ""; failed = false; }, (e) => { failed = true; says.textContent = ""; error.textContent = `Not saved: ${e.message}`; throw e; });
    return last;
  };
  const changed = () => { started(); waiting = true; says.textContent = ""; clearTimeout(timer); timer = setTimeout(() => send().catch(() => {}), 500); };
  addEventListener("pagehide", () => { if (waiting && box.isConnected) send({ keepalive: true }).catch(() => {}); });
  addEventListener("hashchange", () => { if (waiting) send().catch(() => {}); });
  box.addEventListener("input", changed);
  box.querySelector("[data-remind]").onclick = () => reminder(plan);
  const copy = box.querySelector("[data-copymsg]");
  if (copy) copy.onclick = async () => {
    const told = box.querySelector("[data-copied]");
    try { await navigator.clipboard.writeText(plan.plan.message); told.textContent = "Copied."; } catch { told.textContent = "Couldn't copy. Select the text instead."; }
  };
  const add = box.querySelector("[data-add]");
  if (add) {
    add.onclick = () => {
      const n = people.children.length;
      if (n >= 40) { error.textContent = "40 people is the most this sheet holds, and plenty to judge by."; return; }
      people.insertAdjacentHTML("beforeend", personRow({ who: "", outcome: "none", note: "" }, n, proof));
      people.lastElementChild.querySelector("input").focus();
    };
    people.onclick = (e) => {
      if (!("remove" in e.target.dataset)) return;
      e.target.closest(".sheet").remove();
      [...people.children].forEach((r, i) => r.setAttribute("aria-label", `Person ${i + 1}`));
      add.focus();
      changed();
    };
  }
  started();
  return () => (waiting || failed ? send() : last);
}
