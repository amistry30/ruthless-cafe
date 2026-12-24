// Runs INSIDE the audited page via page.evaluate. Plain JS on purpose (no build helpers).
// Returns a structured snapshot of what a visitor can see and interact with.
(function analyze(opts) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clean = (s, n = 140) => (s || "").replace(/\s+/g, " ").trim().slice(0, n);
  const isVisible = (el) => {
    if (!(el instanceof Element)) return false;
    const st = getComputedStyle(el);
    if (st.visibility === "hidden" || st.display === "none" || Number(st.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 1 && r.height > 1;
  };
  const rectOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left), y: Math.round(r.top + window.scrollY), w: Math.round(r.width), h: Math.round(r.height), vy: Math.round(r.top) };
  };
  const accName = (el) => {
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const t = labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent || "").join(" ");
      if (clean(t)) return clean(t);
    }
    const aria = el.getAttribute("aria-label");
    if (clean(aria)) return clean(aria);
    if (el.tagName === "INPUT" && /^(submit|button|reset)$/i.test(el.type)) return clean(el.value);
    if (el.tagName === "INPUT" && el.type === "image") return clean(el.alt);
    const txt = clean(el.innerText || el.textContent);
    if (txt) return txt;
    const img = el.querySelector("img[alt]");
    if (img && clean(img.alt)) return clean(img.alt);
    const svgTitle = el.querySelector("svg title");
    if (svgTitle && clean(svgTitle.textContent)) return clean(svgTitle.textContent);
    return clean(el.getAttribute("title"));
  };

  // ---------- interactive elements ----------
  const selector = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=menuitem], [role=tab], [onclick], [tabindex]:not([tabindex="-1"])';
  let all = Array.from(document.querySelectorAll(selector)).filter(isVisible);
  if (all.length > (opts.maxInteractive || 250)) {
    // Never drop what the visitor is looking at because the page has hundreds of links before it
    const onScreen = (el) => { const r = el.getBoundingClientRect(); return r.top < vh && r.bottom > 0 && r.left < vw && r.right > 0; };
    all = [...all.filter(onScreen), ...all.filter((el) => !onScreen(el))];
  }
  let counter = 0;
  const interactive = [];
  for (const el of all) {
    if (interactive.length >= (opts.maxInteractive || 250)) break;
    const r = rectOf(el);
    const rid = el.getAttribute("data-rid") || `${opts.ridPrefix || "r"}${++counter}`;
    el.setAttribute("data-rid", rid);
    const form = el.closest("form");
    const text = clean(el.innerText || el.value || "", 80);
    const name = accName(el);
    const st = getComputedStyle(el);
    const bg = st.backgroundColor;
    const buttonLike = el.tagName === "BUTTON" || el.getAttribute("role") === "button" || (bg && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent" && r.h >= 30);
    const inHeader = !!el.closest("header, nav, [role=banner], [role=navigation]");
    const inFooter = !!el.closest("footer, [role=contentinfo]");
    interactive.push({
      rid,
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role") || "",
      type: el.getAttribute("type"),
      text,
      name,
      ariaLabel: el.getAttribute("aria-label") || "",
      href: el.getAttribute("href"),
      ariaExpanded: el.getAttribute("aria-expanded"),
      iconOnly: !text && !!el.querySelector("svg, img, i, span[class*=icon]"),
      unlabeled: !name,
      inForm: !!form,
      formIsSearch: !!form && (form.getAttribute("role") === "search" || !!form.querySelector("input[type=search]") || /search/i.test(form.getAttribute("action") || "")),
      inHeader,
      inFooter,
      buttonLike: !!buttonLike,
      fontPx: parseFloat(st.fontSize) || 0,
      inViewport: r.vy < vh && r.vy + r.h > 0 && r.x < vw && r.x + r.w > 0,
      download: el.hasAttribute("download"),
      ...r,
    });
  }

  // ---------- a menu that isn't marked up as one ----------
  // Older sites build menus from tables or loose links. Only looked for when there's no <header>/<nav>
  // menu: a row of links along the top, or a column down one side with something else beside it.
  let looseMenu = 0;
  const pageLinks = interactive.filter((e) => e.tag === "a" && e.name && e.name.length <= 40 && !e.inFooter && !/^(#|javascript:|mailto:|tel:)/i.test(e.href || "") && (!/^(https?:)?\/\//i.test(e.href || "") || new URL(e.href, location.href).hostname.replace(/^www\./, "") === location.hostname.replace(/^www\./, "")));
  if (pageLinks.filter((e) => e.inHeader).length < 2) {
    const besideOther = (e) => {
      const link = document.querySelector(`[data-rid="${e.rid}"]`);
      const middle = document.elementFromPoint(vw / 2, e.vy + e.h / 2);
      return !!link && !!middle && !middle.contains(link);
    };
    // One link chopped into pieces ("Kj", "ø", "ret") is still one choice
    const distinct = (list) => list.filter((e, i) => e.name.length > 1 && list.findIndex((x) => x.href === e.href) === i);
    let best = [];
    for (const first of pageLinks) {
      if (first.vy >= 0 && first.vy < 250) {
        const row = distinct(pageLinks.filter((e) => Math.abs(e.vy - first.vy) <= 8));
        if (row.length >= 3 && row.length > best.length) best = row;
      }
    }
    let side = [];
    for (const first of pageLinks) {
      if (first.vy < 0 || first.vy >= vh || (first.x > vw * 0.25 && first.x < vw * 0.7)) continue;
      const column = [];
      for (const e of pageLinks.filter((x) => Math.abs(x.x - first.x) <= 4 && x.w < vw * 0.4 && x.vy >= first.vy).sort((a, b) => a.vy - b.vy)) {
        if (column.length && e.vy - column[column.length - 1].vy > 60) break;
        column.push(e);
      }
      const seen = column.filter((e) => e.vy + e.h < vh);
      if (distinct(column).length >= 5 && column.length > side.length && seen.filter(besideOther).length > seen.length / 2) side = column;
    }
    side = distinct(side);
    if (side.length > best.length * 2) best = side;
    for (const e of best) e.inMenu = true;
    looseMenu = best.length;
  }

  // ---------- headings & text ----------
  const headings = Array.from(document.querySelectorAll("h1,h2,h3")).filter(isVisible).slice(0, 25).map((h) => ({ level: Number(h.tagName[1]), text: clean(h.innerText, 120) }));
  // A heading only screen readers get (visually hidden) is not the same as no heading at all
  const hiddenH1 = Array.from(document.querySelectorAll("h1")).filter((h) => !isVisible(h) && getComputedStyle(h).display !== "none").map((h) => clean(h.textContent, 120)).find(Boolean) || null;
  const h1s = headings.filter((h) => h.level === 1).map((h) => h.text);
  const bodyText = clean(document.body ? document.body.innerText : "", 200000);
  const wordCount = bodyText ? bodyText.split(/\s+/).length : 0;

  // Is the page in English? Our word lists (About, Privacy, jargon) only work if it is.
  const EN = new Set("the and of to you your with our we is are this that from by have".split(" "));
  const OTHER = new Set("og til med av på som ikke eller der die das und ist mit für nicht le les et des une est pour avec dans el los las que por con una y het een van voor niet och att för är inte di che il per non della não uma com os para jest się na nie ve bir için".split(" "));
  const letters = bodyText.match(/\p{L}/gu) || [];
  const words = bodyText.toLowerCase().match(/\p{L}+/gu) || [];
  const hits = (set) => words.filter((w) => set.has(w)).length;
  const foreignScript = letters.length > 40 && letters.filter((c) => !/\p{Script=Latin}/u.test(c)).length / letters.length > 0.4;
  const declared = (document.documentElement.getAttribute("lang") || "").toLowerCase();
  const english = foreignScript ? false : hits(EN) + hits(OTHER) >= 6 ? hits(EN) * 1.5 >= hits(OTHER) : !declared || declared.startsWith("en");

  // Above-the-fold visible text (what a visitor reads in the first seconds)
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  let fold = "";
  const sizes = [];
  let node;
  let guard = 0;
  while ((node = walker.nextNode()) && guard++ < 20000) {
    const t = (node.textContent || "").trim();
    if (!t) continue;
    const el = node.parentElement;
    if (!el || !isVisible(el)) continue;
    const tag = el.tagName;
    if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
    const px = parseFloat(getComputedStyle(el).fontSize) || 16;
    sizes.push([px, t.length]);
    const r = el.getBoundingClientRect();
    if (r.top < vh && r.bottom > 0 && r.left < vw && r.right > 0 && fold.length < 900) fold += " " + t;
  }
  let totalChars = 0, smallChars = 0, tinyChars = 0, minPx = 999;
  for (const [px, n] of sizes) {
    totalChars += n;
    if (px < 14) smallChars += n;
    if (px < 12) tinyChars += n;
    if (n > 3 && px < minPx) minPx = px;
  }
  const sortedPx = sizes.slice().sort((a, b) => a[0] - b[0]);
  let acc = 0, medianPx = 16;
  for (const [px, n] of sortedPx) { acc += n; if (acc >= totalChars / 2) { medianPx = px; break; } }

  // ---------- overlays / popups ----------
  const overlays = [];
  for (const el of Array.from(document.querySelectorAll("body *"))) {
    const st = getComputedStyle(el);
    if (st.position !== "fixed" && st.position !== "sticky") continue;
    if (!isVisible(el)) continue;
    const r = el.getBoundingClientRect();
    const visW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
    const visH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
    const coverage = (visW * visH) / (vw * vh);
    if (coverage < 0.2) continue;
    if (el.closest("header") && r.height < vh * 0.25) continue; // sticky headers are normal
    const isModal = el.getAttribute("role") === "dialog" || el.getAttribute("aria-modal") === "true" || /modal|popup|overlay|newsletter|cookie|consent/i.test(el.className + " " + el.id);
    // Things that look like a pop-up in the styles but aren't one to a visitor:
    if (st.pointerEvents === "none") continue; // closed modal containers and decorative layers
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue; // hidden by a parent
    const isDialog = el.getAttribute("role") === "dialog" || el.getAttribute("aria-modal") === "true";
    if (st.position === "sticky" && !isDialog) continue; // sticky columns sit in the layout, beside the content
    const text = clean(el.innerText, 160);
    const fill = st.backgroundColor;
    const painted = text || st.backgroundImage !== "none" || (fill !== "transparent" && !/(,|\/) ?0\)$/.test(fill)) || el.matches("img, iframe, canvas, video") || el.querySelector("img, iframe, canvas, video");
    if (!painted) continue; // an empty, see-through layer
    // If nothing else is on the page, this IS the page (full-screen apps and games), not something covering it
    const wordsIn = clean(el.innerText, 200000).split(/\s+/).filter(Boolean).length;
    if (!isDialog && (el === document.body || wordCount - wordsIn < 5) && !document.querySelector("dialog[open]")) continue;
    overlays.push({ text, coverage: Math.round(coverage * 100), isModal, isFrame: el.tagName === "IFRAME", rid: el.querySelector("[data-rid]")?.getAttribute("data-rid") || null });
    if (overlays.length > 5) break;
  }

  // ---------- forms ----------
  const forms = Array.from(document.querySelectorAll("form")).filter(isVisible).slice(0, 6).map((f, i) => {
    f.setAttribute("data-form-idx", String(i));
    const fields = Array.from(f.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")).filter(isVisible).slice(0, 30).map((inp) => {
      const id = inp.id;
      const label = (id && document.querySelector(`label[for="${CSS.escape(id)}"]`)) || inp.closest("label");
      const labelText = clean(label ? label.innerText : "", 80);
      const name = accName(inp) || labelText;
      return {
        tag: inp.tagName.toLowerCase(),
        type: inp.getAttribute("type") || inp.tagName.toLowerCase(),
        name: inp.getAttribute("name") || "",
        label: labelText || clean(inp.getAttribute("aria-label"), 80),
        hasLabel: !!(labelText || clean(inp.getAttribute("aria-label")) || inp.getAttribute("aria-labelledby")),
        placeholder: inp.getAttribute("placeholder") || "",
        placeholderOnly: !labelText && !inp.getAttribute("aria-label") && !!inp.getAttribute("placeholder"),
        required: inp.required || inp.getAttribute("aria-required") === "true",
        autocomplete: inp.getAttribute("autocomplete") || "",
        accessibleName: name,
      };
    });
    const sig = (f.getAttribute("action") || "") + " " + fields.map((x) => x.name + " " + x.autocomplete + " " + x.label).join(" ");
    return {
      idx: i,
      action: f.getAttribute("action") || "",
      method: (f.getAttribute("method") || "get").toLowerCase(),
      isSearch: f.getAttribute("role") === "search" || fields.some((x) => x.type === "search") || /search|[?&]q=/i.test(f.getAttribute("action") || ""),
      hasPayment: /cc-number|card.?number|cvc|cvv|expir|iban|payment/i.test(sig),
      hasPassword: fields.some((x) => x.type === "password"),
      fields,
      submitText: clean((f.querySelector("button[type=submit], button:not([type]), input[type=submit]") || {}).innerText || (f.querySelector("input[type=submit]") || {}).value || "", 40),
    };
  });

  // ---------- trust signals ----------
  // All links on the page (not just the first interactive elements): footers of link-heavy pages hold
  // the about / privacy / contact links. rid is only known for links in the interactive list.
  const linkInfo = Array.from(document.querySelectorAll("a[href]")).slice(0, 3000).filter((a) => {
    const r = a.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && getComputedStyle(a).visibility !== "hidden";
  }).map((a) => ({
    text: clean(a.getAttribute("aria-label") || a.innerText || a.textContent || "", 80).toLowerCase(),
    href: (a.getAttribute("href") || "").toLowerCase(),
    inFooter: !!a.closest("footer, [role=contentinfo]"),
    inHeader: !!a.closest("header, nav, [role=banner], [role=navigation]"),
    rid: a.getAttribute("data-rid") || null,
  }));
  const findLink = (re) => {
    // The words, or the last part of the address (/about, /contact-us), not anywhere in either
      const l = linkInfo.find((x) => re.test(x.text)) || linkInfo.find((x) => re.test((x.href.split(/[?#]/)[0].replace(/\/$/, "").split("/").pop() || "").replace(/[-_.]/g, " ")) || (/^(mailto|tel):/.test(x.href) && re.test(x.href)));
    return l ? { text: l.text.slice(0, 50), href: l.href.slice(0, 200), location: l.inHeader ? "header/nav" : l.inFooter ? "footer" : "body", rid: l.rid } : null;
  };
  // Policies often open in a pop-up, from a button or a link without an address
  const findPolicy = (re, name) => {
    const link = findLink(re);
    if (link) return link;
    const el = Array.from(document.querySelectorAll("a:not([href]), button, [role=button], [role=link], summary")).find((e) => {
      const r = e.getBoundingClientRect();
      return r.width > 1 && r.height > 1 && getComputedStyle(e).visibility !== "hidden" && name.test(clean(e.getAttribute("aria-label") || e.innerText || "", 80));
    });
    return el ? { text: clean(el.getAttribute("aria-label") || el.innerText, 50).toLowerCase(), href: "", location: el.closest("header, nav, [role=banner], [role=navigation]") ? "header/nav" : el.closest("footer, [role=contentinfo]") ? "footer" : "body", rid: el.getAttribute("data-rid") || null } : null;
  };
  const trust = {
    about: findLink(/^about\b(?!.*\b(this|our|the) (blog|cookies?|ads?)\b)|^(learn )?more about us|who we are|our story|our team|where we came from|^this is \w+$|^(the |our )?company$|^company (info|information|details)/),
    contact: findLink(/\bcontact|get in touch|\bsupport\b|help ?desk/),
    privacy: findPolicy(/privacy/, /^(our |your )?privacy( (policy|notice|statement))?$/i),
    terms: findPolicy(/\bterms\b|\bconditions\b|\blegal\b/, /^(our )?(terms( (of (service|use|sale)|(and|&) conditions))?|legal( notice)?)$/i),
    pricing: findLink(/\b(pricing|prices?|plans|costs?)\b/),
    help: findLink(/\bhelp\b|\bfaqs?\b|\bsupport\b|how it works/),
    emails: (bodyText.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) || []).slice(0, 3),
    phones: (bodyText.match(/(\+?\d[\d\s().-]{7,}\d)/g) || []).slice(0, 3),
    copyrightYear: (bodyText.match(/(?:©|\(c\)|copyright)[^\d\n]{0,25}(?:\d{4}\s*[-–]\s*)?(\d{4})/i) || [])[1] || null,
    testimonials: /testimonial|reviews?|rated|trusted by|customers say|case stud/i.test(bodyText),
    https: location.protocol === "https:",
    social: linkInfo.filter((x) => /(twitter|x\.com|facebook|linkedin|instagram|youtube|tiktok|mastodon|github)\./.test(x.href)).length,
  };

  // ---------- jargon ----------
  const JARGON = ["synergy", "leverage", "paradigm", "holistic", "next-gen", "next generation", "cutting-edge", "best-in-class", "end-to-end", "seamless", "robust", "scalable", "disrupt", "empower", "ecosystem", "omnichannel", "blockchain", "web3", "ai-powered", "ai-driven", "frictionless", "world-class", "innovative", "revolutionary", "game-changing", "solutions", "platform", "stack", "api", "sdk", "saas", "b2b", "roi", "kpi", "workflow", "integrations", "deploy", "onboarding", "optimize", "unlock", "supercharge", "streamline", "turnkey", "mission-critical", "bleeding-edge", "agile"];
  const lower = bodyText.toLowerCase();
  const jargon = JARGON.filter((w) => new RegExp(`\\b${w.replace(/[-]/g, "[- ]")}\\b`).test(lower));

  // ---------- images ----------
  const imgs = Array.from(document.images).filter(isVisible);
  const imagesMissingAlt = imgs.filter((i) => !i.hasAttribute("alt")).length;

  // ---------- timing ----------
  const navEntry = performance.getEntriesByType("navigation")[0];
  const resources = performance.getEntriesByType("resource");
  const transferKB = Math.round((resources.reduce((s, r) => s + (r.transferSize || 0), 0) + (navEntry ? navEntry.transferSize || 0 : 0)) / 1024);

  // Skip links are usually invisible until focused, so look at the first in-page links in the DOM,
  // visible or not.
  const skipLink = Array.from(document.querySelectorAll('a[href^="#"]')).slice(0, 5).find((a) => /skip/i.test(a.textContent || ""))
    || Array.from(document.querySelectorAll("a, button")).slice(0, 15).find((a) => /^skip (to|navigation|nav|menu)\b/i.test(clean(a.getAttribute("aria-label") || a.textContent || "", 60)));

  // In old-style ("quirks mode") pages the body scrolls, and the <html> element only reports the window's size
  const scroller = document.scrollingElement || document.documentElement;
  const clips = (el) => /hidden|clip/.test(getComputedStyle(el).overflowX);
  const pageWidth = Math.max(scroller.scrollWidth, document.documentElement.scrollWidth);

  return {
    url: location.href,
    title: document.title,
    lang: document.documentElement.getAttribute("lang") || "",
    metaDescription: (document.querySelector('meta[name="description"]') || {}).content || "",
    hasViewportMeta: !!document.querySelector('meta[name="viewport"]'),
    h1s,
    hiddenH1,
    headings,
    wordCount,
    textSample: bodyText.slice(0, 6000),
    aboveFoldText: clean(fold, 900),
    viewport: { w: vw, h: vh },
    scrollHeight: Math.max(scroller.scrollHeight, document.documentElement.scrollHeight),
    horizontalOverflow: pageWidth > vw + 4,
    scrollsSideways: pageWidth > vw + 40 && !clips(document.documentElement) && !(document.body && clips(document.body)),
    scrollWidth: pageWidth,
    scrollX: Math.round(window.scrollX),
    looseMenu,
    english,
    fonts: { minPx: minPx === 999 ? null : minPx, medianPx, smallRatio: totalChars ? smallChars / totalChars : 0, tinyRatio: totalChars ? tinyChars / totalChars : 0 },
    interactive,
    overlays,
    forms,
    trust,
    jargon,
    images: imgs.length,
    imagesMissingAlt,
    skipLink: !!skipLink,
    timing: navEntry ? { dcl: Math.round(navEntry.domContentLoadedEventEnd), load: Math.round(navEntry.loadEventEnd), transferKB } : { dcl: null, load: null, transferKB },
  };
})
