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
    <p>Three visitors sit here all day, and nothing is good enough for them. Give them one of these:</p>
    <ul><li><b>A website.</b> They try to use it in a real browser. You get a score out of 100, a list of what's wrong with pictures to prove it, and a way to fix each problem.</li><li><b>Your idea.</b> They tell you what's wrong with it, a researcher checks who already does it, and you get a score out of 20 next to three changed versions that might be better.</li><li><b>What you're into.</b> The cafe comes up with eight project ideas and they pick them apart. You get the two or three left standing, each with a cheap test to run this week.</li></ul>
    <h3>Meet the visitors</h3>
    <ul class="guests">${guests()}</ul>
    <h3>How to use it</h3>
    <ol><li>Choose <b>Grade a website</b>, <b>Brainstorm ideas</b> or <b>Judge my idea</b>, fill it in and press <b>Start</b>.</li><li>Watch the visitors at work, or come back in about ten minutes.</li><li>Read the result and act on it. Then press <b>Check my fixes</b> for a website, or say how the test went for an idea. Everything stays under <b>Graded sites</b> and <b>Your ideas</b>.</li></ol>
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
