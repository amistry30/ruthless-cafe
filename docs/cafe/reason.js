// "Reason to exist" in a report: up to three better reasons, worked out from what the similar sites offer.
import { esc } from "./report.js";

const TODAY = { true: "Yes", partly: "Partly", no: "Not yet" };
const option = (o, i) => `<li class="reason"><p class="hand">${esc(o.line)}</p>
  <dl><dt>For</dt><dd>${esc(o.who)}</dd><dt>Instead of</dt><dd>${esc(o.insteadOf.join(", "))}</dd><dt>What they don't show</dt><dd>${esc(o.gap)}</dd><dt>True today?</dt><dd><b>${TODAY[o.today]}.</b> ${esc(o.needs)}</dd><dt>Biggest risk</dt><dd>${esc(o.risk)}</dd><dt>Test it this week</dt><dd>${esc(o.test)}</dd></dl>
  <p><button type="button" data-copyreason="${i}">Copy prompt to try this</button> <span class="small muted" role="status"></span></p></li>`;

export function reasonHtml(reason) {
  return `${reason ? `<section class="reasons" aria-label="Better reasons"><h3 tabindex="-1">${reason.options.length ? "Reasons it could have" : "No better reason found"}</h3>
    <p><b>Why people would use something else:</b> ${esc(reason.against)}</p>
    ${reason.options.length ? `<ol>${reason.options.map(option).join("")}</ol>` : ""}
    <p><b>${reason.options.length ? "Where to start" : "What to do"}:</b> ${esc(reason.pick)}</p>
    <p class="small muted">These are suggestions, not proof. They only go by what was seen on the similar sites above, so check a rival yourself before you say it can't do something.</p></section>` : ""}
  <form class="reasonform"><label for="knows">${reason ? "Look again" : "Find a better reason"}<span class="hint" style="display:block">What do you know, have or do that those sites don't? (optional)</span></label>
    <textarea id="knows" maxlength="600" rows="3" placeholder="I ran a rec league for four years and know twelve other organizers.">${esc(reason?.knows ?? "")}</textarea>
    <p><button class="${reason ? "" : "primary"}">${reason ? "Look again" : "Find a better reason"}</button></p>
    <p class="hint">You get up to three reasons people could have to pick your site, or a plain “there isn't one”. It takes under a minute and uses far less than grading.${reason ? " This replaces the ones above." : ""}</p><p class="error" role="alert"></p><p class="sr-only" role="status"></p></form>`;
}

export function wireReason(box, api, id, reason) {
  box.querySelectorAll("[data-copyreason]").forEach((b) => (b.onclick = async () => {
    const says = b.parentElement.querySelector("[role=status]");
    try { await navigator.clipboard.writeText(reason.options[b.dataset.copyreason].prompt); says.textContent = "Copied. Paste it into Claude Code in your website's folder."; } catch { says.textContent = "Your browser blocked copying."; }
  }));
  const form = box.querySelector("form");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = form.querySelector("button"), was = b.textContent, error = form.querySelector(".error"), status = form.querySelector("[role=status]");
    b.disabled = true;
    error.textContent = "";
    b.textContent = status.textContent = "Looking for one…";
    try {
      const next = await api(`/api/audits/${id}/reason`, { method: "POST", body: JSON.stringify({ knows: form.querySelector("textarea").value }) });
      box.innerHTML = reasonHtml(next);
      wireReason(box, api, id, next);
      return box.querySelector("h3").focus();
    } catch (err) { error.textContent = err.message; }
    b.disabled = false;
    b.textContent = was;
    status.textContent = "";
  };
}
