import { test, after } from "node:test";
import assert from "node:assert/strict";
import { findMenuButton } from "../src/engine/journeys.js";
import type { InteractiveEl } from "../src/engine/collect.js";

/** Regression tests for detector bugs found by calibration on real, well-built sites. */
const el = (over: Partial<InteractiveEl>): InteractiveEl => ({
  rid: "r1", tag: "button", role: "", type: "button", text: "", name: "", ariaLabel: "", href: null, ariaExpanded: null,
  iconOnly: false, unlabeled: false, inForm: false, formIsSearch: false, inHeader: true, inFooter: false, buttonLike: true,
  fontPx: 16, inViewport: true, download: false, x: 0, y: 0, w: 40, h: 40, vy: 10, ...over,
});

test("phone menu: the real Menu button, not the .gov banner disclosure (USA.gov)", () => {
  const els = [
    el({ rid: "r1", name: "Here's how you know", text: "Here's how you know", ariaExpanded: "false" }),
    el({ rid: "r2", name: "Menu", text: "Menu", ariaExpanded: "false" }),
  ];
  assert.equal(findMenuButton(els)?.rid, "r2");
});

test("phone menu: not the search toggle (NHS)", () => {
  const els = [
    el({ rid: "r1", name: "Search", ariaLabel: "Search", iconOnly: true, ariaExpanded: "false" }),
    el({ rid: "r2", name: "", iconOnly: true, unlabeled: true, ariaExpanded: "false" }),
  ];
  assert.equal(findMenuButton(els)?.rid, "r2", "an unlabelled toggle is a better guess than a labelled search button");
});

test("phone menu: labelled hamburger and missing menu", () => {
  assert.equal(findMenuButton([el({ rid: "r9", name: "☰ Menu" })])?.rid, "r9");
  assert.equal(findMenuButton([el({ rid: "r1", name: "Accept cookies" }), el({ rid: "r2", name: "Log in", tag: "a", href: "/login" })]), undefined);
});

// ---- what a page looks like to a visitor (found by calibrating on shops, portfolios and startups)
const { launchBrowser } = await import("../src/engine/browser.js");
const { snapshot } = await import("../src/engine/collect.js");
const { pickPrimaryCandidates } = await import("../src/engine/journeys.js");
const browser = await launchBrowser();
after(() => browser.close());
const WORDS = "<p>Plenty of ordinary text that explains what this page offers to the people who visit it.</p>";
async function snap(html: string) {
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.setContent(`<body style="margin:0">${html}</body>`);
  const s = await snapshot(page);
  await page.close();
  return s;
}
const FULL = "position:fixed;inset:0;";

test("pop-ups: a real one is found", async () => {
  assert.equal((await snap(`<h1>Shop</h1>${WORDS}<div style="${FULL}background:white">Join our newsletter</div>`)).overlays.length, 1);
  assert.ok((await snap(`<h1>Shop</h1>${WORDS}<div style="${FULL}background:rgba(0, 0, 0, 0.5)"></div>`)).overlays.length, "a dark backdrop blocks the page too");
  assert.ok((await snap(`<div role="dialog" style="${FULL}background:white">Accept cookies to continue</div>`)).overlays.length, "a dialog on an empty page is still a dialog");
});

test("pop-ups: lookalikes are not reported", async () => {
  const none = async (html: string, why: string) => assert.deepEqual((await snap(html)).overlays, [], why);
  await none(`<h1>Shop</h1>${WORDS}<div class="modal-wrapper" style="${FULL}pointer-events:none"><div style="opacity:0">Hi</div></div>`, "closed modal container (IKEA)");
  await none(`<h1>Shop</h1>${WORDS}<div style="opacity:0"><div style="${FULL}background:white">Hidden</div></div>`, "hidden by its parent");
  await none(`<h1>Shop</h1>${WORDS}<div style="${FULL}"></div>`, "empty see-through layer");
  await none(`<div style="display:flex"><header style="position:sticky;top:0;width:50%;height:700px"><h1>Name</h1></header><main style="width:50%">${WORDS}</main></div>`, "sticky side column (Brittany Chiang)");
  await none(`<h1>Shop</h1>${WORDS}<iframe style="${FULL}width:100%;height:100%;border:0" srcdoc="<p></p>"></iframe>`, "empty see-through frame");
  await none(`<div style="${FULL}"><canvas width="900" height="600"></canvas><button>Map</button></div>`, "the page itself is full-screen (Bruno Simon)");
});

test("headings: a visually hidden main heading is told apart from none", async () => {
  const s = await snap(`<h1 style="position:absolute;width:1px;height:1px;overflow:hidden">Welcome</h1>${WORDS}`);
  assert.deepEqual(s.h1s, []);
  assert.equal(s.hiddenH1, "Welcome");
  assert.equal((await snap(WORDS)).hiddenH1, null);
});

test("key information: links must really be about it", async () => {
  const wrong = await snap(`<a href="/cr">Costa Rica</a> <a href="/x">Company retreat</a> <a href="/flex">An interactive guide to flexbox</a> <a href="/n">Read more about agentic commerce</a>`);
  for (const k of ["pricing", "about", "help"] as const) assert.equal(wrong.trust[k], null, k);
  const right = await snap(`<a href="/p">Pricing & trial</a> <a href="/about-josh">Me</a> <a href="/faq">FAQs</a> <a href="mailto:contact@x.com">Email</a> <a href="/privacy-policy">Your data</a>`);
  for (const k of ["pricing", "about", "help", "contact", "privacy"] as const) assert.ok(right.trust[k], k);
  assert.ok((await snap(`<a href="/x">This is IKEA</a>`)).trust.about);
});

test("main action: never a skip link", async () => {
  const s = await snap(`<a href="#content" style="display:block;width:900px;height:300px;background:red">Skip to Content</a><a href="/buy">Get started</a><p id="content">x</p>`);
  assert.equal(pickPrimaryCandidates(s)[0]?.name, "Get started");
});

test("pop-ups inside an embedded frame can be seen and closed (Allbirds)", async () => {
  const { performAction, describeElements } = await import("../src/engine/explorer.js");
  const { dismissOverlays } = await import("../src/engine/journeys.js");
  const { newNetworkLog } = await import("../src/engine/browser.js");
  const inner = `<body style="margin:0;background:#ccc"><p>Up to 60% off</p><button aria-label="Dismiss this popup" onclick="parent.postMessage('bye','*')"><svg width="20" height="20"></svg></button><form><input type="email" placeholder="Email Address"><button type="submit">CONTINUE</button></form><button type="button">Start chat</button></body>`;
  const html = `<body style="margin:0"><h1>Shop</h1>${WORDS}<a href="#men">Shop men</a><iframe style="${FULL}width:100%;height:100%;border:0" srcdoc='${inner.replace(/'/g, "&#39;")}'></iframe><iframe style="display:none" srcdoc="<button>Hidden</button>"></iframe><script>onmessage=()=>document.querySelector("iframe").remove()</script></body>`;
  const page = await browser.newPage({ viewport: { width: 1000, height: 700 } });
  await page.setContent(html);
  const s = await snapshot(page);
  assert.match(s.overlays[0].text, /60% off/, "the pop-up's words come from inside the frame");
  assert.deepEqual(s.interactive.map((e) => e.name), ["Shop men"], "the widget isn't graded as part of the site");
  assert.ok(!s.embedded!.some((e) => e.name === "Hidden"));
  const get = (n: string) => s.embedded!.find((e) => e.name === n)!;
  assert.match(describeElements(s.embedded!), /"Dismiss this popup".*pop-up/);
  const net = newNetworkLog();
  assert.ok((await performAction(page, s, { type: "click", elementId: get("CONTINUE").rid }, net, "Test")).safetyBlocked, "submits a form");
  const chat = await performAction(page, s, { type: "click", elementId: get("Start chat").rid }, net, "Test");
  assert.match(chat.outcome, /^NOT CLICKED/);
  assert.equal(chat.safetyBlocked, false, "a widget we stay out of doesn't end the visit");
  const r = await performAction(page, s, { type: "click", elementId: get("Dismiss this popup").rid }, net, "Test");
  assert.match(r.outcome, /^Clicked/);
  assert.deepEqual((await snapshot(page)).overlays, []);
  await page.setContent(html);
  assert.ok((await dismissOverlays(page)).ok, "the scripted check closes it too");
  await page.close();
});

test("policies that open in a pop-up and skip buttons count (Allbirds)", async () => {
  const s = await snap(`<nav><button>Skip to Content</button></nav><footer><a role="button" aria-controls="m"> Privacy policy </a> <button>Terms of service</button></footer>`);
  assert.equal(s.trust.privacy?.location, "footer");
  assert.ok(s.trust.terms);
  assert.equal(s.skipLink, true);
  const none = await snap(`<nav><button>Skip this ad</button></nav><footer><h3>Your privacy choices</h3><button>Your Privacy Choices</button> <button>Accept terms</button> <a role="button" style="display:none">Privacy policy</a></footer>`);
  assert.deepEqual([none.trust.privacy, none.trust.terms, none.skipLink], [null, null, false]);
});

// ---- famously bad sites (Arngren, Gates N Fences)
async function raw(html: string, width = 1000) {
  const page = await browser.newPage({ viewport: { width, height: 700 } });
  await page.setContent(html);
  const s = await snapshot(page);
  await page.close();
  return s;
}

test("page size: old-style pages report their real size, and sideways scrolling is only claimed if it's possible", async () => {
  const wide = `<body style="margin:0;height:100%"><div style="position:absolute;left:0;top:0;width:3000px;height:2400px">${WORDS}</div>`;
  for (const doctype of ["", "<!doctype html>"]) {
    const s = await raw(doctype + wide);
    assert.deepEqual([s.scrollWidth, s.scrollHeight, s.scrollsSideways], [3000, 2400, true], doctype || "quirks mode");
  }
  assert.equal((await raw(`<!doctype html><body style="overflow-x:hidden"><div style="width:3000px">${WORDS}</div>`)).scrollsSideways, false, "cut off, so nobody can scroll there");
  assert.equal((await raw(`<!doctype html><body>${WORDS}`)).scrollsSideways, false);
});

const links = (n: number, tag = "div") => Array.from({ length: n }, (_, i) => `<${tag}><a href="/p${i}.html">Page ${i}</a></${tag}>`).join("");
test("menus without <nav>: a side column or a top row counts, a list of articles doesn't", async () => {
  assert.equal((await raw(`<table><tr><td width=150>${links(12)}</td><td valign=top>${WORDS}</td></tr></table>`)).looseMenu, 12, "table layout");
  assert.equal((await raw(`<p>${links(4, "span")}</p>${WORDS}`)).looseMenu, 4, "row along the top");
  assert.equal((await raw(`${WORDS}<ul>${links(12, "li")}</ul>`)).looseMenu, 0, "list of articles");
  assert.equal((await raw(`<table><tr><td width=500>${WORDS}<a href="/a">Gate</a> <a href="/a">op</a> <a href="/a">ener</a></td></tr></table>`)).looseMenu, 0, "one link in pieces");
  const nav = await raw(`<nav>${links(5, "span")}</nav><table><tr><td width=150>${links(12)}</td><td>${WORDS}</td></tr></table>`);
  assert.equal(nav.looseMenu, 0, "a real menu wins");
});

test("language: word lists are only trusted on English pages", async () => {
  const en = async (text: string, lang = "") => (await raw(`<html lang="${lang}"><body><p>${text}</p>`)).english;
  assert.equal(await en("We sell gates and fences to the people of Miami, and we have done that for years with care. This is our shop and you are welcome."), true);
  assert.equal(await en("Vi selger sykler til barn og voksne, og det er ikke dyrt. Du kan betale med kort eller på faktura, og vi sender varene til deg som bor i Norge.", "en"), false, "the words count more than a wrong lang");
  assert.equal(await en("当店では電動自転車と電動スクーターを販売しています。お支払いはカードまたは代金引換をご利用いただけます。どうぞお気軽にお問い合わせください。"), false);
  assert.equal(await en("Kontakt", "nb"), false);
  assert.equal(await en("Gates"), true);
});

test("copyright year: found when other words come first", async () => {
  assert.equal((await raw(`${WORDS}<p>Copyright Protected 2004-2008</p>`)).trust.copyrightYear, "2008");
  assert.equal((await raw(`${WORDS}<p>© 2025 Shop</p>`)).trust.copyrightYear, "2025");
});
