// The public page. Everything here also works as plain HTML without it, except the replay.
import { renderOffice } from "./cafe/office.js";
import "./cafe/report.js"; // the copy button
import { guests } from "./cafe/welcome.js";

document.querySelector("#guests").innerHTML = guests();

// Phones can't run the cafe, so help them get here again on a computer
const send = document.querySelector("#send"), sent = document.querySelector("#sent"), link = "https://amistry30.github.io/ruthless-cafe/";
send.onclick = async () => {
  try {
    if (navigator.share) await navigator.share({ title: "Ruthless Cafe", url: link });
    else { await navigator.clipboard.writeText(link); sent.textContent = "Link copied."; }
  } catch (e) { if (e.name !== "AbortError") sent.textContent = "The address is amistry30.github.io/ruthless-cafe"; }
};

const shot = document.querySelector("#shot");
shot.querySelector("button").onclick = () => shot.close();
shot.onclick = (e) => { if (e.target === shot) shot.close(); };
function openShot(src, caption) {
  shot.querySelector("img").src = src;
  shot.querySelector("img").alt = shot.querySelector("p").textContent = caption;
  shot.showModal();
}

const run = await fetch("replay/run.json").then((r) => (r.ok ? r.json() : null)).catch(() => null);
if (run) await renderOffice({ main: document.querySelector("#replay"), replay: "replay/", openShot, api: async (p) => (p.endsWith("/scene") ? run : { enabled: false }) }, "audit", run.id);
