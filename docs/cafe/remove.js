// Deleting a past run: a button in a table row, and a pop-up that says what will be lost.
import { esc } from "./report.js";

const LOSES = {
  audit: "This deletes its report, pictures, score and the questions you asked about it.",
  idea: "This deletes its ideas and the questions you asked about them. Later brainstorms may suggest the same ideas again.",
  fix: "This deletes its copy of your code and the originals it saved. Your own folder isn't touched: changes you already put in your website stay, but you won't be able to undo them from here.",
  recheck: "This deletes its result and pictures. The grade it checked is kept.",
};
export const removeButton = (kind, id, name) => `<button class="remove" data-kind="${esc(kind)}" data-id="${esc(id)}" data-name="${esc(name)}" aria-label="Delete ${esc(name)}">Delete</button>`;

function confirmRemove(api, { kind, id, name }) {
  return new Promise((resolve) => {
    const d = document.createElement("dialog");
    d.className = "confirm";
    d.setAttribute("aria-labelledby", "rm-title");
    d.setAttribute("aria-describedby", "rm-what");
    d.innerHTML = `<h2 id="rm-title">Delete ${esc(name)}?</h2><p id="rm-what">${LOSES[kind]} It can't be brought back.</p><p class="error" role="alert"></p>
      <div class="row"><button autofocus>Keep it</button><button class="primary">Delete it</button></div>`;
    const [keep, go] = d.querySelectorAll("button");
    let gone = false;
    const leave = () => d.close();
    d.onclose = () => { removeEventListener("hashchange", leave); d.remove(); resolve(gone); };
    d.onclick = (e) => { if (e.target === d) d.close(); };
    keep.onclick = leave;
    go.onclick = async () => {
      go.disabled = true;
      try { await api(`/api/runs/${kind}/${id}`, { method: "DELETE" }); gone = true; d.close(); }
      catch (e) { d.querySelector(".error").textContent = e.message; go.disabled = false; }
    };
    addEventListener("hashchange", leave);
    document.body.append(d);
    d.showModal();
  });
}

/** `after` runs once a run is gone, with its name. */
export function removable(root, api, after) {
  root.querySelectorAll(".remove").forEach((b) => (b.onclick = async () => { if (await confirmRemove(api, b.dataset)) after(b); }));
}
