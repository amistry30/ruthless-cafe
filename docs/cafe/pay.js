// "Pay with": the person's Claude plan, or their own API key.
import { esc } from "./report.js";

const paysBy = (p) => (p.with === "key" ? `Paid with your API key ending in ${esc(p.ending)}. A run costs real money, usually about $1.` : "Uses your Claude plan, never paid extra usage.");

/** `changed` is called after the choice is saved, so the rest of the page can catch up. */
export function payWith(el, api, state, changed) {
  let p = state;
  const draw = (open = false, said = "") => {
    el.innerHTML = `<p class="small muted">${paysBy(p)}</p><details ${open ? "open" : ""}><summary>Change how you pay</summary><form novalidate>
      <fieldset><legend class="sr-only">Pay with</legend>
        <label class="tick"><input type="radio" name="pay" value="plan" ${p.with === "plan" ? "checked" : ""}><span><b>My Claude plan</b><br><span class="hint">Runs count toward your plan's limits. A run stops rather than use paid extra usage.</span></span></label>
        <label class="tick"><input type="radio" name="pay" value="key" ${p.with === "key" ? "checked" : ""}><span><b>My own API key</b><br><span class="hint">Anthropic bills you for every run, separately from any plan. Usually about $1 a run. A run that reaches $5 is stopped.</span></span></label></fieldset>
      <div class="key"><label for="o-key">API key ${p.ending ? `<span class="hint">leave empty to keep the one ending in ${esc(p.ending)}</span>` : ""}</label><input id="o-key" type="password" autocomplete="off" spellcheck="false" placeholder="sk-ant-…">
        <p class="small muted">Get one from the <a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener noreferrer">Claude Console</a>. It's saved only on this computer and given only to your own Claude Code.</p></div>
      <div class="row"><button class="save">Save</button>${p.ending ? `<button type="button" class="forget">Remove my key</button>` : ""}</div>
      <p class="error" role="alert"></p><p class="small" role="status">${esc(said)}</p></form></details>`;
    const form = el.querySelector("form"), key = el.querySelector(".key");
    const show = () => { key.hidden = form.pay.value !== "key"; };
    form.onchange = show;
    show();
    const send = async (body, done) => {
      form.querySelector(".error").textContent = "";
      try {
        p = await api("/api/pay", { method: "POST", body: JSON.stringify(body) });
        draw(true, done);
        el.querySelector("summary").focus();
        changed?.();
      } catch (e) {
        form.querySelector(".error").textContent = e.message;
        form.querySelector("#o-key").focus();
      }
    };
    form.onsubmit = (e) => { e.preventDefault(); const way = form.pay.value; send({ with: way, ...(way === "key" && form.querySelector("#o-key").value.trim() ? { key: form.querySelector("#o-key").value.trim() } : {}) }, way === "key" ? "Saved. Runs are now paid with your API key." : "Saved. Runs now use your Claude plan."); };
    const forget = el.querySelector(".forget");
    if (forget) forget.onclick = () => send({ with: "plan", forget: true }, "Your key is removed from this computer. Runs now use your Claude plan.");
  };
  draw();
}
