import type { Browser, Page } from "playwright";
import { config } from "../config.js";
import { judgeClick, type GuardDecision } from "../security/actionGuard.js";
import { BotWallError } from "./botWall.js";
import { gotoSafe, newGuardedContext, settle, type NetworkLog, type SitePolicy } from "./browser.js";
import { performLogin } from "./login.js";
import { redact, type TestAccount } from "../security/testAccounts.js";
import { locateRid, EvidenceLog, runAxe, snapshot, type AxeSummary, type FormInfo, type InteractiveEl, type PageSnapshot } from "./collect.js";

/** Stable journey identifiers — reused across audits so before/after can be compared. */
export const JOURNEYS = {
  homeDesktop: { id: "home-desktop", label: "Homepage first impression (desktop)" },
  homeMobile: { id: "home-mobile", label: "Homepage on a phone" },
  mobileMenu: { id: "mobile-menu", label: "Opening the menu on a phone" },
  primaryAction: { id: "primary-action", label: "Following the main call to action" },
  navigation: { id: "navigation", label: "Visiting main menu pages" },
  keyInfo: { id: "key-info", label: "Finding about / contact / pricing / privacy" },
  keyboard: { id: "keyboard", label: "Using the site with only a keyboard" },
  forms: { id: "forms", label: "Filling in forms (dummy data, never submitted)" },
  loggedIn: { id: "logged-in", label: "Signed in with the test account (look, don't touch)" },
} as const;

export interface NavVisit {
  text: string;
  url: string;
  ok: boolean;
  status?: number;
  error?: string;
  loadMs: number;
  title?: string;
  h1?: string;
  evidence: string;
  axeViolations?: number;
  snapshot?: PageSnapshot;
}

export interface ScriptedResults {
  /** Menu pages that showed a bot check, so they were not tested. */
  botWalls?: string[];
  /** Menu links that jump to a section of the homepage (one-page sites). */
  sectionMenu?: number;
  startUrl: string;
  finalUrl: string;
  home: { ok: boolean; status?: number; error?: string; loadMs: number; snap?: PageSnapshot; axe?: AxeSummary; evidence: { desktop?: string; full?: string; overlay?: string } };
  mobile: { ok: boolean; snap?: PageSnapshot; evidence?: string; menu: { found: boolean; label?: string; opened?: boolean; linksBefore?: number; linksAfter?: number; evidence?: string; note?: string } };
  primary: { blockedByOverlay?: boolean; overlayDismissed?: { ok: boolean; how?: string }; candidates: { rid: string; name: string; href: string | null }[]; chosen?: { name: string; href: string | null }; decision?: GuardDecision; clicked: boolean; resultUrl?: string; resultTitle?: string; resultH1?: string; changedPage?: boolean; evidence?: string; note?: string };
  nav: NavVisit[];
  keyInfo: Record<"about" | "contact" | "pricing" | "privacy" | "help" | "terms", { found: boolean; location?: string; text?: string; href?: string }>;
  keyboard: { stops: { n: number; name: string; tag: string; focusVisible: boolean; inViewport: boolean }[]; tabsToPrimary: number | null; skipLink: boolean; noIndicator: number; frameStops?: number; evidence?: string; note?: string };
  loggedIn?: { configured: true; ok: boolean; reason?: string; landingUrl?: string; title?: string; h1?: string; evidence?: string; axe?: AxeSummary; pages: NavVisit[] };
  forms: { pageUrl: string; form: FormInfo; filled: number; skippedFields: string[]; validation: { field: string; message: string }[]; customErrors: boolean; evidence?: string; stop?: string; searchResult?: { url: string; title: string; evidence?: string } }[];
}

const NOT_PRIMARY = /^(skip (to|navigation)\b.*|menu|search|log ?in|sign ?in|account|cart|basket|close|open menu|toggle|skip|en|english|language|home|logo|×|x|accept( all)?( cookies)?|reject( all)?|cookie settings|manage (cookies|preferences))$/i;

const NOT_MENU = /search|how you know|language|translate|account|sign ?in|log ?in|cart|basket|close|cookie|accept|reject|settings|share|notifications?/i;

/**
 * The phone menu button: one that says "menu"/"navigation" first; otherwise an unlabelled toggle
 * icon at the top. Never a search, language, account, cookie or ".gov banner" toggle.
 */
export function findMenuButton(els: InteractiveEl[]): InteractiveEl | undefined {
  const top = els.filter((e) => e.inViewport && (e.inHeader || e.vy < 120) && !NOT_MENU.test(`${e.name} ${e.ariaLabel}`));
  return (
    top.find((e) => /\bmenu\b|\bnavigation\b|☰|hamburger/i.test(`${e.name} ${e.ariaLabel}`)) ??
    top.find((e) => e.iconOnly && e.ariaExpanded !== null) ??
    top.find((e) => e.iconOnly && (e.tag === "button" || e.role === "button"))
  );
}

export function pickPrimaryCandidates(snap: PageSnapshot): InteractiveEl[] {
  const vh = snap.viewport.h;
  return snap.interactive
    .filter((e) => e.inViewport && !e.inFooter && e.name && e.name.length < 60 && !NOT_PRIMARY.test(e.name.trim()))
    .filter((e) => !(e.tag === "a" && (e.href === "/" || e.href === "#")))
    .filter((e) => !["input", "select", "textarea"].includes(e.tag))
    .map((e) => {
      let score = e.w * e.h * (e.buttonLike ? 3 : 1) * (e.vy < vh * 0.7 ? 1.5 : 1) * (e.inHeader && !e.buttonLike ? 0.3 : 1);
      if (e.fontPx >= 18) score *= 1.3;
      return { e, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.e);
}

async function clickByRid(page: Page, rid: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const loc = await locateRid(page, rid);
    await loc.evaluate((el) => {
      if (el instanceof HTMLAnchorElement) el.removeAttribute("target");
    }).catch(() => {});
    await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
    await loc.click({ timeout: 5000 });
    await settle(page);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: (e as Error).message.split("\n")[0].slice(0, 160) };
  }
}

const CLOSERS = /^(close|×|✕|✖|x|no,? thanks|no thank you|not now|maybe later|dismiss|got it|ok|okay|accept|accept all|allow all|i agree|continue)$/i;

/** Tries to get rid of a covering pop-up the way a person would: Escape, then an obvious close button. */
export async function dismissOverlays(page: Page): Promise<{ ok: boolean; how?: string }> {
  const covered = async () => ((await snapshot(page).catch(() => null))?.overlays ?? []).some((o) => o.coverage >= 35);
  if (!(await covered())) return { ok: true, how: "no pop-up" };
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(400);
  if (!(await covered())) return { ok: true, how: "pressing Escape" };
  const snap = await snapshot(page);
  const closer = [...(snap.embedded ?? []), ...snap.interactive].find((e) => CLOSERS.test((e.name || "").trim()) || /close|dismiss/i.test(e.ariaLabel));
  if (closer && judgeClick({ text: closer.name, ariaLabel: closer.ariaLabel, href: closer.href, tag: closer.tag, type: closer.type === null ? "button" : closer.type, inForm: !!closer.embedded && closer.inForm, embedded: closer.embedded }).allowed) {
    const c = await clickByRid(page, closer.rid);
    if (c.ok && !(await covered())) return { ok: true, how: `clicking "${closer.name || closer.ariaLabel}"` };
  }
  return { ok: false };
}

/** `#/pricing` or `#!/pricing` — a page in a hash-routed single-page app, not an in-page anchor. */
export function isHashRoute(href: string): boolean {
  return /^#!?\//.test(href) || /#!?\//.test(href.replace(/^[^#]*/, ""));
}

/**
 * Identity of a "page" for de-duplication: plain anchors (#section) are the same page,
 * but hash routes (#/pricing) are different pages.
 */
export function routeKey(url: string): string {
  const i = url.indexOf("#");
  if (i < 0) return url;
  const hash = url.slice(i);
  // "#/" is the app's home route — the same page as no hash at all
  return isHashRoute(hash) && !/^#!?\/?$/.test(hash) ? url : url.slice(0, i);
}

function sameSite(a: string, b: string): boolean {
  try {
    return new URL(a).host.replace(/^www\./, "") === new URL(b).host.replace(/^www\./, "");
  } catch {
    return false;
  }
}

const DUMMY: Record<string, string> = {
  email: "test.visitor@example.com",
  tel: "555-0100",
  url: "https://example.com",
  number: "1",
  date: "2030-01-15",
  name: "Test Visitor",
  search: "help",
  text: "Test",
  textarea: "This is an automated usability test. Please ignore.",
};

export async function runScriptedJourneys(
  browser: Browser,
  startUrl: string,
  ev: EvidenceLog,
  net: NetworkLog,
  log: (msg: string) => void,
  account: TestAccount | null = null,
): Promise<ScriptedResults> {
  const res: ScriptedResults = {
    startUrl,
    finalUrl: startUrl,
    home: { ok: false, loadMs: 0, evidence: {} },
    mobile: { ok: false, menu: { found: false } },
    primary: { candidates: [], clicked: false },
    nav: [],
    keyInfo: {} as ScriptedResults["keyInfo"],
    keyboard: { stops: [], tabsToPrimary: null, skipLink: false, noIndicator: 0 },
    forms: [],
  };

  // ---------------- J1: homepage desktop ----------------
  log("Loading the homepage as a first-time desktop visitor");
  const dctx = await newGuardedContext(browser, net, "desktop");
  const page = await dctx.newPage();
  const load = await gotoSafe(page, startUrl);
  res.home = { ...res.home, ...load };
  // An error page or bot check is not the site: never grade it.
  if (!load.ok) {
    res.home.error = load.error ?? `the server answered HTTP ${load.status} with an error page`;
    ev.add({ journeyId: JOURNEYS.homeDesktop.id, kind: "observation", url: startUrl, title: "Homepage failed to load", detail: res.home.error });
    await dctx.close();
    return res;
  }
  res.finalUrl = page.url();
  const homeSnap = await snapshot(page);
  res.home.snap = homeSnap;
  const shot = await ev.shot(page, "home-desktop");
  res.home.evidence.desktop = ev.add({
    journeyId: JOURNEYS.homeDesktop.id,
    kind: "screenshot",
    url: page.url(),
    title: "Homepage — first screen on desktop",
    detail: `Title "${homeSnap.title}". Main heading: ${homeSnap.h1s[0] ? `"${homeSnap.h1s[0]}"` : "none"}. Visible text in first screen: "${homeSnap.aboveFoldText.slice(0, 300)}"`,
    screenshot: shot,
    viewport: "desktop",
    data: { loadMs: load.loadMs, status: load.status },
  }).id;
  const full = await ev.shot(page, "home-desktop-full", { fullPage: true, fullWidth: homeSnap.scrollsSideways });
  res.home.evidence.full = ev.add({ journeyId: JOURNEYS.homeDesktop.id, kind: "screenshot", url: page.url(), title: "Homepage — full length", detail: `Page is ${homeSnap.scrollHeight}px tall (${Math.round(homeSnap.scrollHeight / homeSnap.viewport.h)} screens)${homeSnap.scrollsSideways ? ` and ${homeSnap.scrollWidth}px wide, on a ${homeSnap.viewport.w}px screen: visitors have to scroll sideways to see the rest` : ""}, ${homeSnap.wordCount} words.`, screenshot: full, viewport: "desktop" }).id;
  if (homeSnap.overlays.length) {
    res.home.evidence.overlay = ev.add({
      journeyId: JOURNEYS.homeDesktop.id,
      kind: "observation",
      url: page.url(),
      title: "Overlay or pop-up covers the page",
      detail: homeSnap.overlays.map((o) => `${o.coverage}% of the screen covered${o.isModal ? " (modal/pop-up)" : ""}: "${o.text.slice(0, 100)}"`).join("; "),
      screenshot: shot,
      viewport: "desktop",
    }).id;
  }
  log("Running automated accessibility checks (axe-core)");
  res.home.axe = await runAxe(page);

  // key info (from homepage links)
  for (const k of ["about", "contact", "pricing", "privacy", "help", "terms"] as const) {
    const l = homeSnap.trust[k];
    res.keyInfo[k] = l ? { found: true, location: l.location, text: l.text, href: l.href } : { found: false };
  }

  // ---------------- J3: primary action ----------------
  const candidates = pickPrimaryCandidates(homeSnap);
  let primarySnap: PageSnapshot | undefined;
  res.primary.candidates = candidates.map((c) => ({ rid: c.rid, name: c.name, href: c.href }));
  const chosen = candidates[0];
  if (chosen) {
    res.primary.chosen = { name: chosen.name, href: chosen.href };
    const decision = judgeClick({ text: chosen.name, ariaLabel: chosen.ariaLabel, href: chosen.href, tag: chosen.tag, type: chosen.type, inForm: chosen.inForm, formIsSearch: chosen.formIsSearch, download: chosen.download });
    res.primary.decision = decision;
    if (!decision.allowed) {
      res.primary.note = `Stopped: ${decision.reason}`;
      net.safetyStops.push(`Primary action "${chosen.name}" not clicked — ${decision.reason}`);
      res.primary.evidence = ev.add({ journeyId: JOURNEYS.primaryAction.id, kind: "interaction", url: page.url(), title: `Main action "${chosen.name}" not followed (safety)`, detail: `The most prominent action appears to be "${chosen.name}". ${decision.reason}. The journey was stopped and reported instead.`, element: chosen.name, screenshot: shot, viewport: "desktop" }).id;
    } else {
      log(`Clicking what looks like the main action: "${chosen.name}"`);
      const before = page.url();
      const goesTo = chosen.tag === "a" && chosen.href ? new URL(chosen.href, before).toString() : null;
      let c = await clickByRid(page, chosen.rid);
      let followedDirectly = false;
      if (!c.ok) {
        res.primary.blockedByOverlay = homeSnap.overlays.some((o) => o.coverage >= 35) || /intercepts pointer events/i.test(c.error ?? "");
        if (res.primary.blockedByOverlay) {
          log("A pop-up is in the way — trying to close it like a visitor would");
          res.primary.overlayDismissed = await dismissOverlays(page);
          if (res.primary.overlayDismissed.ok) c = await clickByRid(page, chosen.rid);
        }
        if (!c.ok && chosen.href && (isHashRoute(chosen.href) || !/^(#|javascript:)/i.test(chosen.href))) {
          // keep testing what's behind the button, and say so in the evidence
          const target = new URL(chosen.href, page.url()).toString();
          if (sameSite(target, res.finalUrl)) {
            const g = await gotoSafe(page, target);
            followedDirectly = g.ok;
          }
        }
      }
      // Single-page apps can change the address a moment after the click
      if (c.ok && goesTo && routeKey(goesTo) !== routeKey(before) && page.url() === before) {
        await page.waitForURL((u) => u.toString() !== before, { timeout: 4_000, waitUntil: "commit" }).catch(() => {});
        await settle(page);
      }
      res.primary.clicked = c.ok || followedDirectly;
      if (followedDirectly) res.primary.note = "The button couldn't be clicked (blocked), so its link was followed directly to keep testing.";
      const after = await snapshot(page).catch(() => undefined);
      primarySnap = after;
      res.primary.resultUrl = page.url();
      res.primary.resultTitle = after?.title;
      res.primary.resultH1 = after?.h1s[0];
      res.primary.changedPage = page.url() !== before;
      const s = await ev.shot(page, "primary-action-result");
      res.primary.evidence = ev.add({
        journeyId: JOURNEYS.primaryAction.id,
        kind: "interaction",
        url: page.url(),
        title: `Clicked main action "${chosen.name}"`,
        detail: res.primary.clicked
          ? `${res.primary.blockedByOverlay ? (res.primary.overlayDismissed?.ok ? `A pop-up blocked the click until it was closed by ${res.primary.overlayDismissed.how}. ` : "A pop-up blocked the click and could NOT be closed by Escape or an obvious close button; the link was followed directly to continue testing. ") : ""}${res.primary.changedPage ? `Went to ${page.url()} (title "${after?.title ?? ""}", heading "${after?.h1s[0] ?? "none"}")` : "Stayed on the same page"}${after?.overlays.length ? `; an overlay appeared: "${after.overlays[0].text.slice(0, 80)}"` : ""}.`
          : `Click failed: ${c.error}`,
        element: chosen.name,
        screenshot: s,
        viewport: "desktop",
      }).id;
    }
  } else {
    res.primary.note = "No obvious main action was visible in the first screen.";
    res.primary.evidence = ev.add({ journeyId: JOURNEYS.primaryAction.id, kind: "observation", url: res.finalUrl, title: "No obvious main action", detail: "No prominent button or link stood out in the first screen.", screenshot: shot, viewport: "desktop" }).id;
  }

  // ---------------- J4: navigation pages ----------------
  const navLinks = homeSnap.interactive
    .filter((e) => e.tag === "a" && (e.inHeader || e.inMenu) && e.href && e.name && (isHashRoute(e.href) || !/^(#|javascript:|mailto:|tel:)/i.test(e.href)))
    .map((e) => ({ text: e.name, url: new URL(e.href!, res.finalUrl).toString() }))
    .filter((l) => sameSite(l.url, res.finalUrl) && routeKey(l.url) !== routeKey(res.finalUrl));
  res.sectionMenu = homeSnap.interactive.filter((e) => e.tag === "a" && e.inHeader && e.name && !/^skip\b/i.test(e.name) && /^#[^/!]/.test(e.href ?? "")).length;
  const seen = new Set<string>();
  const toVisit = navLinks.filter((l) => {
    const k = routeKey(l.url);
    if (seen.has(k)) return false;
    seen.add(k);
    return judgeClick({ text: l.text, href: l.url, tag: "a" }).allowed;
  }).slice(0, config.audit.maxNavPages);
  for (const l of toVisit) {
    log(`Visiting menu page "${l.text}"`);
    const r = await gotoSafe(page, l.url);
    if (r.botWall) {
      // Our visit was refused, which says nothing about whether the page works for real people.
      (res.botWalls ??= []).push(l.text);
      ev.add({ journeyId: JOURNEYS.navigation.id, kind: "observation", url: l.url, title: `Menu page "${l.text}" not tested`, detail: r.error ?? "Bot check" });
      continue;
    }
    const s = r.ok || r.status ? await snapshot(page).catch(() => undefined) : undefined;
    const axe = s ? await runAxe(page) : undefined;
    const shotN = await ev.shot(page, `nav-${l.text}`);
    const id = ev.add({
      journeyId: JOURNEYS.navigation.id,
      kind: "screenshot",
      url: l.url,
      title: `Menu page "${l.text}"`,
      detail: r.ok ? `Loaded in ${(r.loadMs / 1000).toFixed(1)}s. Title "${s?.title ?? ""}", heading "${s?.h1s[0] ?? "none"}", ${s?.wordCount ?? 0} words.` : `Failed: ${r.status ? `HTTP ${r.status}` : r.error}`,
      screenshot: shotN,
      viewport: "desktop",
    }).id;
    res.nav.push({ text: l.text, url: l.url, ok: r.ok, status: r.status, error: r.error, loadMs: r.loadMs, title: s?.title, h1: s?.h1s[0], evidence: id, axeViolations: axe?.violations.length, snapshot: s });
  }
  // key info found on sub-pages too (counts as 2 clicks)
  for (const k of Object.keys(res.keyInfo) as (keyof ScriptedResults["keyInfo"])[]) {
    if (res.keyInfo[k].found) continue;
    const hit = res.nav.find((n) => n.snapshot?.trust[k]);
    if (hit) res.keyInfo[k] = { found: true, location: `only from "${hit.text}" page`, text: hit.snapshot!.trust[k]!.text, href: hit.snapshot!.trust[k]!.href };
  }
  ev.add({
    journeyId: JOURNEYS.keyInfo.id,
    kind: "observation",
    url: res.finalUrl,
    title: "Where key information can be found",
    detail: (Object.entries(res.keyInfo) as [string, { found: boolean; location?: string; text?: string }][]).map(([k, v]) => `${k}: ${v.found ? `found ("${v.text}", ${v.location})` : "NOT found on homepage or menu pages"}`).join("; "),
  });
  await dctx.close();

  // ---------------- J2: mobile ----------------
  log("Loading the homepage on a phone-sized screen");
  const mctx = await newGuardedContext(browser, net, "mobile");
  const mpage = await mctx.newPage();
  const mload = await gotoSafe(mpage, res.finalUrl);
  if (mload.botWall) throw new BotWallError(`Audit stopped: ${mload.error}.`);
  if (mload.ok || mload.status) {
    const msnap = await snapshot(mpage);
    res.mobile.ok = true;
    res.mobile.snap = msnap;
    const ms = await ev.shot(mpage, "home-mobile");
    const small = msnap.interactive.filter((e) => e.inViewport && (e.w < 24 || e.h < 24) && e.tag !== "input");
    res.mobile.evidence = ev.add({
      journeyId: JOURNEYS.homeMobile.id,
      kind: "screenshot",
      url: mpage.url(),
      title: "Homepage on a phone (390px wide)",
      detail: `${msnap.horizontalOverflow ? `Page is wider than the phone screen (${msnap.scrollWidth}px vs ${msnap.viewport.w}px) — sideways scrolling needed. ` : "Fits the screen width. "}${small.length} tappable items in the first screen are smaller than 24px. Smallest common text: ${msnap.fonts.minPx ?? "?"}px.`,
      screenshot: ms,
      viewport: "mobile",
      data: { smallTargets: small.slice(0, 10).map((e) => `${e.name || e.tag} (${e.w}x${e.h})`) },
    }).id;

    const menuBtn = findMenuButton(msnap.interactive);
    if (menuBtn) {
      res.mobile.menu = { found: true, label: menuBtn.name || "(no label)" };
      const before = msnap.interactive.filter((e) => e.inViewport && e.tag === "a").length;
      const d = judgeClick({ text: menuBtn.name, ariaLabel: menuBtn.ariaLabel, href: menuBtn.href, tag: menuBtn.tag, type: menuBtn.type === null ? "button" : menuBtn.type, inForm: menuBtn.inForm });
      if (d.allowed) {
        const c = await clickByRid(mpage, menuBtn.rid);
        const after = await snapshot(mpage).catch(() => undefined);
        const linksAfter = after ? after.interactive.filter((e) => e.inViewport && e.tag === "a").length : before;
        res.mobile.menu = { ...res.mobile.menu, opened: c.ok && linksAfter > before, linksBefore: before, linksAfter, note: c.ok ? undefined : c.error };
        const s2 = await ev.shot(mpage, "mobile-menu-open");
        res.mobile.menu.evidence = ev.add({ journeyId: JOURNEYS.mobileMenu.id, kind: "interaction", url: mpage.url(), title: "Tapped the phone menu button", detail: `Menu control labelled "${menuBtn.name || "(nothing — no text or label)"}". ${res.mobile.menu.opened ? `Menu opened, showing ${linksAfter} links.` : `No new links appeared after tapping (${before} → ${linksAfter}).`}`, element: menuBtn.name, screenshot: s2, viewport: "mobile" }).id;
      }
    } else {
      res.mobile.menu = { found: false, note: "No menu button found at the top of the phone layout." };
      res.mobile.menu.evidence = ev.add({ journeyId: JOURNEYS.mobileMenu.id, kind: "observation", url: mpage.url(), title: "No phone menu button found", detail: "Could not find a recognisable menu button at the top of the page on a phone.", screenshot: ms, viewport: "mobile" }).id;
    }
  }
  await mctx.close();

  // ---------------- J6: keyboard ----------------
  log("Trying to use the homepage with only the keyboard (Tab key)");
  const kctx = await newGuardedContext(browser, net, "desktop");
  const kpage = await kctx.newPage();
  const kload = await gotoSafe(kpage, res.finalUrl);
  if (kload.botWall) throw new BotWallError(`Audit stopped: ${kload.error}.`);
  if (kload.ok || kload.status) {
    const ksnap = await snapshot(kpage);
    const primaryName = chosen?.name;
    res.keyboard.skipLink = ksnap.skipLink;
    let midShot: string | undefined;
    for (let i = 1; i <= 30; i++) {
      await kpage.keyboard.press("Tab");
      await kpage.waitForTimeout(60);
      const info = (await kpage.evaluate(`(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const stayed = window.__ruthlessLast === el;
        window.__ruthlessLast = el;
        const st = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        const outline = st.outlineStyle !== 'none' && parseFloat(st.outlineWidth) > 0;
        const shadow = st.boxShadow && st.boxShadow !== 'none';
        return { stayed, name: (el.getAttribute('aria-label') || el.innerText || el.value || el.getAttribute('title') || '').replace(/\\s+/g,' ').trim().slice(0,60), tag: el.tagName.toLowerCase(), focusVisible: !!(outline || shadow), inViewport: r.top < innerHeight && r.bottom > 0, rid: el.getAttribute('data-rid') };
      })()`)) as { stayed: boolean; name: string; tag: string; focusVisible: boolean; inViewport: boolean; rid: string | null } | null;
      if (!info) continue;
      // Focus inside an embedded frame can't be observed from here, so it's neither good nor bad evidence
      if (info.tag === "iframe") { res.keyboard.frameStops = (res.keyboard.frameStops ?? 0) + 1; continue; }
      if (info.stayed) continue; // focus didn't move: the same stop, not another one
      res.keyboard.stops.push({ n: i, name: info.name, tag: info.tag, focusVisible: info.focusVisible, inViewport: info.inViewport });
      if (res.keyboard.tabsToPrimary === null && primaryName && info.name && info.name === primaryName) res.keyboard.tabsToPrimary = i;
      if (i === 4) midShot = await ev.shot(kpage, "keyboard-focus");
    }
    if (/skip/i.test(res.keyboard.stops[0]?.name ?? "")) res.keyboard.skipLink = true;
    res.keyboard.noIndicator = res.keyboard.stops.filter((s) => !s.focusVisible).length;
    res.keyboard.evidence = ev.add({
      journeyId: JOURNEYS.keyboard.id,
      kind: "interaction",
      url: kpage.url(),
      title: "Keyboard-only navigation (30 Tab presses)",
      detail: `${res.keyboard.stops.length} focus stops. ${res.keyboard.noIndicator} of them showed no visible focus outline (detected from styles — may miss custom indicators). ${res.keyboard.frameStops ? `${res.keyboard.frameStops} presses landed in an embedded frame that couldn't be inspected. ` : ""}Skip-to-content link: ${res.keyboard.skipLink ? "yes" : "no"}. ${primaryName ? (res.keyboard.tabsToPrimary ? `Reached main action "${primaryName}" after ${res.keyboard.tabsToPrimary} presses.` : `Did not reach main action "${primaryName}" within 30 presses.`) : ""} First stops: ${res.keyboard.stops.slice(0, 6).map((s) => `"${s.name || s.tag}"`).join(", ")}`,
      screenshot: midShot,
      viewport: "desktop",
    }).id;
  }
  await kctx.close();

  // ---------------- J7: forms ----------------
  const formPages: { url: string; form: FormInfo }[] = [];
  const addForms = (url: string, snap?: PageSnapshot) => snap?.forms.forEach((f) => formPages.push({ url, form: f }));
  addForms(res.finalUrl, homeSnap);
  if (res.primary.changedPage && res.primary.resultUrl && sameSite(res.primary.resultUrl, res.finalUrl)) addForms(res.primary.resultUrl, primarySnap);
  for (const n of res.nav) addForms(n.url, n.snapshot);
  const picked = [...formPages.filter((f) => !f.form.isSearch).slice(0, 2), ...formPages.filter((f) => f.form.isSearch).slice(0, 1)];
  for (const fp of picked) {
    log(`Testing a form on ${fp.url} with dummy data (it will not be submitted)`);
    const fctx = await newGuardedContext(browser, net, "desktop");
    const fpage = await fctx.newPage();
    const entry: ScriptedResults["forms"][number] = { pageUrl: fp.url, form: fp.form, filled: 0, skippedFields: [], validation: [], customErrors: false };
    try {
      const r = await gotoSafe(fpage, fp.url);
      if (!r.ok && !r.status) throw new Error(r.error);
      await snapshot(fpage);
      const formLoc = fpage.locator(`form[data-form-idx="${fp.form.idx}"]`);
      if (fp.form.hasPayment) {
        entry.stop = "Form asks for payment details — not filled in. Real-world consequences.";
        net.safetyStops.push(`Payment form on ${fp.url} was not filled in.`);
      } else {
        // 1) validation check without filling — reportValidity() never submits
        const validation = (await formLoc.evaluate((f) => {
          const form = f as HTMLFormElement;
          form.reportValidity();
          return Array.from(form.elements)
            .filter((el) => (el as HTMLInputElement).willValidate && !(el as HTMLInputElement).validity.valid)
            .map((el) => ({ field: (el as HTMLInputElement).name || (el as HTMLInputElement).id || el.tagName, message: (el as HTMLInputElement).validationMessage }));
        })) as { field: string; message: string }[];
        entry.validation = validation;
        entry.customErrors = await formLoc.evaluate((f) => !!f.querySelector('[role="alert"], [aria-live], .error, .invalid-feedback, [aria-invalid="true"]'));
        // 2) fill with dummy data
        const inputs = formLoc.locator("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):not([type=file]), textarea, select");
        const count = Math.min(await inputs.count(), 20);
        for (let i = 0; i < count; i++) {
          const inp = inputs.nth(i);
          const meta = await inp.evaluate((el) => ({ tag: el.tagName.toLowerCase(), type: (el.getAttribute("type") || "").toLowerCase(), name: (el.getAttribute("name") || el.id || "").toLowerCase(), ac: (el.getAttribute("autocomplete") || "").toLowerCase(), visible: !!(el as HTMLElement).offsetParent }));
          if (!meta.visible) continue;
          if (meta.type === "password" || /card|cvc|cvv|iban|ssn|social/.test(meta.name + meta.ac)) {
            entry.skippedFields.push(meta.name || meta.type);
            continue;
          }
          try {
            if (meta.tag === "select") {
              await inp.selectOption({ index: 1 }, { timeout: 2000 }).catch(() => {});
            } else {
              const val = fp.form.isSearch ? DUMMY.search : meta.tag === "textarea" ? DUMMY.textarea : /name/.test(meta.name + meta.ac) ? DUMMY.name : DUMMY[meta.type] ?? DUMMY.text;
              await inp.fill(val, { timeout: 2000 });
            }
            entry.filled++;
          } catch {
            entry.skippedFields.push(meta.name || meta.type);
          }
        }
        if (fp.form.isSearch) {
          const before = fpage.url();
          await inputs.first().press("Enter").catch(() => {});
          await settle(fpage);
          if (fpage.url() !== before) {
            const ss = await ev.shot(fpage, "search-result");
            entry.searchResult = { url: fpage.url(), title: await fpage.title(), evidence: ev.add({ journeyId: JOURNEYS.forms.id, kind: "interaction", url: fpage.url(), title: `Searched for "${DUMMY.search}"`, detail: `Search led to ${fpage.url()} ("${await fpage.title()}")`, screenshot: ss, viewport: "desktop" }).id };
          }
        }
      }
      await formLoc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
      const fs = await ev.shot(fpage, `form-${fp.form.isSearch ? "search" : "filled"}`);
      const unlabeled = fp.form.fields.filter((f) => !f.hasLabel);
      entry.evidence = ev.add({
        journeyId: JOURNEYS.forms.id,
        kind: "interaction",
        url: fp.url,
        title: `${fp.form.isSearch ? "Search" : "Form"} with ${fp.form.fields.length} fields${fp.form.submitText ? ` ("${fp.form.submitText}")` : ""}`,
        detail: entry.stop
          ? entry.stop
          : `Filled ${entry.filled} fields with dummy data, skipped ${entry.skippedFields.length}. ${unlabeled.length} fields have no proper label${unlabeled.filter((f) => f.placeholderOnly).length ? ` (${unlabeled.filter((f) => f.placeholderOnly).length} rely only on placeholder text that disappears when typing)` : ""}. Empty-form check: ${entry.validation.length} fields flagged${entry.validation.length ? ` — e.g. "${entry.validation[0].message}"` : ""}; ${entry.customErrors ? "page shows its own error messages" : "only the browser's generic messages (no custom error text found)"}. Not submitted.`,
        screenshot: fs,
        viewport: "desktop",
      }).id;
    } catch (e) {
      entry.stop = `Could not test form: ${(e as Error).message.slice(0, 120)}`;
    }
    res.forms.push(entry);
    await fctx.close();
  }

  // ---------------- J8: logged-in app (owner's test account, look-don't-touch) ----------------
  if (account) {
    log("Signing in with the owner's test account (read-only: nothing on the site will be changed)");
    const policy: SitePolicy = {};
    const lctx = await newGuardedContext(browser, net, "desktop", policy);
    const lpage = await lctx.newPage();
    const li: NonNullable<ScriptedResults["loggedIn"]> = { configured: true, ok: false, pages: [] };
    res.loggedIn = li;
    try {
      const login = await performLogin(lpage, account, policy);
      if (!login.ok) {
        li.reason = login.reason;
        li.evidence = ev.add({ journeyId: JOURNEYS.loggedIn.id, kind: "observation", url: account.loginUrl, title: "Could not sign in with the test account", detail: `Sign-in failed: ${login.reason}` }).id;
      } else {
        const snap = await snapshot(lpage);
        const axe = await runAxe(lpage);
        const shot = await ev.shot(lpage, "app-home");
        li.ok = true;
        li.landingUrl = lpage.url();
        li.title = redact(snap.title, account);
        li.h1 = snap.h1s[0];
        li.axe = axe;
        li.evidence = ev.add({ journeyId: JOURNEYS.loggedIn.id, kind: "screenshot", url: lpage.url(), title: "Signed in: first screen of the app", detail: redact(`Title "${snap.title}", heading "${snap.h1s[0] ?? "none"}". First screen: "${snap.aboveFoldText.slice(0, 300)}". ${axe.violations.length} automated accessibility issue types.`, account), screenshot: shot, viewport: "desktop" }).id;
        const seenApp = new Set([routeKey(lpage.url()), routeKey(account.loginUrl)]);
        const appLinks = snap.interactive
          .filter((e) => e.tag === "a" && e.href && e.name && (e.inHeader || e.vy < 900))
          .map((e) => ({ e, url: new URL(e.href!, lpage.url()).toString() }))
          .filter(({ e, url }) => sameSite(url, lpage.url()) && (isHashRoute(e.href!) || !/^(#|javascript:|mailto:|tel:)/i.test(e.href!)))
          .filter(({ e }) => judgeClick({ text: e.name, ariaLabel: e.ariaLabel, href: e.href, tag: e.tag, role: e.role, ariaExpanded: e.ariaExpanded, loggedIn: true }).allowed)
          .filter(({ url }) => (seenApp.has(routeKey(url)) ? false : (seenApp.add(routeKey(url)), true)))
          .slice(0, config.audit.maxNavPages);
        for (const { e, url } of appLinks) {
          log(`Visiting app page "${e.name}"`);
          const r = await gotoSafe(lpage, url);
          const s2 = r.ok || r.status ? await snapshot(lpage).catch(() => undefined) : undefined;
          const axe2 = s2 ? await runAxe(lpage) : undefined;
          const shot2 = await ev.shot(lpage, `app-${e.name}`);
          const id = ev.add({ journeyId: JOURNEYS.loggedIn.id, kind: "screenshot", url, title: `App page "${e.name}"`, detail: redact(r.ok ? `Loaded in ${(r.loadMs / 1000).toFixed(1)}s. Title "${s2?.title ?? ""}", heading "${s2?.h1s[0] ?? "none"}", ${s2?.wordCount ?? 0} words, ${axe2?.violations.length ?? "?"} accessibility issue types.` : `Failed: ${r.status ? `HTTP ${r.status}` : r.error}`, account), screenshot: shot2, viewport: "desktop" }).id;
          li.pages.push({ text: e.name, url, ok: r.ok, status: r.status, error: r.error, loadMs: r.loadMs, title: s2?.title, h1: s2?.h1s[0], evidence: id, axeViolations: axe2?.violations.length, snapshot: s2 });
          if (axe2) for (const v of axe2.violations) if (!li.axe.violations.some((x) => x.id === v.id)) li.axe.violations.push(v);
        }
      }
    } catch (e) {
      li.reason = redact((e as Error).message.split("\n")[0], account);
    } finally {
      await lctx.close();
    }
  }

  return res;
}
