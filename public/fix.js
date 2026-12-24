// Fixing the website's own code: choosing the folder, then reading and applying what the fixer changed.
import { esc } from "./report.js";

const SAVED = "ruthless-fix-folder";
const remembered = () => { try { return localStorage.getItem(SAVED) ?? ""; } catch { return ""; } };

export function fixForm(el, api, auditId, canPick) {
  el.innerHTML = `<p style="margin-top:14px"><button aria-expanded="false" class="primary">Fix this in my code</button></p><div></div>`;
  const toggle = el.querySelector("button"), box = el.querySelector("div");
  toggle.onclick = () => {
    const open = toggle.getAttribute("aria-expanded") !== "true";
    toggle.setAttribute("aria-expanded", open);
    if (!open) { box.innerHTML = ""; return; }
    box.innerHTML = `<form novalidate><label for="f-folder">Folder with this website's code <span class="hint">on this computer</span></label>
      <div class="urlrow"><input id="f-folder" type="text" spellcheck="false" autocapitalize="none" placeholder="${canPick ? "/Users/you/my-website" : "/home/you/my-website"}" value="${esc(remembered())}">${canPick ? `<button type="button" class="pick">Choose…</button>` : ""}<button class="primary">Start fixing</button></div>
      <p class="error" role="alert"></p><p class="small" role="status"></p>
      <ul class="small"><li>The fixer works on a copy. You read every change and choose what goes into your folder.</li><li>Hidden files, passwords and keys (such as <code>.env</code>) aren't copied.</li><li>It can't run your website's own tests, so try the site yourself before you publish it.</li></ul></form>`;
    const input = box.querySelector("input"), error = box.querySelector(".error"), status = box.querySelector("[role=status]"), go = box.querySelector(".primary"), choose = box.querySelector(".pick");
    input.focus();
    if (choose) choose.onclick = async () => {
      choose.disabled = true; error.textContent = "";
      status.textContent = "Choose your folder in the window that opened. It may be behind this one.";
      try { const { folder } = await api("/api/folder", { method: "POST" }); if (folder) input.value = folder; } catch (e) { error.textContent = e.message; }
      status.textContent = ""; choose.disabled = false; input.focus();
    };
    box.querySelector("form").onsubmit = async (e) => {
      e.preventDefault();
      go.disabled = true; error.textContent = ""; status.textContent = "Copying your code…";
      try {
        const job = await api("/api/fixes", { method: "POST", body: JSON.stringify({ auditId, folder: input.value }) });
        try { localStorage.setItem(SAVED, input.value.trim()); } catch { /* private window */ }
        location.hash = `#/office/fix/${job.runId}`;
      } catch (err) { status.textContent = ""; error.textContent = err.message; go.disabled = false; input.focus(); }
    };
  };
}

const KIND = { fixed: "Fixed", skipped: "Not fixed", owner: "Needs you" };
const CLASS = { "+": "add", "-": "del", "…": "gap", " ": "" };
const count = (n) => `${n} ${n === 1 ? "file" : "files"}`;

export async function showFix(el, api, id, said) {
  const d = await api(`/api/fixes/${id}`);
  const ready = d.changes.filter((c) => c.state === "ready"), applied = d.changes.filter((c) => c.state === "applied");
  el.innerHTML = `<h2 tabindex="-1">${d.changes.length ? `${count(d.changes.length)} changed` : "Nothing was changed"}</h2>
    <p>${d.changes.length ? `These changes are in a copy. ${applied.length ? `${count(applied.length)} from it ${applied.length === 1 ? "is" : "are"} now in your folder.` : "Your own folder hasn't been touched."}` : "The fixer found nothing it could safely change."} <a href="#/office/audit/${esc(d.auditId)}">Back to the result</a></p>
    ${d.notes.length ? `<div class="card"><ul>${["owner", "fixed", "skipped"].flatMap((k) => d.notes.filter((n) => n.kind === k)).map((n) => `<li><b>${KIND[n.kind]}:</b> ${esc(n.title)}${n.detail ? `<br><span class="small">${esc(n.detail)}</span>` : ""}</li>`).join("")}</ul></div>` : d.text ? `<div class="card"><p style="white-space:pre-wrap">${esc(d.text)}</p></div>` : ""}
    <form>${d.changes.map((c, i) => `<section class="card change" aria-label="${esc(c.path)}"><header>
        ${c.state === "ready" ? `<label><input type="checkbox" value="${esc(c.path)}" checked> <b>${esc(c.path)}</b></label>` : `<b>${esc(c.path)}</b>`}
        <span class="small muted">${c.state === "applied" ? "In your folder" : c.state === "changed-since" ? "You've changed this file since, so it can't be applied" : c.isNew ? "New file" : ""} +${c.added} −${c.removed}</span></header>
        <pre tabindex="0" role="region" aria-label="Changes in ${esc(c.path)}" id="diff${i}">${c.lines.map((l) => `<span class="${CLASS[l.t]}">${l.t} ${esc(l.s)}</span>`).join("")}</pre></section>`).join("")}
      <p class="said" role="status"></p><p class="error" role="alert"></p>
      ${ready.length ? `<p><button class="primary apply"></button></p>` : ""}${applied.length ? `<p><button type="button" class="undo">Undo: put my ${applied.length === 1 ? "file" : "files"} back</button></p>` : ""}
    </form>
    ${d.changes.length ? `<p class="small muted">Your folder: <code>${esc(d.folder)}</code>. Nothing is committed or published. Try the site yourself, publish it the way you normally do, then go <a href="#/office/audit/${esc(d.auditId)}">back to the result</a> and press <b>Check my fixes</b>.</p>` : ""}
    ${d.leftOut.length ? `<details class="small"><summary>Left out of the copy: ${d.leftOut.length}${d.leftOut.length === 200 ? "+" : ""}</summary><p>Hidden files, possible passwords and keys, installed packages, links and very large files: ${d.leftOut.map(esc).join(", ")}</p></details>` : ""}`;
  const form = el.querySelector("form"), apply = el.querySelector(".apply"), undo = el.querySelector(".undo"), status = el.querySelector(".said"), error = el.querySelector(".error");
  const ticked = () => [...form.querySelectorAll("input:checked")].map((x) => x.value);
  const name = () => { if (apply) { const n = ticked().length; apply.textContent = n ? `Put ${count(n)} in my folder` : "Tick a file first"; apply.disabled = !n; } };
  form.onchange = name;
  name();
  const act = async (what, verb) => {
    try {
      const r = await api(`/api/fixes/${id}/${what}`, { method: "POST", body: JSON.stringify({ files: ticked() }) });
      await showFix(el, api, id, `${r.done.length ? `${verb} ${count(r.done.length)}.` : ""} ${r.skipped.map((s) => `${s.path}: ${s.why}`).join(" ")}`);
    } catch (e) { error.textContent = e.message; }
  };
  form.onsubmit = (e) => { e.preventDefault(); if (ticked().length) { apply.disabled = true; act("apply", "Saved"); } };
  if (undo) undo.onclick = () => { undo.disabled = true; act("undo", "Put back"); };
  if (said) { status.textContent = said; status.tabIndex = -1; status.focus(); }
  return true;
}
