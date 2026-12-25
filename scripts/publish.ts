import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite } from "./build-site.js";

/**
 * Prepares what goes into the public repository, from the last commit here:
 *   npm run publish:prepare -- <empty folder, or a checkout of the public repository>
 * It writes files and a release in <folder>-release. It never commits, pushes or uploads anything.
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** The only files that may become public. A new kind of file has to be added here on purpose. */
const APPROVED = [
  /^(README\.md|LICENSE|SECURITY\.md|Dockerfile|package(-lock)?\.json|tsconfig\.json|\.dockerignore|\.gitignore|\.env\.example|\.mcp\.json|test-accounts\.example\.json)$/,
  /^\.claude\/(agents\/[\w-]+|skills\/[\w-]+\/SKILL)\.md$/,
  /^(src|scripts)\/[\w/-]+\.ts$/, /^src\/engine\/inpage\.js$/, /^public\/[\w-]+\.(js|css|svg|html)$/, /^public\/fonts\/[\w-]+(\.woff2|-LICENSE\.txt)$/,
  /^test\/[\w/.-]+\.(ts|mts|html|svg|js|css)$/, /^calibration\/sites\.json$/, /^docs\/cafe\.png$/,
  /^site\/(index|report|own-report)\.html$/, /^site\/site\.(css|js)$/, /^site\/install\.sh$/, /^site\/example\/[\w-]+\.(html|css|js|svg)$/, /^site\/replay\/([\w.-]+\.jpg|run\.json)$/, /^site\/replay-idea\/run\.json$/,
];
const BINARY = /\.(woff2|png|jpg)$/;
const SECRETS: [RegExp, string][] = [
  [/sk-ant-[\w-]{8,}|sk-[A-Za-z0-9]{32,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abpr]-[\w-]{10,}/, "looks like a key"],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "contains a private key"],
  [/\/(Users|home)\/(?!you\/|user\b)[a-z][\w.-]+\//i, "names someone's folder"],
];
/** Made-up addresses used in tests and the example's own text. */
const FAKE_EMAIL = /@(?:[\w-]+\.)*(?:example|test|invalid)(?:\.(?:com|org|net))?$|^(?:bob@ex|contact@x)\.com$/i;

export function problems(file: string, content: Buffer): string[] {
  const out: string[] = [];
  if (!APPROVED.some((r) => r.test(file))) out.push("isn't on the approved list");
  if (BINARY.test(file)) return out;
  const text = content.toString("utf8").replace(/data:[\w/+-]+;base64,[A-Za-z0-9+/=]+/g, "");
  for (const [r, why] of SECRETS) if (r.test(text)) out.push(why);
  // Font licences name their authors, as they must
  if (!/-LICENSE\.txt$|package-lock\.json$/.test(file)) for (const m of text.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi)) if (!FAKE_EMAIL.test(m[0])) out.push(`contains the email address ${m[0]}`);
  return out;
}

export function prepare(out: string): string[] {
  const git = (...a: string[]) => execFileSync("git", a, { cwd: root, maxBuffer: 1 << 28 });
  if (git("status", "--porcelain").toString().trim()) throw new Error("Commit your changes first, so what's published is what's saved.");
  const files = git("ls-files", "-z").toString().split("\0").filter(Boolean);
  const found = files.flatMap((f) => {
    if (fs.lstatSync(path.join(root, f)).isSymbolicLink()) return [`${f} is a link`];
    return problems(f, fs.readFileSync(path.join(root, f))).map((p) => `${f} ${p}`);
  });
  if (found.length) throw new Error(`Nothing was prepared:\n  ${found.join("\n  ")}`);

  fs.mkdirSync(out, { recursive: true });
  const old = fs.readdirSync(out).filter((f) => f !== ".git");
  if (old.length && !fs.existsSync(path.join(out, ".git"))) throw new Error(`${out} isn't empty, and isn't the public repository.`);
  for (const f of old) fs.rmSync(path.join(out, f), { recursive: true });
  for (const f of files) {
    fs.mkdirSync(path.dirname(path.join(out, f)), { recursive: true });
    fs.copyFileSync(path.join(root, f), path.join(out, f));
  }

  // What people install: the app, without the website, tests or this script
  const release = `${out}-release`;
  fs.rmSync(release, { recursive: true, force: true });
  fs.mkdirSync(release);
  const app = files.filter((f) => !/^(site|test|docs)\/|^scripts\/(publish|build-site|build-example)\.ts$/.test(f)), tar = path.join(release, "ruthless-cafe.tar.gz");
  execFileSync("tar", ["-czf", tar, "--owner=0", "--group=0", "--numeric-owner", "-C", out, ...app]);
  fs.writeFileSync(`${tar}.sha256`, `${crypto.createHash("sha256").update(fs.readFileSync(tar)).digest("hex")}  ruthless-cafe.tar.gz\n`);

  // GitHub Pages serves the docs folder; the README's picture lives there too
  const picture = fs.readFileSync(path.join(out, "docs/cafe.png"));
  buildSite(path.join(out, "docs"));
  fs.writeFileSync(path.join(out, "docs/cafe.png"), picture);
  return files;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const to = process.argv[2];
  if (!to) throw new Error("Say where to put it: npm run publish:prepare -- <folder>");
  try {
    const files = prepare(path.resolve(to));
    console.log(`${files.length} files ready in ${to}, and a release in ${to}-release. Nothing has been published.`);
  } catch (e) {
    console.error((e as Error).message);
    process.exit(1);
  }
}
