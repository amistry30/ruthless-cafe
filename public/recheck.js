// The result of a quick re-check: which problems are gone, and how we know. Never a score.
import { esc, fmtDate } from "./report.js";

const GROUPS = [["still-there", "Still there"], ["partly", "Partly fixed"], ["cant-tell", "Couldn't tell"], ["fixed", "Fixed"]];
export async function showRecheck(el, api, id, { openShot, fileUrl }) {
  const d = await api(`/api/runs/recheck/${id}/result`);
  const of = (s) => d.items.filter((x) => x.status === s);
  const fixed = of("fixed").length;
  const row = (x) => `<li><b>${esc(x.title)}</b> <span class="sev sev-${esc(x.severity)}" style="margin-left:8px">${esc(x.severity)}</span><br><span>${esc(x.how)}${x.by === "visitor" ? ` <span class="muted">Seen by the visitor.</span>` : ""}</span>${x.shot ? `<br><button class="see" data-see="${esc(x.shot)}" data-title="${esc(x.title)}" aria-label="See it: ${esc(x.title)}">See it</button>` : ""}</li>`;
  el.innerHTML = `<div class="card"><h2 tabindex="-1">${fixed} of ${d.items.length} ${d.items.length === 1 ? "problem" : "problems"} fixed</h2>
    <p>Compared with the run from ${esc(fmtDate(d.auditDate))}. There's no new score, because one visitor isn't enough for a fair one.</p>
    ${d.broke.length ? `<div class="notice"><b>These worked before and don't now:</b><ul>${d.broke.map((b) => `<li><b>${esc(b.title)}.</b> ${esc(b.plain)}</li>`).join("")}</ul></div>` : ""}
    ${GROUPS.filter(([s]) => of(s).length).map(([s, title]) => `<h3>${title}: ${of(s).length}</h3><ul class="ranked">${of(s).map(row).join("")}</ul>`).join("")}
    ${d.notLooked.length ? `<details><summary>Not looked at: ${d.notLooked.length} smaller ${d.notLooked.length === 1 ? "problem" : "problems"}</summary><ul class="small">${d.notLooked.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></details>` : ""}
    ${d.limitations.length ? `<p class="small muted">${d.limitations.map(esc).join(" ")}</p>` : ""}
    <p><a class="btn" href="#/office/audit/${esc(d.auditId)}">Back to the result</a></p></div>`;
  el.querySelectorAll(".see").forEach((b) => (b.onclick = () => openShot(fileUrl(b.dataset.see), b.dataset.title)));
  return true;
}
