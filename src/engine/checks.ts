import type { CheckResult, PersonaId, ProblemType, Severity } from "../types.js";
import type { NetworkLog } from "./browser.js";
import type { ScriptedResults } from "./journeys.js";

const ALL: PersonaId[] = ["inexperienced", "impatient", "skeptical"];

/** Plain-language translations of common axe rules. */
const AXE_PLAIN: Record<string, { plain: string; fix: string; type: ProblemType; personas: PersonaId[] }> = {
  "color-contrast": { plain: "Some text is too faint against its background. People with weaker eyesight, older visitors, or anyone on a phone in sunlight will struggle to read it.", fix: "Darken the text or lighten the background until normal text reaches at least a 4.5:1 contrast ratio.", type: "technical", personas: ["inexperienced", "impatient"] },
  "image-alt": { plain: "Images have no text description, so blind visitors using a screen reader hear nothing (or a file name).", fix: "Add a short alt text describing each meaningful image; use alt=\"\" for purely decorative ones.", type: "technical", personas: ["inexperienced"] },
  "button-name": { plain: "Some buttons have no name. A screen reader just says \"button\", and nobody knows what it does.", fix: "Give every button visible text or an aria-label that says what it does.", type: "technical", personas: ["inexperienced"] },
  "link-name": { plain: "Some links have no readable name, so screen reader users hear \"link\" with no clue where it goes.", fix: "Put descriptive text inside every link, or add an aria-label.", type: "technical", personas: ["inexperienced"] },
  label: { plain: "Form fields aren't properly labelled. Screen readers can't say what to type, and clicking the label text won't focus the field.", fix: "Connect a visible <label> to every field (for/id), not just placeholder text.", type: "technical", personas: ["inexperienced", "impatient"] },
  "html-has-lang": { plain: "The page doesn't declare its language, so screen readers may read it with the wrong pronunciation.", fix: "Add lang=\"en\" (or the right language) to the <html> tag.", type: "technical", personas: ["inexperienced"] },
  "document-title": { plain: "The page has no title, so the browser tab and bookmarks say nothing useful.", fix: "Add a descriptive <title>.", type: "technical", personas: ALL },
  "heading-order": { plain: "Headings skip levels, which makes the page structure confusing for screen reader users who jump between headings.", fix: "Use headings in order (h1, then h2, then h3).", type: "technical", personas: ["inexperienced"] },
  "page-has-heading-one": { plain: "There's no main heading, so neither people nor screen readers get a clear statement of what this page is.", fix: "Add one clear <h1> that says what the page offers.", type: "cognitive", personas: ALL },
  region: { plain: "Content isn't organised into landmarks (header, main, footer), so screen reader users can't jump around efficiently.", fix: "Wrap content in <header>, <nav>, <main> and <footer> elements.", type: "technical", personas: ["inexperienced"] },
  "landmark-one-main": { plain: "There's no 'main content' area marked, so assistive technology users can't skip straight to the content.", fix: "Wrap the main content in a <main> element.", type: "technical", personas: ["inexperienced"] },
  "meta-viewport": { plain: "The page blocks pinch-to-zoom, which stops people with poor eyesight from enlarging text on a phone.", fix: "Remove maximum-scale=1 / user-scalable=no from the viewport meta tag.", type: "technical", personas: ["inexperienced"] },
  "target-size": { plain: "Some tap targets are too small or too close together to hit reliably with a finger.", fix: "Make tappable items at least 24×24px (ideally 44×44px) with spacing between them.", type: "practical", personas: ["inexperienced", "impatient"] },
  "aria-allowed-attr": { plain: "Some elements use accessibility attributes incorrectly, which can confuse screen readers.", fix: "Remove or correct invalid ARIA attributes.", type: "technical", personas: ["inexperienced"] },
  "duplicate-id": { plain: "Duplicate element IDs can break labels and screen reader behaviour.", fix: "Make every id attribute unique.", type: "technical", personas: ["inexperienced"] },
  list: { plain: "Lists are built incorrectly, so screen readers can't announce how many items there are.", fix: "Only put <li> elements directly inside <ul>/<ol>.", type: "technical", personas: ["inexperienced"] },
  "select-name": { plain: "A dropdown has no label, so it's unclear what it's for.", fix: "Add a visible <label> for each dropdown.", type: "technical", personas: ["inexperienced"] },
  "frame-title": { plain: "Embedded frames have no title, so screen reader users don't know what they contain.", fix: "Add a title attribute to every iframe.", type: "technical", personas: ["inexperienced"] },
};

const PROBLEM_TITLES: Record<string, string> = {
  "home.loads": "Homepage doesn't load",
  "home.load-time": "Homepage is slow to load",
  "home.h1": "No clear main heading on the homepage",
  "home.title": "Browser tab title says nothing useful",
  "home.meta-description": "No description for search results",
  "home.purpose-above-fold": "First screen doesn't explain what this is",
  "home.primary-action": "No obvious main action",
  "home.primary-action-works": "Main button doesn't visibly do anything",
  "home.no-blocking-popup": "Pop-up blocks the page on arrival",
  "home.popup-dismissable": "Pop-up can't be closed",
  "text.readable-size": "Text is too small to read comfortably",
  "text.jargon": "Jargon instead of plain language",
  "icons.labeled": "Unlabelled icon buttons",
  "trust.contact": "No visible way to contact a human",
  "trust.about": "Can't find out who runs this site",
  "trust.privacy": "No privacy policy",
  "trust.https": "Not served over a secure connection",
  "trust.freshness": "Site looks out of date",
  "nav.no-broken-pages": "Menu links lead to broken pages",
  "nav.pages-have-headings": "Menu pages don't say what they are",
  "nav.exists": "No navigation menu",
  "app.pages-load": "Broken pages inside the logged-in app",
  "app.pages-have-headings": "App screens don't say what they are",
  "home.fits-width": "Page is wider than a computer screen",
  "mobile.fits-screen": "Page doesn't fit a phone screen",
  "mobile.viewport-meta": "Phones show a tiny zoomed-out desktop page",
  "mobile.tap-targets": "Tap targets too small on phones",
  "mobile.menu-works": "Phone menu button doesn't open the menu",
  "mobile.menu-labeled": "Phone menu button has no label",
  "keyboard.focus-visible": "Keyboard users can't see where they are",
  "keyboard.skip-link": "No skip-to-content link",
  "keyboard.primary-reachable": "Main action hard to reach by keyboard",
  "forms.labels": "Form fields without labels",
  "forms.required-marked": "Required fields not marked",
  "forms.helpful-errors": "Unhelpful form error messages",
  "forms.length": "Form asks for too much",
  "tech.no-js-errors": "Script errors on the page",
  "a11y.color-contrast": "Text too faint to read (low contrast)",
  "a11y.image-alt": "Images without descriptions for blind visitors",
  "a11y.button-name": "Buttons with no name",
  "a11y.link-name": "Links with no readable name",
  "a11y.label": "Form fields not labelled for screen readers",
  "a11y.html-has-lang": "Page language not declared",
  "a11y.target-size": "Touch targets too small or crowded",
  "a11y.region": "Content not organised into landmarks",
  "a11y.landmark-one-main": "No main content area marked",
  "a11y.page-has-heading-one": "No main heading for screen readers",
  "a11y.meta-viewport": "Pinch-to-zoom is blocked",
};

function sevFromImpact(impact: string | null): Severity {
  return impact === "critical" ? "high" : impact === "serious" ? "high" : impact === "moderate" ? "medium" : "low";
}

export const NOT_ENGLISH = "The site isn't in English, so the automated checks for an About page, contact details, a privacy policy, a skip link and jargon only count when they find something.";

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export function buildChecks(r: ScriptedResults, net: NetworkLog): CheckResult[] {
  const checks: CheckResult[] = [];
  const home = r.home.snap;
  const he = r.home.evidence.desktop ? [r.home.evidence.desktop] : [];
  // "There's no About page" can only be said about pages whose words we can read
  const NEEDS_ENGLISH = ["text.jargon", "trust.contact", "trust.about", "trust.privacy", "keyboard.skip-link"];
  const add = (c: CheckResult) => checks.push(home?.english === false && !c.passed && NEEDS_ENGLISH.includes(c.id) ? skipped(c.id, c.label) : c);
  const skipped = (id: string, label: string): CheckResult => ({ id, label, passed: true, skipped: true, evidence: [], severity: "low", problemType: "practical", personas: [], plain: "Could not be checked.", fix: "" });

  add({
    id: "home.loads",
    label: "Homepage loads successfully",
    passed: r.home.ok,
    value: { status: r.home.status, error: r.home.error },
    evidence: he,
    severity: "critical",
    problemType: "technical",
    personas: ALL,
    plain: "The homepage didn't load properly. Every visitor leaves immediately.",
    fix: "Fix the server error or broken deployment so the homepage returns a working page.",
  });
  if (!home) return checks;

  add({ id: "home.load-time", label: "Homepage usable within 4 seconds", passed: r.home.loadMs <= 4000, value: { ms: r.home.loadMs, transferKB: home.timing.transferKB }, evidence: he, severity: r.home.loadMs > 8000 ? "high" : "medium", problemType: "practical", personas: ["impatient"], plain: `The homepage took ${(r.home.loadMs / 1000).toFixed(1)} seconds to finish loading (${home.timing.transferKB} KB). Impatient visitors start leaving after about 3 seconds.`, fix: "Compress images, remove unused scripts, lazy-load below-the-fold content and enable caching." });
  add({ id: "home.h1", label: "Homepage has a clear main heading", passed: home.h1s.length >= 1 && home.h1s[0].length >= 3, value: home.h1s, evidence: he, severity: home.hiddenH1 ? "low" : "medium", problemType: "cognitive", personas: ALL, plain: home.hiddenH1 ? `The main heading ("${home.hiddenH1}") is hidden, so only screen readers get it. Everyone else has to work out what the page is from other content.` : "There's no main heading telling visitors what this page is about.", fix: "Add a single, plain-language <h1> that says what you offer and to whom." });
  add({ id: "home.title", label: "Page title is descriptive", passed: home.title.trim().length >= 10 && !/^(home|index|welcome|untitled)$/i.test(home.title.trim()), value: home.title, evidence: he, severity: "low", problemType: "cognitive", personas: ["skeptical", "inexperienced"], plain: `The browser tab just says "${home.title}", which tells visitors nothing when they come back to it.`, fix: "Use a title like \"Brand — what you do for whom\"." });
  add({ id: "home.meta-description", label: "Has a meta description", passed: home.metaDescription.trim().length >= 50, value: home.metaDescription, evidence: he, severity: "low", problemType: "practical", personas: ["skeptical"], plain: "There's no proper description for search results, so people searching see random text and have less reason to click.", fix: "Write a 120–160 character description of what the site offers." });
  add({ id: "home.purpose-above-fold", label: "Enough explanation in the first screen", passed: home.aboveFoldText.split(/\s+/).length >= 15, value: home.aboveFoldText.slice(0, 200), evidence: he, severity: "high", problemType: "cognitive", personas: ALL, plain: "The first screen has almost no words explaining what this is. Visitors have to scroll or guess.", fix: "Put a headline plus one sentence explaining what you do, for whom, and the main action in the first screen." });
  add({ id: "home.primary-action", label: "An obvious main action exists", passed: r.primary.candidates.length > 0, value: r.primary.candidates.map((c) => c.name), evidence: r.primary.evidence ? [r.primary.evidence] : he, severity: "high", problemType: "practical", personas: ["impatient", "inexperienced"], plain: "There's no clear button telling visitors what to do next.", fix: "Add one prominent, clearly worded button (e.g. \"Get a free quote\") in the first screen." });
  if (r.primary.clicked) {
    add({ id: "home.primary-action-works", label: "Main action leads somewhere", passed: !!r.primary.changedPage || !!r.primary.resultH1, value: { url: r.primary.resultUrl, title: r.primary.resultTitle }, evidence: r.primary.evidence ? [r.primary.evidence] : [], severity: "high", problemType: "practical", personas: ["impatient", "inexperienced"], plain: `Clicking "${r.primary.chosen?.name}" didn't visibly do anything.`, fix: "Make sure the main button takes people to the next step and gives visible feedback." });
  }
  const blocking = home.overlays.filter((o) => o.coverage >= 35);
  add({ id: "home.no-blocking-popup", label: "No pop-up blocking the first screen", passed: blocking.length === 0, value: blocking, evidence: r.home.evidence.overlay ? [r.home.evidence.overlay] : he, severity: blocking.some((o) => o.coverage > 60) ? "high" : "medium", problemType: "practical", personas: ["impatient", "inexperienced"], plain: `A pop-up or overlay covers ${blocking[0]?.coverage ?? 0}% of the screen before visitors have seen anything.`, fix: "Don't show pop-ups on arrival. Use a small, non-blocking banner and delay any promotion until the visitor has engaged." });
  if (r.primary.blockedByOverlay) {
    add({ id: "home.popup-dismissable", label: "Pop-up can be closed easily", passed: !!r.primary.overlayDismissed?.ok, value: r.primary.overlayDismissed, evidence: [r.home.evidence.overlay, r.primary.evidence].filter((x): x is string => !!x), severity: "critical", problemType: "practical", personas: ["inexperienced", "impatient"], plain: "A pop-up covers the main button and can't be closed with the Escape key or an obvious close button. Many visitors will be stuck or leave.", fix: "Give the pop-up a clearly labelled close button (a real <button> with \"Close\"), close it on Escape and on clicking outside — or remove it." });
  }
  add({ id: "home.fits-width", label: "Fits a computer screen without sideways scrolling", passed: !home.scrollsSideways, value: { scrollWidth: home.scrollWidth, viewport: home.viewport.w }, evidence: [...he, ...(r.home.evidence.full ? [r.home.evidence.full] : [])], severity: home.scrollWidth > home.viewport.w * 1.5 ? "high" : "medium", problemType: "practical", personas: ALL, plain: `On a computer the page is ${home.scrollWidth}px wide on a ${home.viewport.w}px screen, so people have to scroll sideways and many will never see the rest.`, fix: "Lay the page out in one column that fits the window, and move the content on the right below or onto its own pages." });
  add({ id: "text.readable-size", label: "Text is a readable size", passed: home.fonts.smallRatio < 0.25 && (home.fonts.minPx ?? 16) >= 12, value: home.fonts, evidence: he, severity: home.fonts.tinyRatio > 0.15 ? "high" : "medium", problemType: "practical", personas: ["inexperienced", "impatient"], plain: `${Math.round(home.fonts.smallRatio * 100)}% of the text is smaller than 14px (smallest: ${home.fonts.minPx}px). That's hard to read for many people, especially older visitors.`, fix: "Use at least 16px for body text and never go below 12px for anything people need to read." });
  add({ id: "text.jargon", label: "Avoids marketing/technical jargon", passed: home.jargon.length <= 3, value: home.jargon, evidence: he, severity: home.jargon.length > 7 ? "medium" : "low", problemType: "cognitive", personas: ["inexperienced", "skeptical"], plain: `The homepage leans on jargon like ${home.jargon.slice(0, 6).map((j) => `"${j}"`).join(", ")}. Ordinary visitors don't talk like this and it hides what you actually do.`, fix: "Replace buzzwords with concrete statements: what it does, for whom, and what they get." });

  const unlabeledIcons = home.interactive.filter((e) => e.inViewport && e.iconOnly && e.unlabeled);
  add({ id: "icons.labeled", label: "Icon buttons have labels", passed: unlabeledIcons.length === 0, value: unlabeledIcons.map((e) => e.tag + (e.href ? ` → ${e.href}` : "")).slice(0, 8), evidence: he, severity: unlabeledIcons.length > 3 ? "medium" : "low", problemType: "practical", personas: ["inexperienced"], plain: `${unlabeledIcons.length} icon-only controls in the first screen have no text or label. People have to guess what they do.`, fix: "Add a visible text label next to icons, or at minimum an aria-label and tooltip." });

  // key info
  const ki = r.keyInfo;
  add({ id: "trust.contact", label: "Contact information is findable", passed: ki.contact.found || home.trust.emails.length > 0 || home.trust.phones.length > 0, value: ki.contact, evidence: [], severity: "high", problemType: "practical", personas: ["skeptical", "inexperienced"], plain: "There's no obvious way to contact a human. Skeptical visitors take that as a warning sign; inexperienced ones are left with nowhere to turn for help.", fix: "Add a 'Contact' link in the main menu and footer with an email address, and a phone number if you have one." });
  add({ id: "trust.about", label: "Visitors can find who runs this site", passed: ki.about.found, value: ki.about, evidence: [], severity: "medium", problemType: "cognitive", personas: ["skeptical"], plain: "There's no 'About' information, so visitors can't tell who is behind the site.", fix: "Add an About page naming the people or company, where you are, and why you exist." });
  add({ id: "trust.privacy", label: "Privacy policy is linked", passed: ki.privacy.found, value: ki.privacy, evidence: [], severity: "medium", problemType: "practical", personas: ["skeptical"], plain: "No privacy policy link was found. Visitors can't tell what happens to their data.", fix: "Link a plain-language privacy policy in the footer." });
  add({ id: "trust.https", label: "Uses a secure connection (HTTPS)", passed: home.trust.https, evidence: he, severity: "high", problemType: "technical", personas: ["skeptical"], plain: "The site isn't served over HTTPS, so browsers flag it as 'Not secure'.", fix: "Install a TLS certificate and redirect all HTTP traffic to HTTPS." });
  if (home.trust.copyrightYear) {
    const yr = Number(home.trust.copyrightYear);
    add({ id: "trust.freshness", label: "Site looks maintained", passed: yr >= new Date().getFullYear() - 1, value: yr, evidence: he, severity: "low", problemType: "cognitive", personas: ["skeptical"], plain: `The footer says © ${yr}. Visitors may assume the site is abandoned.`, fix: "Update the copyright year (or remove it) and keep visible dates current." });
  }

  // navigation
  if (r.nav.length) {
    const broken = r.nav.filter((n) => !n.ok);
    add({ id: "nav.no-broken-pages", label: "Menu pages load", passed: broken.length === 0, value: broken.map((b) => `${b.text}: ${b.status ?? b.error}`), evidence: broken.map((b) => b.evidence), severity: "high", problemType: "technical", personas: ALL, plain: `${count(broken.length, "menu link leads", "menu links lead")} to broken pages: ${broken.map((b) => `"${b.text}"`).join(", ")}.`, fix: "Fix or remove broken menu links." });
    const noH1 = r.nav.filter((n) => n.ok && !n.h1);
    add({ id: "nav.pages-have-headings", label: "Menu pages say what they are", passed: noH1.length === 0, value: noH1.map((n) => n.text), evidence: noH1.map((n) => n.evidence), severity: "low", problemType: "cognitive", personas: ["inexperienced"], plain: `${count(noH1.length, "menu page has", "menu pages have")} no main heading, so visitors can't confirm they landed in the right place.`, fix: "Give every page a clear <h1> that matches the menu label." });
  } else if (!r.botWalls?.length && (r.sectionMenu ?? 0) < 2 && !home.looseMenu) {
    add({ id: "nav.exists", label: "Site has a visible menu", passed: false, value: null, evidence: he, severity: "medium", problemType: "practical", personas: ["inexperienced", "impatient"], plain: "No navigation menu links were found in the page header.", fix: "Add a simple header menu with the 4–6 most important pages." });
  }

  // mobile
  const m = r.mobile.snap;
  if (m) {
    const me = r.mobile.evidence ? [r.mobile.evidence] : [];
    add({ id: "mobile.fits-screen", label: "Fits a phone screen without sideways scrolling", passed: !m.horizontalOverflow, value: { scrollWidth: m.scrollWidth, viewport: m.viewport.w }, evidence: me, severity: "high", problemType: "practical", personas: ALL, plain: `On a phone the page is wider than the screen (${m.scrollWidth}px), so content is cut off or people have to scroll sideways.`, fix: "Find the element that's too wide (often a fixed-width image, table or container) and make it responsive with max-width: 100%." });
    add({ id: "mobile.viewport-meta", label: "Mobile viewport configured", passed: m.hasViewportMeta, evidence: me, severity: "high", problemType: "technical", personas: ALL, plain: "The page doesn't tell phones how to scale it, so it shows a tiny zoomed-out desktop page.", fix: "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">." });
    const small = m.interactive.filter((e) => e.inViewport && (e.w < 24 || e.h < 24) && e.tag !== "input");
    add({ id: "mobile.tap-targets", label: "Tap targets are big enough", passed: small.length <= 2, value: small.map((e) => `${e.name || e.tag} (${e.w}x${e.h})`).slice(0, 10), evidence: me, severity: small.length > 8 ? "medium" : "low", problemType: "practical", personas: ["inexperienced", "impatient"], plain: `${small.length} tappable items on the first phone screen are smaller than 24×24 pixels — easy to miss or hit the wrong one.`, fix: "Make buttons and links at least 44×44px on touch screens, with space between them." });
    if (r.mobile.menu.found) {
      add({ id: "mobile.menu-works", label: "Phone menu opens", passed: !!r.mobile.menu.opened, value: r.mobile.menu, evidence: r.mobile.menu.evidence ? [r.mobile.menu.evidence] : [], severity: "high", problemType: "practical", personas: ALL, plain: "Tapping the phone menu button didn't reveal any navigation links.", fix: "Make sure the menu button reliably opens the menu on touch devices." });
      add({ id: "mobile.menu-labeled", label: "Phone menu button is labelled", passed: !!r.mobile.menu.label && r.mobile.menu.label !== "(no label)", value: r.mobile.menu.label, evidence: r.mobile.menu.evidence ? [r.mobile.menu.evidence] : [], severity: "medium", problemType: "practical", personas: ["inexperienced"], plain: "The phone menu button is just an icon with no label. Many less-confident users don't recognise the 'three lines' icon.", fix: "Add the word \"Menu\" next to the icon and an aria-label." });
    }
  } else {
    checks.push(skipped("mobile.fits-screen", "Fits a phone screen"));
  }

  // keyboard
  if (r.keyboard.stops.length) {
    const ratio = r.keyboard.noIndicator / r.keyboard.stops.length;
    add({ id: "keyboard.focus-visible", label: "Keyboard focus is visible", passed: ratio <= 0.2, value: { noIndicator: r.keyboard.noIndicator, stops: r.keyboard.stops.length }, evidence: r.keyboard.evidence ? [r.keyboard.evidence] : [], severity: ratio > 0.6 ? "high" : "medium", problemType: "technical", personas: ["inexperienced"], plain: `${r.keyboard.noIndicator} of ${r.keyboard.stops.length} keyboard stops showed no visible focus outline. Keyboard users can't see where they are.`, fix: "Never remove outlines without replacement. Add a clear :focus-visible style (e.g. a 3px contrasting outline)." });
    add({ id: "keyboard.skip-link", label: "Has a skip-to-content link", passed: r.keyboard.skipLink, evidence: r.keyboard.evidence ? [r.keyboard.evidence] : [], severity: "low", problemType: "technical", personas: ["inexperienced"], plain: "Keyboard users have to tab through the entire menu on every page before reaching content.", fix: "Add a 'Skip to main content' link as the first focusable element." });
    if (r.primary.chosen && (r.keyboard.tabsToPrimary !== null || !r.keyboard.frameStops)) {
      add({ id: "keyboard.primary-reachable", label: "Main action reachable by keyboard quickly", passed: r.keyboard.tabsToPrimary !== null && r.keyboard.tabsToPrimary <= 15, value: r.keyboard.tabsToPrimary, evidence: r.keyboard.evidence ? [r.keyboard.evidence] : [], severity: "medium", problemType: "technical", personas: ["inexperienced", "impatient"], plain: r.keyboard.tabsToPrimary ? `It takes ${r.keyboard.tabsToPrimary} Tab presses to reach the main action.` : `The main action "${r.primary.chosen.name}" couldn't be reached within 30 Tab presses.`, fix: "Put the main action early in the page's tab order, and make sure it's a real <a> or <button>." });
    }
  }

  // forms
  const realForms = r.forms.filter((f) => !f.form.isSearch && !f.stop);
  if (realForms.length) {
    const fe = realForms.map((f) => f.evidence!).filter(Boolean);
    const unlabeled = realForms.flatMap((f) => f.form.fields.filter((x) => !x.hasLabel));
    add({ id: "forms.labels", label: "Form fields have labels", passed: unlabeled.length === 0, value: unlabeled.map((u) => u.placeholder || u.name || u.type), evidence: fe, severity: "medium", problemType: "practical", personas: ["inexperienced"], plain: `${count(unlabeled.length, "form field has", "form fields have")} no label${unlabeled.some((u) => u.placeholderOnly) ? ", only grey placeholder text that vanishes as soon as you start typing" : ""}.`, fix: "Put a permanent visible label above each field." });
    const reqNoMarker = realForms.flatMap((f) => f.form.fields.filter((x) => x.required && !/\*|required/i.test(x.label)));
    add({ id: "forms.required-marked", label: "Required fields are marked", passed: reqNoMarker.length === 0, value: reqNoMarker.map((x) => x.label || x.name), evidence: fe, severity: "low", problemType: "cognitive", personas: ["inexperienced", "impatient"], plain: `${count(reqNoMarker.length, "required field isn't", "required fields aren't")} marked as required, so people only find out when they get an error.`, fix: "Mark required fields with \"(required)\" in the label, or mark the optional ones." });
    const noCustom = realForms.filter((f) => f.validation.length > 0 && !f.customErrors);
    add({ id: "forms.helpful-errors", label: "Forms give helpful error messages", passed: noCustom.length === 0, value: noCustom.map((f) => f.validation.slice(0, 3)), evidence: fe, severity: "low", problemType: "cognitive", personas: ["inexperienced"], plain: "When the form is incomplete, it relies on the browser's generic pop-up messages instead of explaining what's wrong in plain words next to the field.", fix: "Show a clear message next to each problem field (e.g. \"Please enter your email so we can reply\")." });
    const fieldCount = Math.max(...realForms.map((f) => f.form.fields.length));
    add({ id: "forms.length", label: "Forms are short", passed: fieldCount <= 7, value: fieldCount, evidence: fe, severity: fieldCount > 12 ? "medium" : "low", problemType: "practical", personas: ["impatient"], plain: `A form asks for ${fieldCount} fields. Every extra field loses people.`, fix: "Cut the form to the fields you truly need now; ask for the rest later." });
  }

  // axe rules — every rule that ran becomes a verifiable check
  const axe = r.home.axe;
  if (axe && !axe.error) {
    for (const v of axe.violations) {
      const p = AXE_PLAIN[v.id];
      add({
        id: `a11y.${v.id}`,
        label: `Accessibility: ${v.help}`,
        passed: false,
        value: { impact: v.impact, count: v.nodes.length, examples: v.nodes.slice(0, 3).map((n) => n.target) },
        evidence: he,
        severity: sevFromImpact(v.impact),
        problemType: p?.type ?? "technical",
        personas: p?.personas ?? ["inexperienced"],
        plain: p?.plain ?? `${v.help}. (${v.nodes.length} element${v.nodes.length === 1 ? "" : "s"} affected)`,
        fix: p?.fix ?? `${v.description} See ${v.helpUrl}`,
      });
    }
    for (const id of [...axe.passes, ...axe.inapplicable]) {
      if (AXE_PLAIN[id]) add({ id: `a11y.${id}`, label: `Accessibility: ${id}`, passed: true, evidence: [], severity: "low", problemType: AXE_PLAIN[id].type, personas: AXE_PLAIN[id].personas, plain: AXE_PLAIN[id].plain, fix: AXE_PLAIN[id].fix });
    }
  }

  // logged-in app (owner's test account)
  const li = r.loggedIn;
  if (li?.ok) {
    const le = li.evidence ? [li.evidence] : [];
    if (li.pages.length) {
      const broken = li.pages.filter((n) => !n.ok);
      add({ id: "app.pages-load", label: "App pages load", passed: broken.length === 0, value: broken.map((b) => `${b.text}: ${b.status ?? b.error}`), evidence: broken.map((b) => b.evidence), severity: "high", problemType: "technical", personas: ALL, plain: `Inside the logged-in app, ${count(broken.length, "menu link leads", "menu links lead")} to broken pages: ${broken.map((b) => `"${b.text}"`).join(", ")}.`, fix: "Fix or remove the broken links in the app's navigation." });
      const noH1 = li.pages.filter((n) => n.ok && !n.h1);
      add({ id: "app.pages-have-headings", label: "App pages say what they are", passed: noH1.length === 0, value: noH1.map((n) => n.text), evidence: noH1.map((n) => n.evidence), severity: "low", problemType: "cognitive", personas: ["inexperienced"], plain: `Inside the app, ${count(noH1.length, "page has", "pages have")} no main heading, so people can't confirm where they are.`, fix: "Give every app screen a clear <h1> that matches its menu label." });
    }
    if (li.axe && !li.axe.error) {
      for (const v of li.axe.violations) {
        const p = AXE_PLAIN[v.id];
        add({ id: `app.a11y.${v.id}`, label: `In the app — accessibility: ${v.help}`, passed: false, value: { impact: v.impact, count: v.nodes.length, examples: v.nodes.slice(0, 3).map((n) => n.target) }, evidence: le, severity: sevFromImpact(v.impact), problemType: p?.type ?? "technical", personas: p?.personas ?? ["inexperienced"], plain: `Inside the logged-in app: ${p?.plain ?? `${v.help}. (${v.nodes.length} element${v.nodes.length === 1 ? "" : "s"} affected)`}`, fix: p?.fix ?? `${v.description} See ${v.helpUrl}` });
      }
      for (const id of [...li.axe.passes, ...li.axe.inapplicable]) {
        if (AXE_PLAIN[id] && !li.axe.violations.some((v) => v.id === id)) add({ id: `app.a11y.${id}`, label: `In the app — accessibility: ${id}`, passed: true, evidence: [], severity: "low", problemType: AXE_PLAIN[id].type, personas: AXE_PLAIN[id].personas, plain: AXE_PLAIN[id].plain, fix: AXE_PLAIN[id].fix });
      }
    }
  }

  // console / blocked
  add({ id: "tech.no-js-errors", label: "No JavaScript errors", passed: net.consoleErrors.length === 0, value: net.consoleErrors.slice(0, 5), evidence: he, severity: "low", problemType: "technical", personas: [], plain: `${net.consoleErrors.length} script errors were logged. They may be harmless, or they may break buttons and forms for some visitors.`, fix: "Check the browser console and fix the errors." });

  for (const c of checks) {
    if (c.passed) continue;
    if (c.id.startsWith("app.a11y.")) {
      const base = PROBLEM_TITLES[c.id.slice(4)];
      c.problem = `In the app: ${base ? base.charAt(0).toLowerCase() + base.slice(1) : c.label.replace(/^In the app — accessibility: /, "accessibility barrier — ")}`;
      continue;
    }
    c.problem = PROBLEM_TITLES[c.id] ?? (c.id.startsWith("a11y.") ? `Accessibility barrier: ${c.label.replace(/^Accessibility: /, "")}` : c.label);
  }
  // de-duplicate by id (keep first)
  const seen = new Set<string>();
  return checks.filter((c) => (seen.has(c.id) ? false : (seen.add(c.id), true)));
}

export function readingEase(text: string): number | null {
  const sentences = text.split(/[.!?]+\s/).filter((s) => s.trim().split(/\s+/).length > 2);
  const words = text.split(/\s+/).filter((w) => /[a-z]/i.test(w));
  if (words.length < 80 || sentences.length < 3) return null;
  const syll = words.reduce((s, w) => s + Math.max(1, (w.toLowerCase().replace(/[^a-z]/g, "").replace(/e$/, "").match(/[aeiouy]+/g) || []).length), 0);
  return Math.round(206.835 - 1.015 * (words.length / sentences.length) - 84.6 * (syll / words.length));
}
