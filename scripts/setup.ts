import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, type LaunchOptions } from "playwright";
import { FALLBACK_CHANNELS, LAUNCH_ARGS } from "../src/engine/browser.js";

/**
 * `npm run setup` — gets the cafe ready on this computer in one go:
 *   1. checks Node.js
 *   2. finds a browser that actually starts here, in this order:
 *        a. Playwright's own Chromium (downloaded if needed)
 *        b. an installed Google Chrome / Microsoft Edge
 *        c. (macOS 12/13) the newest Chrome-for-Testing build, forced past Playwright's platform check
 *      and saves the choice to .env (BROWSER_CHANNEL / BROWSER_EXECUTABLE_PATH)
 *   3. checks that Claude Code is installed
 * Safe to run again at any time.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = path.join(root, ".env");
const isWin = process.platform === "win32";
const ok = (m: string) => console.log(`  ✓ ${m}`);
const info = (m: string) => console.log(`  · ${m}`);
const warn = (m: string) => console.log(`  ! ${m}`);

function run(cmd: string, args: string[], env: NodeJS.ProcessEnv = {}, quiet = false) {
  const r = spawnSync(isWin ? `${cmd}.cmd` : cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: quiet ? "pipe" : "inherit", encoding: "utf8", shell: isWin });
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}

async function launches(opts: LaunchOptions): Promise<string | null> {
  try {
    const b = await chromium.launch({ headless: true, args: LAUNCH_ARGS, timeout: 60_000, ...opts });
    const version = b.version();
    const page = await b.newPage();
    await page.setContent("<h1>ok</h1>");
    const text = await page.textContent("h1");
    await b.close();
    return text === "ok" ? version : null;
  } catch {
    return null;
  }
}

/** Sets (or removes, with value null) KEY=value lines in .env, creating it from .env.example if needed. */
function setEnv(values: Record<string, string | null>) {
  if (!fs.existsSync(envFile)) fs.copyFileSync(path.join(root, ".env.example"), envFile);
  let lines = fs.readFileSync(envFile, "utf8").split("\n");
  for (const [k, v] of Object.entries(values)) {
    lines = lines.filter((l) => !new RegExp(`^\\s*${k}\\s*=`).test(l));
    if (v !== null) lines.push(`${k}=${v}`);
  }
  fs.writeFileSync(envFile, lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n*$/, "\n"));
}

async function main() {
  console.log("\nSetting up Ruthless Cafe\n");

  // 1. Node.js
  const [maj, min] = process.versions.node.split(".").map(Number);
  if (maj < 22 || (maj === 22 && min < 13)) {
    warn(`Node.js ${process.versions.node} is too old — version 22.13 or newer is needed. Install the LTS version from https://nodejs.org, then run \`npm run setup\` again.`);
    process.exit(1);
  }
  ok(`Node.js ${process.versions.node}`);

  // 2. Browser
  console.log("\nFinding a browser for the audits (this can take a few minutes the first time)…");
  let chosen = "";
  const bundledInstall = run("npx", ["playwright", "install", "chromium"], {}, true);
  if (bundledInstall.ok) {
    const v = await launches({});
    if (v) {
      setEnv({ BROWSER_CHANNEL: null, BROWSER_EXECUTABLE_PATH: null });
      chosen = `Playwright's Chromium ${v}`;
    }
  } else {
    info(`Playwright's own Chromium isn't available here (${bundledInstall.out.trim().split("\n").at(-1) ?? "install failed"}).`);
  }

  if (!chosen) {
    for (const channel of FALLBACK_CHANNELS) {
      const v = await launches({ channel });
      if (v) {
        setEnv({ BROWSER_CHANNEL: channel, BROWSER_EXECUTABLE_PATH: null });
        chosen = `your installed ${channel === "chrome" ? "Google Chrome" : "Microsoft Edge"} ${v}`;
        break;
      }
    }
  }

  if (!chosen && process.platform === "darwin") {
    // Playwright only lists Chrome downloads for macOS 14+. Try the newest build anyway — it may still run here.
    const override = os.arch() === "arm64" ? "mac14-arm64" : "mac14";
    info("Trying the newest Chrome-for-Testing build on this macOS version…");
    const env = { PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: override };
    if (run("npx", ["playwright", "install", "chromium"], env, true).ok) {
      const p = run(process.execPath, ["-e", "process.stdout.write(require('playwright').chromium.executablePath())"], env, true).out.trim();
      const v = p && fs.existsSync(p) ? await launches({ executablePath: p }) : null;
      if (v) {
        setEnv({ BROWSER_CHANNEL: null, BROWSER_EXECUTABLE_PATH: p });
        chosen = `Chrome for Testing ${v}`;
      }
    }
  }

  if (!chosen) {
    warn("No browser could be started on this computer.");
    warn("Install Google Chrome from https://www.google.com/chrome/ (it keeps working on older macOS versions), then run `npm run setup` again.");
    process.exit(1);
  }
  ok(`Browser: ${chosen} (saved in .env)`);

  // 3. Claude Code
  const claude = run(isWin ? "where" : "which", ["claude"], {}, true);
  if (claude.ok) ok("Claude Code is installed");
  else {
    warn("Claude Code isn't installed yet. Install it with:");
    console.log(isWin ? "      irm https://claude.ai/install.ps1 | iex" : "      curl -fsSL https://claude.ai/install.sh | bash");
    console.log("    then open a new terminal window.");
  }

  if (process.env.RUTHLESS_INSTALLER) return; // it says what to do next itself
  console.log(`\nReady. Next, in this folder (${root}):`);
  console.log("  claude");
  console.log("  then type:  /audit https://your-site.com\n");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
