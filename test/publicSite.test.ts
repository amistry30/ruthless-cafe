import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildSite } from "../scripts/build-site.js";
import { problems } from "../scripts/publish.js";

process.env.ALLOW_PRIVATE_HOSTS = "127.0.0.1:4260";
const { pinProxy, publicLookup } = await import("../src/security/pinProxy.js");
const { privateIpReason } = await import("../src/security/urlGuard.js");
const root = path.resolve(import.meta.dirname, "..");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-"));

test("nothing private can be published", () => {
  const check = (file: string, text = "") => problems(file, Buffer.from(text));
  // Put together here, so this file doesn't look like it holds real ones
  const key = ["sk", "ant", "api03", "abcdefghijkl"].join("-"), email = ["someone", "bu.edu"].join("@"), home = ["", "Users", "someone", "code"].join("/");
  assert.match(check("src/a.ts", `const k = "${key}"`)[0], /key/);
  assert.match(check("README.md", `Write to ${email}`)[0], /email address/);
  assert.match(check("site/replay/run.json", `{"text":"${home}"}`)[0], /folder/);
  for (const f of ["data/ruthless.db", ".env", "notes.txt", "test-accounts.json", "src/.env", ".claude/settings.local.json", "docs/resume.pdf"]) assert.match(check(f)[0] ?? "", /approved list/, f);
  assert.deepEqual(check("src/a.ts", "tester@example.com"), []);
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { cwd: root }).toString().split("\0").filter((f) => f && !f.includes(".tmp.") && fs.existsSync(path.join(root, f)));
  assert.deepEqual(files.flatMap((f) => problems(f, fs.readFileSync(path.join(root, f))).map((p) => `${f} ${p}`)), [], "every file in the repository is fit to publish");
});

test("the public site loads nothing from elsewhere, and labels the made-up business", () => {
  const out = tmp();
  buildSite(out);
  const page = fs.readFileSync(path.join(out, "index.html"), "utf8");
  assert.match(page, /default-src 'none'/);
  for (const m of page.matchAll(/(?:src|href)="([^"]+)"/g)) {
    if (/^(https:|#|\.\/$)/.test(m[1])) assert.ok(!page.includes(`src="${m[1]}"`));
    else assert.ok(fs.existsSync(path.join(out, m[1])), `${m[1]} exists, and works in a subfolder`);
  }
  const example = fs.readdirSync(path.join(out, "example")).filter((f) => f.endsWith(".html"));
  assert.ok(example.length >= 5);
  for (const f of example) assert.match(fs.readFileSync(path.join(out, "example", f), "utf8"), /noindex[\s\S]*<b>made up<\/b>/);
  const run = JSON.parse(fs.readFileSync(path.join(out, "replay/run.json"), "utf8"));
  for (const e of run.events) {
    if (e.shot) assert.ok(fs.existsSync(path.join(out, "replay", e.shot)));
    if (e.agent === "researcher") assert.ok(!e.text && !e.shot);
  }
  // Real products aren't named or pictured in the idea example, and the maker's name isn't in the page's own report
  const idea = JSON.parse(fs.readFileSync(path.join(out, "replay-idea/run.json"), "utf8"));
  assert.ok(idea.events.some((e: { type: string }) => e.type === "cut") && idea.events.some((e: { type: string }) => e.type === "pick"));
  for (const e of idea.events) assert.ok(!e.shot && !e.url && !(e.agent === "researcher" && e.text));
  const own = fs.readFileSync(path.join(out, "own-report.html"), "utf8");
  assert.match(own, /graded its own page/);
  assert.match(own, /The maker's full name and city appear/);
  assert.match(page, /curl -fsSL https:\/\/amistry30\.github\.io\/ruthless-cafe\/install\.sh \| bash/);
  fs.rmSync(out, { recursive: true });
});

test("the browser's proxy connects only to public addresses", async () => {
  assert.ok(privateIpReason("::7f00:1") && privateIpReason("::1") && !privateIpReason("2606:4700::1111"));
  const looked = await new Promise((r) => publicLookup("localhost", { all: true }, (e) => r(e?.message)));
  assert.match(String(looked), /private\/reserved/, "a name that turns out to be private is refused when connecting");

  const site = http.createServer((req, res) => res.end(`${req.headers.host} ${req.url}`));
  const secret = http.createServer((_q, res) => res.end("secret"));
  await Promise.all([new Promise<void>((r) => site.listen(4260, "127.0.0.1", r)), new Promise<void>((r) => secret.listen(4261, "127.0.0.1", r))]);
  const port = Number(new URL(await pinProxy()).port);
  const get = (url: string) => new Promise<string>((resolve) => http.get({ port, host: "127.0.0.1", path: url, headers: { host: new URL(url).host } }, (r) => { let b = ""; r.on("data", (d) => (b += d)).on("end", () => resolve(r.statusCode === 403 ? "refused" : b)); }).on("error", () => resolve("refused")));
  const tunnel = (to: string) => new Promise<string>((resolve) => { const s = net.connect(port, "127.0.0.1", () => s.write(`CONNECT ${to} HTTP/1.1\r\nHost: ${to}\r\n\r\n`)); s.once("data", (d) => { resolve(d.toString().split("\r\n")[0]); s.destroy(); }); s.on("error", () => resolve("refused")); });
  assert.equal(await get("http://127.0.0.1:4260/a?b=1"), "127.0.0.1:4260 /a?b=1");
  assert.match(await tunnel("127.0.0.1:4260"), /200/);
  assert.equal(await get("http://127.0.0.1:4261/"), "refused");
  assert.equal(await get("http://169.254.169.254/latest/meta-data/"), "refused");
  for (const t of ["127.0.0.1:4261", "10.0.0.1:443", "[::1]:443", "localhost:443", "example.com:22"]) assert.match(await tunnel(t), /403/, t);
  site.close(); secret.close(); site.closeAllConnections(); secret.closeAllConnections();
});

test("the installer: first time, updates, and everything that can be missing", () => {
  const dir = tmp(), home = path.join(dir, "me"), bin = path.join(dir, "bin"), release = path.join(dir, "release"), app = path.join(dir, "app"), cafe = path.join(home, "Ruthless-Cafe");
  for (const d of [home, bin, release, path.join(app, ".claude")]) fs.mkdirSync(d, { recursive: true });
  const program = (name: string, body: string) => fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, { mode: 0o755 });
  // Only the ordinary commands are real; Node.js and Claude Code are stand-ins
  for (const c of ["bash", "uname", "curl", "tar", "gzip", "mktemp", "mkdir", "dirname", "grep", "cut", "cp", "mv", "rm", "date", "chmod", "sha256sum", "shasum", "cat"]) {
    const real = ["/usr/bin", "/bin"].map((d) => path.join(d, c)).find((f) => fs.existsSync(f));
    if (real) fs.symlinkSync(real, path.join(bin, c));
  }
  const node = `exec "${process.execPath}" "$@"`;
  program("npm", `echo "npm $*" >> "${dir}/npm.log"; [ ! -e "${dir}/npm-fails" ]`);
  const publish = (version: string) => {
    fs.writeFileSync(path.join(app, "package.json"), `{\n  "name": "ruthless",\n  "version": "${version}"\n}`);
    execFileSync("tar", ["-czf", path.join(release, "ruthless-cafe.tar.gz"), "-C", app, "."]);
    fs.writeFileSync(path.join(release, "ruthless-cafe.tar.gz.sha256"), `${crypto.createHash("sha256").update(fs.readFileSync(path.join(release, "ruthless-cafe.tar.gz"))).digest("hex")}  ruthless-cafe.tar.gz\n`);
  };
  // Fed in on stdin, the way `curl | bash` does it
  const install = (script = fs.readFileSync(path.join(root, "site/install.sh"), "utf8")) => {
    const r = spawnSync("bash", [], { input: script, env: { HOME: home, PATH: bin, PORT: "4269", RUTHLESS_RELEASE: `file://${release}`, RUTHLESS_NODE: `file://${dir}/nodejs`, TMPDIR: dir, RUTHLESS_NO_START: "1" } });
    return { ok: r.status === 0, said: r.stdout.toString() + r.stderr.toString() };
  };
  const version = () => JSON.parse(fs.readFileSync(path.join(cafe, "package.json"), "utf8")).version;
  const nothingLeft = () => assert.deepEqual(fs.readdirSync(home).filter((f) => f.includes(".new.")), [], "no half-finished folder is left behind");

  publish("1");
  // Nobody is at the keyboard here, so nothing extra is installed
  const script = fs.readFileSync(path.join(root, "site/install.sh"), "utf8");
  assert.match(install(script.replaceAll("/dev/tty", "/dev/null/none")).said, /need Claude Code first/);
  program("claude", "exit 0");
  assert.deepEqual(fs.readdirSync(home), [], "nothing is written until everything needed is there");

  // Without a recent Node.js, the cafe gets its own copy, but only the exact one that's expected
  const v = /NODE_VERSION=(\S+)/.exec(script)![1], own = path.join(dir, "own", "node", "bin"), kinds = ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"];
  fs.mkdirSync(own, { recursive: true });
  fs.mkdirSync(path.join(dir, "nodejs", v), { recursive: true });
  fs.writeFileSync(path.join(own, "node"), `#!/bin/bash\n${node}\n`, { mode: 0o755 });
  fs.copyFileSync(path.join(bin, "npm"), path.join(own, "npm"));
  const packed = path.join(dir, "node.tar.gz");
  execFileSync("tar", ["-czf", packed, "-C", path.join(dir, "own"), "node"]);
  for (const k of kinds) fs.copyFileSync(packed, path.join(dir, "nodejs", v, `node-${v}-${k}.tar.gz`));
  const expects = script.replace(/sum=[0-9a-f]{64}/g, `sum=${crypto.createHash("sha256").update(fs.readFileSync(packed)).digest("hex")}`);
  fs.renameSync(path.join(bin, "npm"), path.join(dir, "npm-aside"));
  assert.match(install().said, /Node\.js couldn't be downloaded/, "a Node.js with another checksum is refused");
  assert.deepEqual(fs.readdirSync(home), []);
  program("node", "exit 1"); // too old
  const bare = install(expects);
  assert.ok(bare.ok, bare.said);
  assert.ok(fs.existsSync(path.join(cafe, ".node/bin/node")));
  const alone = spawnSync(path.join(cafe, "Open Ruthless Cafe.command"), [], { cwd: "/", env: { HOME: home, PATH: bin } });
  assert.equal(alone.status, 0, String(alone.stderr));
  fs.rmSync(path.join(dir, "nodejs"), { recursive: true });
  assert.ok(install(expects).ok, "an update keeps using the copy that's there");
  assert.ok(fs.existsSync(path.join(cafe, ".node/bin/node")));
  for (const f of fs.readdirSync(home)) fs.rmSync(path.join(home, f), { recursive: true });
  fs.renameSync(path.join(dir, "npm-aside"), path.join(bin, "npm"));
  program("node", node);

  const cutShort = script;
  install(cutShort.slice(0, cutShort.length - 200));
  assert.deepEqual(fs.readdirSync(home), [], "a script that arrives cut short does nothing");

  const first = install();
  assert.ok(first.ok, first.said);
  assert.equal(version(), "1");
  assert.ok(fs.existsSync(path.join(cafe, ".claude/settings.local.json")));

  const opener = path.join(cafe, "Open Ruthless Cafe.command");
  const opened = spawnSync(opener, [], { cwd: "/", env: { HOME: home, PATH: bin } });
  assert.equal(opened.status, 0, String(opened.stderr));
  assert.match(fs.readFileSync(path.join(dir, "npm.log"), "utf8"), /npm run -s cafe\n$/, "double-clicking it opens the cafe");

  fs.mkdirSync(path.join(cafe, "data"));
  fs.writeFileSync(path.join(cafe, "data/run"), "mine");
  fs.writeFileSync(path.join(cafe, ".env"), "PORT=1");
  publish("2");
  fs.appendFileSync(path.join(release, "ruthless-cafe.tar.gz"), "x");
  assert.match(install().said, /arrived damaged/);
  fs.rmSync(path.join(release, "ruthless-cafe.tar.gz"));
  assert.match(install().said, /download didn't work/);
  publish("2");
  fs.writeFileSync(path.join(dir, "npm-fails"), "");
  assert.match(install().said, /Setting it up didn't work/);
  fs.rmSync(path.join(dir, "npm-fails"));
  assert.equal(version(), "1", "a failed update leaves the old one working");
  nothingLeft();

  const update = install();
  assert.ok(update.ok, update.said);
  assert.equal(version(), "2");
  assert.equal(fs.readFileSync(path.join(cafe, "data/run"), "utf8"), "mine");
  assert.equal(fs.readFileSync(path.join(cafe, ".env"), "utf8"), "PORT=1");
  assert.equal(fs.readdirSync(home).filter((f) => f.startsWith("Ruthless-Cafe-old-")).length, 1, "the old one is moved aside, not deleted");
  nothingLeft();

  fs.writeFileSync(path.join(cafe, "package.json"), "{}");
  assert.match(install().said, /something else at/);
  fs.rmSync(dir, { recursive: true });
});
