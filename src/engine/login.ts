import type { Page } from "playwright";
import { redact, type TestAccount } from "../security/testAccounts.js";
import { gotoSafe, settle, type SitePolicy } from "./browser.js";

/**
 * Signs in with the owner's test account. Run by the Ruthless server itself — the AI never sees the
 * password. Only during this step may the browser submit to the site; afterwards the context is
 * read-only (see SitePolicy in browser.ts). Every message returned is redacted.
 */
export interface LoginResult {
  ok: boolean;
  reason?: string;
  url?: string;
  title?: string;
}

const ERROR_TEXT = /(invalid|incorrect|wrong|failed|not found|doesn.t match|try again|locked|too many attempts)[^.\n]{0,80}/i;

export async function performLogin(page: Page, account: TestAccount, policy: SitePolicy): Promise<LoginResult> {
  policy.readOnlyHost = account.host;
  policy.allowPostPaths = account.allowPostPaths ?? [];
  policy.loginInProgress = true;
  const fail = (reason: string): LoginResult => ({ ok: false, reason: redact(reason, account), url: page.url() });
  try {
    const load = await gotoSafe(page, account.loginUrl);
    if (!load.ok && !load.status) return fail(`the login page didn't load (${load.error})`);
    const password = page.locator("input[type=password]:visible").first();
    try {
      await password.waitFor({ state: "visible", timeout: 8000 });
    } catch {
      return fail("no password field was found on the login page (check loginUrl in test-accounts.json)");
    }
    // the username/email field: the closest visible text-like input before the password field
    const found = await password.evaluate((pw) => {
      const scope = pw.closest("form") ?? document;
      const inputs = Array.from(scope.querySelectorAll("input")).filter((i) => {
        const t = (i.getAttribute("type") || "text").toLowerCase();
        const r = i.getBoundingClientRect();
        return ["text", "email", "tel", ""].includes(t) && r.width > 0 && r.height > 0 && !i.disabled;
      });
      const before = inputs.filter((i) => i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING);
      // (no named helper functions in here: this runs inside the page, where build helpers don't exist)
      const re = /user|email|login|name|account|id/i;
      const pick =
        [...before].sort(
          (a, b) =>
            (re.test(`${b.name} ${b.id} ${b.autocomplete} ${b.getAttribute("placeholder") ?? ""}`) ? 1 : 0) -
              (re.test(`${a.name} ${a.id} ${a.autocomplete} ${a.getAttribute("placeholder") ?? ""}`) ? 1 : 0) ||
            before.indexOf(b) - before.indexOf(a),
        )[0] ?? inputs[0];
      if (!pick) return false;
      pick.setAttribute("data-ruthless-user", "1");
      return true;
    });
    if (!found) return fail("no username or email field was found next to the password field");
    await page.locator("[data-ruthless-user='1']").fill(account.username);
    await password.fill(account.password);
    const before = page.url();
    const signedIn = async () => !(await password.isVisible().catch(() => false)) || page.url() !== before;
    await password.press("Enter");
    for (let i = 0; i < 20 && !(await signedIn()); i++) await page.waitForTimeout(500);
    if (!(await signedIn())) {
      // some forms ignore Enter: click the form's own submit button (server-controlled, not an AI click)
      const submit = page.locator("form:has(input[type=password]) button[type=submit], form:has(input[type=password]) input[type=submit], form:has(input[type=password]) button:not([type])").first();
      if (await submit.count()) {
        await submit.click({ timeout: 5000 }).catch(() => {});
        for (let i = 0; i < 20 && !(await signedIn()); i++) await page.waitForTimeout(500);
      }
    }
    await settle(page);
    if (await password.isVisible().catch(() => false)) {
      const body = (await page.locator("body").innerText().catch(() => "")) ?? "";
      const msg = ERROR_TEXT.exec(body)?.[0];
      return fail(msg ? `the site said: "${msg.trim()}"` : "still on the login page after submitting (wrong credentials, a CAPTCHA, or two-factor sign-in?)");
    }
    return { ok: true, url: page.url(), title: redact(await page.title(), account) };
  } catch (e) {
    return fail(`login failed: ${(e as Error).message.split("\n")[0]}`);
  } finally {
    policy.loginInProgress = false; // from here on, nothing on the site may be changed
  }
}
