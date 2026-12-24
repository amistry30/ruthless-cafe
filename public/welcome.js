// The pop-up that explains the cafe. It opens by itself once, on the first visit to the front page.
import { sprite } from "./sprites.js";

const SEEN = "ruthless-welcome";
const face = (id, mood) => sprite(id, 0, mood, false).toDataURL();
const GUESTS = [
  ["inexperienced", "confused", "Inexperienced", "Not good with computers.", "Please don't make me guess."],
  ["impatient", "annoyed", "Impatient", "On a phone, already leaving.", "You have about four seconds."],
  ["skeptical", "neutral", "Skeptical", "Believes nothing without proof.", "Says who?"],
];
export const guests = () => GUESTS.map(([id, mood, name, what, says]) => `<li><img src="${face(id, mood)}" alt=""><div><b>${name}</b><span class="hand">“${says}”</span><span class="small">${what}</span></div></li>`).join("");

export function welcome() {
  if (document.querySelector("dialog[open]")) return;
  const d = document.createElement("dialog");
  d.className = "welcome";
  d.setAttribute("aria-labelledby", "w-title");
  d.innerHTML = `<header><img src="/logo.svg" alt=""><h2 id="w-title" tabindex="-1" autofocus>Welcome to Ruthless Cafe</h2></header><div class="body">
    <p>Give us a website and three visitors will sit down and try to use it, in a real browser. They don't know you and they won't be nice about it. You get a score out of 100, a list of what's wrong with pictures to prove it, and a way to fix each problem.</p>
    <h3>Meet the visitors</h3>
    <ul class="guests">${guests()}</ul>
    <h3>How to use it</h3>
    <ol><li>Type a website's address and press <b>Start</b>. Or choose <b>Brainstorm ideas</b> to have project ideas picked apart instead.</li><li>Watch the visitors at work, or come back in about ten minutes.</li><li>Read the result, fix the biggest problems, then press <b>Check my fixes</b>.</li></ol>
    <h3>Good to know</h3>
    <p>The visitors are played by AI. They aren't real people, so treat what they say as a tough first opinion. They never buy anything, send messages or delete anything.</p>
    <p class="row" style="margin-top:18px"><button class="primary">Got it</button></p></div>`;
  d.onclose = () => { d.remove(); try { localStorage.setItem(SEEN, "1"); } catch { /* private window */ } };
  d.onclick = (e) => { if (e.target === d || e.target.closest("button")) d.close(); };
  document.body.append(d);
  d.showModal();
}
export function welcomeOnce() {
  try { if (!localStorage.getItem(SEEN)) welcome(); } catch { /* can't remember it was shown, so don't nag */ }
}
