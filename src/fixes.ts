import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";

/**
 * Fixing a website's code from the office. The fixer never works on the real files: the folder is copied
 * to `data/fixes/<id>/site`, only that copy is edited, and nothing reaches the real folder until the
 * person has read the changes and pressed Apply.
 *
 * before/  the files as they were copied (the backup Undo restores)
 * site/    the copy the fixer edits
 */
export class FixError extends Error {}
export interface Note { kind: "fixed" | "skipped" | "owner"; title: string; detail: string }
interface Applied { path: string; isNew: boolean; hash: string; madeDir?: string }
export interface Fix {
  id: string; auditId: string; url: string; folder: string; createdAt: string;
  status: "running" | "completed" | "failed";
  copied: number; leftOut: string[]; notes: Note[]; text: string; applied: Applied[];
}
export interface DiffLine { t: " " | "+" | "-" | "…"; s: string }
export interface Change { path: string; isNew: boolean; added: number; removed: number; lines: DiffLine[]; state: "ready" | "applied" | "changed-since" }

const MAX_FILES = 5000, MAX_BYTES = 60_000_000, MAX_FILE = 2_000_000;
const HEAVY = new Set(["node_modules", "bower_components", "__pycache__", "venv"]);
const SECRET = /\.(pem|key|p12|pfx|jks|keystore|ppk|sqlite3?|db)$|^id_(rsa|dsa|ecdsa|ed25519)|credential|service[-_]?account|secret/i;
const CODE = /\.(html?|css|scss|sass|less|m?[jt]sx?|vue|svelte|astro|php|erb|ejs|hbs|liquid|njk|pug|py|rb|mdx?)$/i;
/** Dot files hold settings and secrets (.env, .git, .npmrc), and none are needed to fix a page. */
const leaveOut = (name: string) => name.startsWith(".") || HEAVY.has(name) || SECRET.test(name);

const dirOf = (id: string) => path.join(config.dataDir, "fixes", id);
const record = (id: string) => path.join(dirOf(id), "fix.json");
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const readIf = (f: string): Buffer | null => { try { return fs.lstatSync(f).isFile() ? fs.readFileSync(f) : null; } catch { return null; } };
const inside = (child: string, parent: string) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

export function getFix(id: string): Fix | null {
  try { return JSON.parse(fs.readFileSync(record(id), "utf8")); } catch { return null; }
}
const save = (f: Fix) => fs.writeFileSync(record(f.id), JSON.stringify(f, null, 2));
export function setFixStatus(id: string, status: Fix["status"]): void {
  const f = getFix(id);
  if (f) save({ ...f, status });
}

/** The real path of a folder that's sensible to work on, or a FixError saying why not. */
export function checkFolder(input: string): string {
  const typed = input.trim().replace(/^(['"])(.*)\1$/, "$2").replace(/\\ /g, " ").replace(/^~(?=$|[/\\])/, os.homedir());
  if (!typed) throw new FixError("Choose the folder that holds your website's code first.");
  if (!path.isAbsolute(typed)) throw new FixError("Give the whole path, starting with / (or ~ for your home folder).");
  let dir: string;
  try {
    dir = fs.realpathSync.native(typed);
    if (!fs.statSync(dir).isDirectory()) throw new Error();
  } catch {
    throw new FixError("There's no folder at that path.");
  }
  const home = fs.realpathSync.native(os.homedir());
  const own = fs.realpathSync.native(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
  const personal = ["Desktop", "Documents", "Downloads", "Pictures", "Movies", "Music", "Public"].map((d) => path.join(home, d));
  if (inside(home, dir) || personal.includes(dir)) throw new FixError("That's a whole personal folder. Choose just the folder with your website's code.");
  if (inside(dir, own) || inside(own, dir)) throw new FixError("That's Ruthless's own folder. Choose your website's folder.");
  const system = /^(\/(private\/)?((etc|var)(\/|$)|tmp\/?$)|\/(usr|bin|sbin|lib\d*|boot|dev|proc|sys|run|root|System|Library|Applications)(\/|$)|[a-z]:\\(windows|program files|programdata))/i;
  if (!inside(dir, home) ? system.test(dir) || dir === path.parse(dir).root : inside(dir, path.join(home, "Library"))) throw new FixError("That's a system folder. Choose your website's folder.");
  const rel = inside(dir, home) ? path.relative(home, dir) : dir;
  if (rel.split(path.sep).some((p) => p.startsWith("."))) throw new FixError("That's a hidden folder. Choose your website's folder.");
  return dir;
}

interface Found { files: string[]; leftOut: string[] }
function walk(root: string): Found {
  const files: string[] = [], leftOut: string[] = [];
  let bytes = 0;
  const visit = (rel: string) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const p = path.join(rel, e.name);
      // Links could lead anywhere on the computer, so they're never followed
      if (e.isSymbolicLink() || leaveOut(e.name)) { leftOut.push(p); continue; }
      if (e.isDirectory()) { visit(p); continue; }
      if (!e.isFile()) continue;
      const { size } = fs.statSync(path.join(root, p));
      if (size > MAX_FILE) { leftOut.push(p); continue; }
      bytes += size;
      files.push(p);
      if (files.length > MAX_FILES || bytes > MAX_BYTES) throw new FixError(`That folder is too big (more than ${MAX_FILES} files or ${MAX_BYTES / 1e6} MB). Choose just the website's own code.`);
    }
  };
  visit("");
  return { files, leftOut };
}

export function createFix(auditId: string, url: string, input: string): Fix {
  const folder = checkFolder(input);
  const { files, leftOut } = walk(folder);
  if (!files.some((f) => CODE.test(f))) throw new FixError("There's no website code in that folder.");
  const id = randomUUID().slice(0, 8);
  for (const copy of ["before", "site"]) {
    for (const f of files) {
      const to = path.join(dirOf(id), copy, f);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(folder, f), to);
      if (copy === "site") fs.chmodSync(to, 0o644);
    }
  }
  const fix: Fix = { id, auditId, url, folder, createdAt: new Date().toISOString(), status: "running", copied: files.length, leftOut: leftOut.slice(0, 200), notes: [], text: "", applied: [] };
  save(fix);
  return fix;
}
export const siteCopy = (id: string) => fs.realpathSync(path.join(dirOf(id), "site"));

/** The fixer ends with one line per problem: `FIXED | problem | what changed`. */
export function parseNotes(text: string): Note[] {
  return [...text.matchAll(/^\W*(FIXED|SKIPPED|OWNER)\W*\|([^|\n]+)(?:\|(.*))?$/gm)].map((m) => ({ kind: m[1].toLowerCase() as Note["kind"], title: m[2].replace(/\*\*/g, "").trim(), detail: (m[3] ?? "").trim() }));
}
export function finishFix(id: string, text: string): void {
  const f = getFix(id);
  if (f) save({ ...f, status: "completed", notes: parseNotes(text), text: text.slice(0, 6000) });
}

// ---------------------------------------------------------------- changes
const isText = (b: Buffer) => !b.subarray(0, 8000).includes(0);
const CONTEXT = 3, MAX_CELLS = 4_000_000, MAX_SHOWN = 1500;

export function diffLines(a: string, b: string): DiffLine[] {
  const split = (s: string) => (s ? s.replace(/\n$/, "").split("\n") : []);
  const x = split(a), y = split(b);
  let start = 0, end = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const m = x.slice(start, x.length - end), n = y.slice(start, y.length - end);
  const mid: DiffLine[] = [];
  if (m.length * n.length > MAX_CELLS) mid.push(...m.map((s) => ({ t: "-" as const, s })), ...n.map((s) => ({ t: "+" as const, s })));
  else { // longest common subsequence
    const w = n.length + 1, t = new Uint32Array((m.length + 1) * w);
    for (let i = m.length - 1; i >= 0; i--) for (let j = n.length - 1; j >= 0; j--) t[i * w + j] = m[i] === n[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < m.length || j < n.length) {
      if (i < m.length && j < n.length && m[i] === n[j]) { mid.push({ t: " ", s: m[i++] }); j++; }
      else if (i < m.length && (j >= n.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) mid.push({ t: "-", s: m[i++] });
      else mid.push({ t: "+", s: n[j++] });
    }
  }
  const same = (s: string): DiffLine => ({ t: " ", s });
  return [...x.slice(0, start).map(same), ...mid, ...x.slice(x.length - end).map(same)];
}
/** Only the changed parts, with a few lines around each. */
function trim(all: DiffLine[]): DiffLine[] {
  const keep = new Set<number>();
  all.forEach((l, i) => { if (l.t !== " ") for (let k = i - CONTEXT; k <= i + CONTEXT; k++) keep.add(k); });
  const out: DiffLine[] = [];
  let gap = false;
  all.forEach((l, i) => {
    if (keep.has(i)) { if (gap) out.push({ t: "…", s: "" }); gap = false; out.push({ t: l.t, s: l.s.length > 400 ? `${l.s.slice(0, 400)}… (line shortened here)` : l.s }); }
    else gap = true;
  });
  return out.length > MAX_SHOWN ? [...out.slice(0, MAX_SHOWN), { t: "…", s: "The rest is too long to show here." }] : out;
}

/** What the fixer changed. Links, hidden files and secrets it might have created are ignored. */
export function changes(id: string): Change[] {
  const f = getFix(id);
  if (!f) return [];
  const site = path.join(dirOf(id), "site"), before = path.join(dirOf(id), "before");
  return walk(site).files.flatMap((p): Change[] => {
    const now = fs.readFileSync(path.join(site, p)), old = readIf(path.join(before, p));
    if (old?.equals(now)) return [];
    const all = isText(now) && (!old || isText(old)) ? diffLines(old?.toString("utf8") ?? "", now.toString("utf8")) : [{ t: "…" as const, s: "Not a text file." }];
    const real = readIf(path.join(f.folder, p));
    const done = f.applied.find((a) => a.path === p);
    const untouched = old ? !!real?.equals(old) : !fs.existsSync(path.join(f.folder, p));
    return [{ path: p, isNew: !old, added: all.filter((l) => l.t === "+").length, removed: all.filter((l) => l.t === "-").length, lines: trim(all), state: done ? "applied" : untouched ? "ready" : "changed-since" }];
  });
}

/** Where a file really is. Refuses if a folder on the way has become a link to somewhere else. */
function target(folder: string, p: string): string | null {
  const to = path.join(folder, p);
  let dir = path.dirname(to);
  while (!fs.existsSync(dir)) dir = path.dirname(dir);
  try { return inside(fs.realpathSync.native(dir), fs.realpathSync.native(folder)) && fs.realpathSync.native(folder) === folder ? to : null; } catch { return null; }
}
export interface Outcome { done: string[]; skipped: { path: string; why: string }[] }

export function applyFix(id: string, wanted: string[]): Outcome {
  const f = getFix(id);
  if (!f || f.status !== "completed") throw new FixError("This fix isn't finished.");
  const out: Outcome = { done: [], skipped: [] };
  for (const c of changes(id).filter((x) => wanted.includes(x.path) && x.state !== "applied")) {
    const to = c.state === "ready" && target(f.folder, c.path);
    if (!to) { out.skipped.push({ path: c.path, why: "It changed after the copy was made, so it was left alone." }); continue; }
    try {
      const data = fs.readFileSync(path.join(dirOf(id), "site", c.path));
      const madeDir = fs.mkdirSync(path.dirname(to), { recursive: true });
      // Noted first: if the write is interrupted, Undo still knows about the file
      f.applied.push({ path: c.path, isNew: c.isNew, hash: hash(data), ...(madeDir ? { madeDir } : {}) });
      save(f);
      fs.writeFileSync(to, data, c.isNew ? { flag: "wx" } : {});
      out.done.push(c.path);
    } catch (e) {
      f.applied = f.applied.filter((a) => a.path !== c.path);
      save(f);
      out.skipped.push({ path: c.path, why: `It couldn't be saved (${(e as NodeJS.ErrnoException).code ?? "error"}).` });
    }
  }
  return out;
}

export function undoFix(id: string): Outcome {
  const f = getFix(id);
  if (!f) throw new FixError("not found");
  const out: Outcome = { done: [], skipped: [] };
  for (const a of [...f.applied].reverse()) {
    const to = target(f.folder, a.path), now = to && readIf(to);
    if (!to || !now || hash(now) !== a.hash) { out.skipped.push({ path: a.path, why: "You've changed it since, so it was left alone." }); continue; }
    try {
      if (a.isNew) {
        fs.unlinkSync(to);
        // Folders made for it go too, if nothing else is in them
        for (let d = path.dirname(to); a.madeDir && inside(d, a.madeDir) && !fs.readdirSync(d).length; d = path.dirname(d)) fs.rmdirSync(d);
      } else fs.writeFileSync(to, fs.readFileSync(path.join(dirOf(id), "before", a.path)));
      f.applied = f.applied.filter((x) => x !== a);
      save(f);
      out.done.push(a.path);
    } catch (e) {
      out.skipped.push({ path: a.path, why: `It couldn't be restored (${(e as NodeJS.ErrnoException).code ?? "error"}).` });
    }
  }
  return out;
}

export const canPick = process.platform === "darwin";
/** The normal macOS folder window. Null when the person cancels. */
export function pickFolder(): Promise<string | null> {
  return new Promise((resolve) => {
    execFile("/usr/bin/osascript", ["-e", "activate", "-e", 'POSIX path of (choose folder with prompt "Choose the folder with your website\'s code")'], { timeout: 300_000 }, (err, out) => resolve(err ? null : out.trim() || null));
  });
}
