/**
 * Decides whether a simulated visitor may click something. We only ever navigate and open/close
 * UI. Anything that could spend money, contact a real person, change account state, or delete
 * data is refused and reported instead.
 */

export interface ClickCandidate {
  text: string;
  ariaLabel?: string;
  href?: string | null;
  tag: string;
  type?: string | null;
  inForm?: boolean;
  formIsSearch?: boolean;
  download?: boolean;
  role?: string | null;
  ariaExpanded?: string | null;
  /** inside an embedded frame (pop-up, cookie box, chat or payment widget) rather than the page itself */
  embedded?: boolean;
  /** true once signed in with the owner's read-only test account ("look, don't touch") */
  loggedIn?: boolean;
}

export interface GuardDecision {
  allowed: boolean;
  reason?: string;
  category?: "payment" | "contact-real-person" | "irreversible" | "account" | "form-submit" | "download" | "external-protocol" | "changes-data" | "embedded-widget";
}

const PAYMENT = /\b(buy|purchase|checkout|check out|pay|payment|place order|order now|add to (cart|bag|basket)|subscribe now|start (my )?subscription|donate|upgrade now|complete order|confirm order|book now|reserve now)\b/i;
const CONTACT = /\b(send( message)?|submit|post comment|reply|call now|request (a )?(call|quote|demo)|contact sales|book (a )?(call|demo|meeting)|chat with)\b/i;
const IRREVERSIBLE = /\b(delete|remove|cancel (my )?(account|subscription|order)|unsubscribe|deactivate|close account|reset|revoke|confirm)\b/i;
const ACCOUNT = /\b(log ?out|sign ?out)\b/i;
const PAYMENT_HOSTS = /(checkout\.stripe\.com|paypal\.com|pay\.google\.com|checkout\.shopify\.com|buy\.stripe\.com|squareup\.com\/checkout|klarna\.com|afterpay\.com)/i;
const DOWNLOAD_EXT = /\.(zip|exe|dmg|msi|pkg|apk|pdf|docx?|xlsx?|pptx?|iso|tar|gz|rar|7z)(\?|#|$)/i;

/** Words on buttons/links that change data inside an app (join, save, follow, …). */
const DATA_VERB = /\b(join|leave|rsvp|register|sign ?up|enrol+|apply|accept|decline|approve|reject|follow|unfollow|add|remove|invite|save|post|publish|share|like|unlike|favou?rite|bookmark|submit|send|request|attend|check ?in|book|cancel|update|edit|change|delete|confirm|upload|create|new|start|claim|redeem|mark|log (my )?hours|verify|vote|rate|review|report|block|mute|archive|restore|duplicate|assign|connect|disconnect|link|unlink|subscribe|unsubscribe|opt (in|out)|turn (on|off)|enable|disable)\b/i;
/** Buttons that only reveal or move around (safe while logged in). */
const NAV_ONLY = /^(menu|open menu|close( menu)?|more|show( more| less| filters?| details| all)?|hide( filters?| details)?|view( all| details| more)?|see( all| more| details)?|next|previous|prev|back|details|expand|collapse|filters?|sort( by)?|search|tab|page \d+|\d+|×|✕|x)$/i;

/** Buttons that only close a pop-up. */
const CLOSE_ONLY = /^(×|✕|✖|x|(close|dismiss|hide)( (this|the))?( (pop-?up|dialog|modal|window|banner|message|offer|form))?|no,? thanks|no thank you|not now|maybe later)$/i;
/** Answers to a cookie box, which often lives in an embedded frame. */
const CONSENT = /^((accept|allow|reject|decline|deny|refuse)( all)?( (optional|non-essential))?( cookies)?|(only )?(necessary|essential)( cookies)?( only)?|i agree|agree|got it|ok|okay)$/i;

export function judgeClick(c: ClickCandidate): GuardDecision {
  const label = `${c.text ?? ""} ${c.ariaLabel ?? ""}`.replace(/\s+/g, " ").trim();
  const href = c.href ?? "";

  if (/^(mailto|tel|sms|whatsapp|skype|facetime):/i.test(href)) {
    return { allowed: false, category: "contact-real-person", reason: `Opens ${href.split(":")[0]} — would contact a real person` };
  }
  const scheme = href.match(/^([a-z][a-z0-9+.-]*):/i)?.[1]?.toLowerCase();
  if (scheme && !["http", "https", "javascript"].includes(scheme)) {
    return { allowed: false, category: "external-protocol", reason: `Unsupported link type (${scheme}:)` };
  }
  if (c.download || DOWNLOAD_EXT.test(href)) return { allowed: false, category: "download", reason: "Starts a file download" };
  if (PAYMENT_HOSTS.test(href)) return { allowed: false, category: "payment", reason: "Leads to a payment provider" };
  if (PAYMENT.test(label)) return { allowed: false, category: "payment", reason: `"${label.slice(0, 60)}" looks like a purchase or payment step` };
  if (IRREVERSIBLE.test(label)) return { allowed: false, category: "irreversible", reason: `"${label.slice(0, 60)}" could be an irreversible action` };
  if (ACCOUNT.test(label)) return { allowed: false, category: "account", reason: "Changes account/session state" };

  const isSubmit = (c.tag === "button" && (c.type ?? "submit") === "submit" && c.inForm) || (c.tag === "input" && /submit|image/i.test(c.type ?? ""));
  if (isSubmit && !c.formIsSearch) {
    return { allowed: false, category: "form-submit", reason: "Submits a form (we never submit non-search forms)" };
  }
  if (CONTACT.test(label) && (c.inForm || c.tag === "button")) {
    return { allowed: false, category: "contact-real-person", reason: `"${label.slice(0, 60)}" would send a message or request to real people` };
  }
  if (c.embedded) {
    // Someone else's widget (pop-up, chat, payment box): close it or answer the cookie question, nothing more.
    const name = (c.text || c.ariaLabel || "").replace(/\s+/g, " ").trim();
    if (CLOSE_ONLY.test(name) || (!c.loggedIn && CONSENT.test(name))) return { allowed: true };
    return { allowed: false, category: "embedded-widget", reason: `"${name.slice(0, 60) || "this control"}" is inside an embedded box, where visitors may only close it or answer a cookie question` };
  }
  if (c.loggedIn) {
    // Look, don't touch: inside the app only navigation and show/hide controls may be used.
    if (DATA_VERB.test(label)) {
      return { allowed: false, category: "changes-data", reason: `"${label.slice(0, 60)}" would change data on the test account (look-don't-touch mode)` };
    }
    const realLink = c.tag === "a" && !!href && !/^(#|javascript:)/i.test(href);
    const disclosure = c.ariaExpanded != null || ["tab", "menuitem", "option", "link"].includes((c.role ?? "").toLowerCase()) || NAV_ONLY.test(label);
    if (!realLink && !disclosure && !(c.inForm && c.formIsSearch)) {
      return { allowed: false, category: "changes-data", reason: `"${label.slice(0, 60) || "this control"}" might change data, and the test account is look-don't-touch` };
    }
  }
  return { allowed: true };
}

export function isPaymentUrl(url: string): boolean {
  return PAYMENT_HOSTS.test(url) || /\/(checkout|payment|pay)(\/|\?|$)/i.test(url);
}
