import { botWallReason } from "./botWall.js";
import { chromium, type Browser, type BrowserContext, type LaunchOptions, type Page } from "playwright";
import { config } from "../config.js";
import { assertPublicUrl, BlockedUrlError } from "../security/urlGuard.js";
import { pinProxy } from "../security/pinProxy.js";
import { isPaymentUrl } from "../security/actionGuard.js";
import { normHost } from "../security/testAccounts.js";

/**
 * Per-context rules for a logged-in test account ("look, don't touch"). Mutable: the login step
 * opens a short window for the sign-in itself, then every write to the site is blocked.
 */
export interface SitePolicy {
  /** host of the audited site; once set, requests that could change data there are blocked */
  readOnlyHost?: string;
  /** true only while the Ruthless server itself is submitting the login form */
  loginInProgress?: boolean;
  /** POST paths the owner declared as read-only (e.g. "/graphql"); default none */
  allowPostPaths?: string[];
}
const SAFE_METHODS = ["GET", "HEAD", "OPTIONS"];

export interface NetworkLog {
  blocked: { url: string; reason: string }[];
  failed: { url: string; status?: number; error?: string; type: string }[];
  consoleErrors: string[];
  safetyStops: string[];
}

export const DESKTOP = { width: 1366, height: 850 };
export const MOBILE = { width: 390, height: 844 };

export const LAUNCH_ARGS = [
  "--disable-dev-shm-usage",
  "--no-first-run",
  "--disable-background-networking",
  "--disable-sync",
  "--disable-extensions",
  "--disable-component-update",
  "--disable-default-apps",
  // video calls would otherwise send packets straight to any address, past our proxy
  "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  "--webrtc-ip-handling-policy=disable_non_proxied_udp",
  // keep the browser from talking to anything on the LAN by itself
  "--disable-features=MediaRouter,DialMediaRouteProvider,AutofillServerCommunication,OptimizationHints",
];

/** Installed browsers tried, in order, when Playwright's own Chromium isn't available. */
export const FALLBACK_CHANNELS = ["chrome", "msedge"] as const;

/**
 * Playwright turns Chromium's sandbox off unless asked. We open strangers' websites on people's own
 * computers, so it's on wherever it works. Some Linux systems and containers don't allow it.
 */
let sandboxWorks = process.platform !== "linux" || process.getuid?.() !== 0;
async function launchSandboxed(options: LaunchOptions): Promise<Browser> {
  if (sandboxWorks) {
    try {
      return await chromium.launch({ ...options, chromiumSandbox: true });
    } catch (e) {
      if (process.platform !== "linux" || !/sandbox/i.test((e as Error).message)) throw e;
      sandboxWorks = false;
      console.error("This Linux system doesn't let the browser use its sandbox, so audits run without that extra protection.");
    }
  }
  return chromium.launch(options);
}

/**
 * Launches the audit browser. Uses BROWSER_EXECUTABLE_PATH or BROWSER_CHANNEL when set (see
 * `npm run setup`); otherwise Playwright's own Chromium, falling back to an installed Google Chrome
 * or Microsoft Edge — e.g. on macOS 12/13, for which Playwright no longer ships Chromium.
 */
export async function launchBrowser(): Promise<Browser> {
  const base = {
    headless: true,
    proxy: { server: config.security.browserProxy || (await pinProxy()) },
    args: LAUNCH_ARGS,
  };
  if (config.browser.executablePath) return launchSandboxed({ ...base, executablePath: config.browser.executablePath });
  if (config.browser.channel) return launchSandboxed({ ...base, channel: config.browser.channel });
  try {
    return await launchSandboxed(base);
  } catch (bundledError) {
    for (const channel of FALLBACK_CHANNELS) {
      try {
        return await launchSandboxed({ ...base, channel });
      } catch {
        // not installed — try the next one
      }
    }
    const reason = (bundledError as Error).message.split("\n")[0];
    throw new Error(`No browser could be started (${reason}). Run \`npm run setup\` in the cafe's folder; it finds or installs a browser that works on this computer.`);
  }
}

/**
 * Creates an isolated, guarded context. Each persona / journey gets a fresh one: no cookies,
 * storage, or service workers carried between them. Every request is checked by the SSRF guard.
 */
export async function newGuardedContext(
  browser: Browser,
  net: NetworkLog,
  kind: "desktop" | "mobile",
  policy?: SitePolicy,
): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    viewport: kind === "desktop" ? DESKTOP : MOBILE,
    deviceScaleFactor: kind === "desktop" ? 1 : 2,
    isMobile: kind === "mobile",
    hasTouch: kind === "mobile",
    userAgent:
      kind === "mobile"
        ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1 RuthlessAudit/1.0"
        : undefined,
    serviceWorkers: "block", // so every request goes through our router
    acceptDownloads: false,
    permissions: [], // no geolocation / notifications / camera
    javaScriptEnabled: true,
    locale: "en-US",
  });
  ctx.setDefaultNavigationTimeout(config.audit.navTimeoutMs);
  ctx.setDefaultTimeout(10_000);

  await ctx.route("**/*", async (route) => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith("data:") || url.startsWith("blob:")) return route.continue();
    try {
      await assertPublicUrl(url);
    } catch (e) {
      const reason = e instanceof BlockedUrlError ? e.reason : String(e);
      net.blocked.push({ url: url.slice(0, 300), reason });
      return route.abort("blockedbyclient");
    }
    const method = req.method();
    let host = "";
    try {
      host = normHost(new URL(url).host);
    } catch {
      /* not a URL with a host */
    }
    const onSite = !!policy?.readOnlyHost && host === policy.readOnlyHost;
    if (onSite && policy!.loginInProgress) return route.continue(); // the sign-in itself
    if (onSite && !SAFE_METHODS.includes(method)) {
      const p = new URL(url).pathname;
      if (!req.isNavigationRequest() && method === "POST" && policy!.allowPostPaths?.includes(p)) return route.continue();
      net.safetyStops.push(`Blocked a ${method} request to ${p} — the test account is look-don't-touch, so nothing on the site may be changed.`);
      net.blocked.push({ url: url.slice(0, 300), reason: "write request while logged in (read-only test account)" });
      return route.abort("blockedbyclient");
    }
    if (req.isNavigationRequest()) {
      if (!SAFE_METHODS.includes(method)) {
        const msg = `Blocked a ${method} form submission to ${url.slice(0, 200)} — we never submit real forms.`;
        net.safetyStops.push(msg);
        net.blocked.push({ url, reason: "non-GET navigation (form submission)" });
        return route.abort("blockedbyclient");
      }
      if (isPaymentUrl(url)) {
        net.safetyStops.push(`Stopped before a payment/checkout page: ${url.slice(0, 200)}`);
        net.blocked.push({ url, reason: "payment or checkout page" });
        return route.abort("blockedbyclient");
      }
      // Proxies often refuse plain http:// pages, and their error would be blamed on the site. Ordinary
      // Chrome tries the secure address of such links first, so behind a proxy we do too.
      if (config.security.browserProxy && url.startsWith("http://")) return route.fulfill({ status: 307, headers: { location: url.replace("http://", "https://") } });
    }
    return route.continue();
  });

  await ctx.routeWebSocket(/.*/, async (ws) => {
    try {
      await assertPublicUrl(ws.url(), { allowWebsocket: true });
      if (policy?.readOnlyHost && normHost(new URL(ws.url()).host) === policy.readOnlyHost) {
        // live connections can carry writes; they stay closed while using a read-only test account
        net.blocked.push({ url: ws.url(), reason: "websocket to the site while logged in (read-only test account)" });
        ws.close();
        return;
      }
      ws.connectToServer();
    } catch (e) {
      net.blocked.push({ url: ws.url(), reason: e instanceof BlockedUrlError ? e.reason : "websocket blocked" });
      ws.close();
    }
  });

  ctx.on("page", (p) => attachPageListeners(p, net));
  return ctx;
}

function attachPageListeners(page: Page, net: NetworkLog) {
  page.on("console", (m) => {
    if (m.type() === "error" && net.consoleErrors.length < 50) net.consoleErrors.push(m.text().slice(0, 300));
  });
  page.on("pageerror", (e) => {
    if (net.consoleErrors.length < 50) net.consoleErrors.push(`Uncaught: ${e.message.slice(0, 300)}`);
  });
  page.on("response", (r) => {
    if (r.status() >= 400 && net.failed.length < 100) net.failed.push({ url: r.url().slice(0, 300), status: r.status(), type: r.request().resourceType() });
  });
  page.on("requestfailed", (r) => {
    const err = r.failure()?.errorText ?? "";
    if (err.includes("BLOCKED_BY_CLIENT")) return;
    if (net.failed.length < 100) net.failed.push({ url: r.url().slice(0, 300), error: err, type: r.resourceType() });
  });
  page.on("dialog", (d) => d.dismiss().catch(() => {}));
}

export function newNetworkLog(): NetworkLog {
  return { blocked: [], failed: [], consoleErrors: [], safetyStops: [] };
}

/** The reason, if the page now showing is a bot check rather than the site. */
export async function detectBotWall(page: Page, headers?: Record<string, string>): Promise<string | null> {
  const p = await page.evaluate(() => ({ title: document.title, text: (document.body?.innerText ?? "").slice(0, 5000) })).catch(() => null);
  return p ? botWallReason({ ...p, headers }) : null;
}

export async function gotoSafe(page: Page, url: string): Promise<{ ok: boolean; status?: number; error?: string; blocked?: boolean; botWall?: boolean; loadMs: number }> {
  const t0 = Date.now();
  try {
    const resp = await page.goto(url, { waitUntil: "domcontentloaded" });
    // A redirect our guard refused leaves the navigation stuck on the 3xx response (Chromium shows
    // an error page). Treat it as a hard failure rather than auditing the error page.
    const status = resp?.status();
    let blockedReason: string | undefined;
    if (status && status >= 300 && status < 400) blockedReason = `redirect to ${resp?.headers()["location"] ?? "another address"} was blocked by the safety guard`;
    if (!blockedReason) {
      try {
        await assertPublicUrl(page.url());
      } catch (e) {
        blockedReason = e instanceof BlockedUrlError ? e.reason : "blocked address";
      }
    }
    if (blockedReason) return { ok: false, status, blocked: true, error: `Blocked: ${blockedReason}`, loadMs: Date.now() - t0 };
    await page.waitForLoadState("load", { timeout: 12_000 }).catch(() => {});
    await page.waitForLoadState("networkidle", { timeout: 4_000 }).catch(() => {});
    // Same-document navigation (e.g. #/route in a single-page app) has no HTTP response.
    // It succeeded if the browser is now at the requested URL.
    // The app's router may legitimately redirect (e.g. #/discover → #/login), so that still counts as loaded.
    if (!resp) {
      await page.waitForTimeout(600); // let the client-side router render
      return { ok: true, loadMs: Date.now() - t0 };
    }
    const loadMs = Date.now() - t0;
    if (await detectBotWall(page, resp.headers())) {
      // Some checks let ordinary browsers through by themselves after a few seconds. Wait once, do nothing else.
      await page.waitForTimeout(6_000);
      const wall = await detectBotWall(page);
      if (wall) return { ok: false, status, botWall: true, error: wall, loadMs };
      return { ok: true, loadMs };
    }
    return { ok: resp.status() < 400, status, loadMs };
  } catch (e) {
    return { ok: false, error: (e as Error).message.split("\n")[0].slice(0, 200), loadMs: Date.now() - t0 };
  }
}

export async function settle(page: Page) {
  await page.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 3_000 }).catch(() => {});
  await page.waitForTimeout(400);
}
