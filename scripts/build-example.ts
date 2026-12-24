import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Turns one saved audit of the made-up business (site/example) into what the public page shows:
 * site/replay (the recorded run) and site/report.html.
 *   DATA_DIR=... npx tsx scripts/build-example.ts <audit id>
 */
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [id] = process.argv.slice(2);
const { getRun, loadScene, runDir } = await import("../src/runs.js");
const { getAudit } = await import("../src/db.js");
const { toShareable } = await import("../src/report/share.js");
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
const html = toShareable(report, JSON.parse(a.evidence ?? "[]"), dir)
  .replaceAll(/https:\/\/(?:www\.)?tansybend\.example\/([\w.-]*)/g, (_, p) => `example/${p || "index.html"}`)
  .replace("</h1>", `</h1>\n${note}`)
  .replace('alt="">Ruthless Cafe</div>', 'alt=""><a href="./" style="color:inherit;text-decoration:none">Ruthless Cafe</a></div>');
fs.writeFileSync(path.join(root, "site/report.html"), html);
console.log(`${events.length} events, ${fs.readdirSync(out).length - 1} pictures, report ${Math.round(html.length / 1024)} KB`);
