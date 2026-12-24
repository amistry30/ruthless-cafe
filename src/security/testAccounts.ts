import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Optional test accounts for auditing logged-in pages, kept in a local, git-ignored file
 * (test-accounts.json, or TEST_ACCOUNTS_FILE). Keyed by the site's host:
 *
 *   { "your-site.com": { "loginUrl": "https://your-site.com/#/login",
 *                                    "username": "test-user", "password": "..." } }
 *
 * The password is only ever typed into the login page by the Ruthless server itself. It is never
 * shown to the AI, written to evidence or reports, or sent to any other host.
 */

const Account = z.object({
  loginUrl: z.string().url(),
  username: z.string().min(1),
  password: z.string().min(1),
  /** Paths on the site that only READ data but use POST (e.g. "/graphql"). Default: none. */
  allowPostPaths: z.array(z.string()).optional(),
});
export type TestAccount = z.infer<typeof Account> & { host: string };

const normHost = (h: string) => h.toLowerCase().replace(/^www\./, "");

export function testAccountsFile(): string {
  return path.resolve(process.env.TEST_ACCOUNTS_FILE ?? "./test-accounts.json");
}

/** Returns the test account for the audited site, or null. Invalid files raise a clear error. */
export function accountFor(siteUrl: string): TestAccount | null {
  const file = testAccountsFile();
  if (!fs.existsSync(file)) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${(e as Error).message}`);
  }
  const parsed = z.record(z.string(), Account).safeParse(raw);
  if (!parsed.success) throw new Error(`${path.basename(file)} has an invalid entry: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  const host = normHost(new URL(siteUrl).host);
  for (const [key, acct] of Object.entries(parsed.data)) {
    if (normHost(key) !== host) continue;
    // never type credentials into a page on another host
    if (normHost(new URL(acct.loginUrl).host) !== host) throw new Error(`Test account for ${key}: loginUrl must be on ${key} itself`);
    return { ...acct, host };
  }
  return null;
}

/** Removes any occurrence of secrets from text before it is shown to the AI or stored. */
export function redact(text: string, account: TestAccount | null): string {
  if (!account || account.password.length < 3) return text;
  return text.split(account.password).join("[password]");
}

export { normHost };
