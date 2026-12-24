import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import type { Frame, Locator, Page } from "playwright";
import type { Evidence, PersonaId } from "../types.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const INPAGE_SRC = fs.readFileSync(path.join(here, "inpage.js"), "utf8").trim().replace(/;$/, "");
const require = createRequire(import.meta.url);
const AXE_SRC = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

export interface InteractiveEl {
  rid: string;
  tag: string;
  role: string;
  type: string | null;
  text: string;
  name: string;
  ariaLabel: string;
  href: string | null;
  ariaExpanded: string | null;
  iconOnly: boolean;
  unlabeled: boolean;
  inForm: boolean;
  formIsSearch: boolean;
  inHeader: boolean;
  /** in a menu found by its looks (see looseMenu) */
  inMenu?: boolean;
  inFooter: boolean;
  buttonLike: boolean;
  fontPx: number;
  inViewport: boolean;
  download: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  vy: number;
  /** inside an embedded frame (many pop-ups and cookie boxes are one), not the page itself */
  embedded?: boolean;
}

export interface FormInfo {
  idx: number;
  action: string;
  method: string;
  isSearch: boolean;
  hasPayment: boolean;
  hasPassword: boolean;
  submitText: string;
  fields: { tag: string; type: string; name: string; label: string; hasLabel: boolean; placeholder: string; placeholderOnly: boolean; required: boolean; autocomplete: string; accessibleName: string }[];
}

type TrustLink = { text: string; href: string; location: string; rid: string } | null;

export interface PageSnapshot {
  url: string;
  title: string;
  lang: string;
  metaDescription: string;
  hasViewportMeta: boolean;
  h1s: string[];
  /** main heading present in the code but not visible on screen */
  hiddenH1?: string | null;
  headings: { level: number; text: string }[];
  wordCount: number;
  textSample: string;
  aboveFoldText: string;
  viewport: { w: number; h: number };
  scrollHeight: number;
  horizontalOverflow: boolean;
  scrollWidth: number;
  /** a visitor really can (and must) scroll sideways to see the rest */
  scrollsSideways?: boolean;
  /** how far right the visitor has scrolled */
  scrollX?: number;
  /** links in a menu found by its looks, on pages without <header>/<nav> */
  looseMenu?: number;
  english?: boolean;
  fonts: { minPx: number | null; medianPx: number; smallRatio: number; tinyRatio: number };
  interactive: InteractiveEl[];
  /** buttons and links inside visible embedded frames; kept apart so another company's widget isn't graded as the site */
  embedded?: InteractiveEl[];
  overlays: { text: string; coverage: number; isModal: boolean; isFrame?: boolean; rid: string | null }[];
  forms: FormInfo[];
  trust: {
    about: TrustLink;
    contact: TrustLink;
    privacy: TrustLink;
    terms: TrustLink;
    pricing: TrustLink;
    help: TrustLink;
    emails: string[];
    phones: string[];
    copyrightYear: string | null;
    testimonials: boolean;
    https: boolean;
    social: number;
  };
  jargon: string[];
  images: number;
  imagesMissingAlt: number;
  skipLink: boolean;
  timing: { dcl: number | null; load: number | null; transferKB: number };
}

export async function snapshot(page: Page, opts: { maxInteractive?: number } = {}): Promise<PageSnapshot> {
  const snap = (await page.evaluate(`(${INPAGE_SRC})(${JSON.stringify({ maxInteractive: opts.maxInteractive ?? 250 })})`)) as PageSnapshot;
  const frames = await readFrames(page, snap.viewport);
  snap.embedded = frames.flatMap((f) => f.els);
  // A pop-up that is an embedded frame has no words of its own on the main page
  const wordy = frames.filter((f) => f.text).sort((a, b) => b.area - a.area)[0];
  const wordless = snap.overlays.find((o) => o.isFrame && !o.text) ?? snap.overlays.find((o) => !o.text);
  if (wordy && wordless) wordless.text = wordy.text.slice(0, 160);
  // An embedded frame with nothing in it to read or press isn't a pop-up to a visitor
  snap.overlays = snap.overlays.filter((o) => !o.isFrame || o.text || snap.embedded!.length);
  return snap;
}

/** Bot checks are never touched, so their controls aren't even offered. */
const CAPTCHA_FRAME = /recaptcha|hcaptcha|challenges\.cloudflare|captcha|arkoselabs|funcaptcha/i;
const frameIds = new WeakMap<Frame, number>();
let nextFrameId = 1;

async function readFrames(page: Page, vp: { w: number; h: number }): Promise<{ els: InteractiveEl[]; text: string; area: number }[]> {
  const read = async (frame: Frame) => {
    if (CAPTCHA_FRAME.test(frame.url())) return null;
    const el = await frame.frameElement();
    if (!(await el.isVisible())) return null;
    const box = await el.boundingBox(); // relative to the main page, also for nested frames
    if (!box || box.width < 60 || box.height < 30 || box.y >= vp.h || box.y + box.height <= 0 || box.x >= vp.w || box.x + box.width <= 0) return null;
    let id = frameIds.get(frame);
    if (!id) frameIds.set(frame, (id = nextFrameId++));
    const s = (await frame.evaluate(`(${INPAGE_SRC})(${JSON.stringify({ maxInteractive: 25, ridPrefix: `f${id}r` })})`)) as PageSnapshot;
    const els = s.interactive.map((e) => {
      const x = e.x + Math.round(box.x), vy = e.vy + Math.round(box.y);
      return { ...e, embedded: true, inHeader: false, inFooter: false, x, vy, y: vy, inViewport: vy < vp.h && vy + e.h > 0 && x < vp.w && x + e.w > 0 };
    });
    return { els, text: s.aboveFoldText, area: box.width * box.height };
  };
  // Ad-heavy pages can hold dozens of frames, and one can hang: cap both
  const found = await Promise.all(
    page.frames().filter((f) => f !== page.mainFrame()).slice(0, 20).map((f) => {
      let timer: NodeJS.Timeout;
      return Promise.race([read(f).catch(() => null), new Promise<null>((r) => { timer = setTimeout(() => r(null), 2000); })]).finally(() => clearTimeout(timer));
    }),
  );
  return found.filter((f) => f !== null);
}

/** Finds an element from a snapshot again, on the page or inside an embedded frame. */
export async function locateRid(page: Page, rid: string): Promise<Locator> {
  const sel = `[data-rid="${rid}"]`;
  if (/^f\d+r/.test(rid)) for (const f of page.frames()) if (`f${frameIds.get(f)}r` === rid.replace(/\d+$/, "")) return f.locator(sel).first();
  return page.locator(sel).first();
}

export interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  description: string;
  helpUrl: string;
  nodes: { target: string; html: string; summary: string }[];
}
export interface AxeSummary {
  violations: AxeViolation[];
  passes: string[];
  incomplete: string[];
  inapplicable: string[];
  error?: string;
}

export async function runAxe(page: Page): Promise<AxeSummary> {
  try {
    const has = await page.evaluate("typeof window.axe !== 'undefined'");
    if (!has) await page.evaluate(AXE_SRC);
    const res = (await page.evaluate(`window.axe.run(document, { resultTypes: ['violations'], runOnly: { type: 'tag', values: ['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa','best-practice'] } })`)) as {
      violations: { id: string; impact: string | null; help: string; description: string; helpUrl: string; nodes: { target: unknown[]; html: string; failureSummary?: string }[] }[];
      passes: { id: string }[];
      incomplete: { id: string }[];
      inapplicable: { id: string }[];
    };
    return {
      violations: res.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        description: v.description,
        helpUrl: v.helpUrl,
        nodes: v.nodes.slice(0, 6).map((n) => ({ target: String(n.target?.[0] ?? ""), html: n.html.slice(0, 200), summary: (n.failureSummary ?? "").slice(0, 300) })),
      })),
      passes: res.passes.map((p) => p.id),
      incomplete: res.incomplete.map((p) => p.id),
      inapplicable: res.inapplicable.map((p) => p.id),
    };
  } catch (e) {
    return { violations: [], passes: [], incomplete: [], inapplicable: [], error: (e as Error).message.slice(0, 200) };
  }
}

/** Collects evidence items with sequential IDs and writes screenshots to the audit directory. */
export class EvidenceLog {
  items: Evidence[] = [];
  private shotCount = 0;
  constructor(public readonly dir: string) {}

  add(e: Omit<Evidence, "id">): Evidence {
    const item = { ...e, id: `E${this.items.length + 1}` } as Evidence;
    this.items.push(item);
    return item;
  }

  async shot(page: Page, name: string, opts: { fullPage?: boolean; fullWidth?: boolean; maxHeight?: number } = {}): Promise<string | undefined> {
    const file = `${String(++this.shotCount).padStart(3, "0")}-${name.replace(/[^a-z0-9-]+/gi, "-").slice(0, 50)}.jpg`;
    try {
      if (opts.fullPage) {
        const [pageW, h] = (await page.evaluate("(() => { const s = document.scrollingElement || document.documentElement, d = document.documentElement; return [Math.max(s.scrollWidth, d.scrollWidth), Math.max(s.scrollHeight, d.scrollHeight)]; })()")) as [number, number];
        const w = Math.max(page.viewportSize()?.width ?? 1366, opts.fullWidth ? Math.min(pageW, 4000) : 0);
        await page.screenshot({ path: path.join(this.dir, file), type: "jpeg", quality: 65, fullPage: true, clip: { x: 0, y: 0, width: w, height: Math.min(h, opts.maxHeight ?? 5000) } });
      } else {
        await page.screenshot({ path: path.join(this.dir, file), type: "jpeg", quality: 70 });
      }
      return file;
    } catch {
      return undefined;
    }
  }

  /** What's on screen, small enough to be cheap to look at (about half the tokens) and still readable. */
  async glance(page: Page): Promise<string | undefined> {
    const size = page.viewportSize();
    if (!size) return undefined;
    try {
      const cdp = await page.context().newCDPSession(page);
      try {
        const [x, y] = (await page.evaluate("[scrollX, scrollY]")) as [number, number];
        const { data } = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 75, clip: { x, y, ...size, scale: size.width > 600 ? 0.75 : 1.3 } });
        return data;
      } finally {
        await cdp.detach().catch(() => {});
      }
    } catch {
      return undefined;
    }
  }

  byPersona(p: PersonaId) {
    return this.items.filter((i) => i.persona === p);
  }
}
