import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Turns saved runs into what the public page shows. DATA_DIR=... npx tsx scripts/build-example.ts <what> <run id>
 *   made-up  an audit of the made-up business (site/example): site/replay and site/report.html
 *   own      an audit of the public page itself: site/own-report.html
 *   idea     a brainstorm for a made-up person: site/replay-idea
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [what, id] = process.argv.slice(2);
const { getRun, loadScene, runDir } = await import("../src/runs.js");
const { getAudit } = await import("../src/db.js");
const { toShareable } = await import("../src/report/share.js");
const HOME = "https://amistry30.github.io/ruthless-cafe/";
const brandLink = (html: string) => html.replace('alt="">Ruthless Cafe</div>', 'alt=""><a href="./" style="color:inherit;text-decoration:none">Ruthless Cafe</a></div>');

if (what === "idea") {
  const run = getRun("idea", id);
  if (!run || run.status !== "completed") throw new Error("That isn't a finished brainstorm.");
  // Real products didn't ask to be in an example, so their names, addresses and pictures are left out
  const names: [RegExp, string][] = [[/ such as SignUpGenius/g, ""], [/Team Carpools and HiveDrive/g, "two apps"]];
  const events = loadScene("idea", id).events.map(({ url: _u, shot: _s, ...e }) => {
    if (e.agent !== "researcher") return { ...e, text: e.text && names.reduce((t, [r, to]) => t.replace(r, to), e.text) };
    return { ...e, text: undefined, action: e.type === "visit" ? (e.ok ? "Opened a similar product" : "Couldn't open a page, so it doesn't count") : e.action };
  });
  if (/SignUp|TeamSnap|Taskade|HiveDrive|Team Carpools|https?:/i.test(JSON.stringify(events))) throw new Error("A real product is still named.");
  const out = path.join(root, "site/replay-idea");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "run.json"), JSON.stringify({ id: run.id, kind: "idea", title: run.title, status: run.status, createdAt: run.createdAt, events, rebuilt: false }));
  console.log(`${events.length} events`);
  process.exit();
}

if (what === "own") {
  const a = getAudit(id), folder = runDir("audit", id);
  if (!folder || !a?.report || a.url !== HOME) throw new Error("That isn't a finished audit of the public page.");
  const note = `<p class="card">The cafe graded its own page, and this is what it said. Nothing was softened. The only change is that the maker's full name was taken out. The page has been edited since, so some of these problems may be fixed.</p>`;
  const html = brandLink(toShareable(JSON.parse(a.report), JSON.parse(a.evidence ?? "[]"), folder))
    .replace(/The name [A-Z]\w+ [A-Z]\w+ and [A-Z]\w+ appear/g, "The maker's full name and city appear")
    .replace(/Made by [A-Z]\w+ [A-Z]\w+, a student/g, "Made by (name), a student")
    .replace("</h1>", `</h1>\n${note}`);
  fs.writeFileSync(path.join(root, "site/own-report.html"), html);
  console.log(`own report ${Math.round(html.length / 1024)} KB`);
  process.exit();
}

if (what !== "made-up") throw new Error("Say which: made-up, own or idea.");
const dir = runDir("audit", id), run = getRun("audit", id), a = getAudit(id);
if (!dir || !run || !a?.report || !new URL(a.url).hostname.endsWith(".example")) throw new Error("That isn't a finished audit of a made-up (.example) site.");

const out = path.join(root, "site/replay");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
// The researcher looks at real businesses. They didn't ask to be in an example, so none of that is shown.
const events = loadScene("audit", id).events.filter((e) => e.agent !== "researcher" || e.type === "enter").map((e) => (e.agent === "researcher" ? { ...e, text: undefined, action: "Looking for similar sites" } : e));
for (const f of new Set(events.map((e) => e.shot).filter((f): f is string => !!f))) fs.copyFileSync(path.join(dir, f), path.join(out, path.basename(f)));
fs.writeFileSync(path.join(out, "run.json"), JSON.stringify({ ...run, events, rebuilt: false }));

const report = JSON.parse(a.report);
report.competitors = { ...report.competitors, performed: false, competitors: [], differentiation: "" };
report.limitations = report.limitations.filter((l: string) => !l.startsWith("Originality was not scored"));
const note = `<p class="card">This is an example. Tansy Bend isn't a real business: <a href="example/index.html">its website</a> was made bad on purpose, then graded like any other. The search for similar businesses couldn't run for this example, so ignore the points for originality.</p>`;
const html = brandLink(toShareable(report, JSON.parse(a.evidence ?? "[]"), dir))
  .replaceAll(/https:\/\/(?:www\.)?tansybend\.example\/([\w.-]*)/g, (_, p) => `example/${p || "index.html"}`)
  .replace("</h1>", `</h1>\n${note}`);
fs.writeFileSync(path.join(root, "site/report.html"), html);
console.log(`${events.length} events, ${fs.readdirSync(out).length - 1} pictures, report ${Math.round(html.length / 1024)} KB`);
