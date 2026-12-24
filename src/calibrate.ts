import { randomUUID } from "node:crypto";
import { loadCalibrationConfig, saveCalibration, summarizeAudits, calibrationMarkdown } from "./calibration.js";
import * as db from "./db.js";
import { runAudit } from "./pipeline.js";
import { validateAuditTarget } from "./security/urlGuard.js";

/**
 * npm run calibrate -- [--runs 2] [--kind shop] [--sites path/to/sites.json]
 * Audits every reference site in calibration/sites.json the given number of times with the web-app
 * pipeline (AI provider if configured, otherwise heuristic mode), then reports bands, ordering and
 * the noise floor and saves them for progress reports. For the Claude Code subagents, use /calibrate.
 */
async function main() {
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const runs = Math.max(1, Math.min(5, Number(flag("--runs") ?? 2)));
  const cfg = loadCalibrationConfig(flag("--sites"), flag("--kind"));
  const ids: string[] = [];
  const skipped: { url: string; reason: string }[] = [];
  console.log(`Calibrating against ${cfg.sites.length} reference sites, ${runs} run(s) each…\n`);
  for (const site of cfg.sites) {
    let url: string;
    try {
      url = await validateAuditTarget(site.url);
    } catch (e) {
      skipped.push({ url: site.url, reason: (e as Error).message });
      continue;
    }
    for (let i = 1; i <= runs; i++) {
      const s = db.upsertSite(url, {});
      const id = randomUUID();
      db.createAudit(id, s.id, url);
      db.updateAudit(id, { status: "running" });
      process.stdout.write(`  ${site.url} run ${i}/${runs} … `);
      try {
        const report = await runAudit({ auditId: id, siteId: s.id, url, customTasks: [], competitorUrls: [] }, (stage, message, level) => db.appendLog(id, { at: new Date().toISOString(), stage, message, level }));
        ids.push(id);
        console.log(`${report.combinedScore}/100`);
      } catch (e) {
        db.updateAudit(id, { status: "failed", error: (e as Error).message.slice(0, 500), finished_at: new Date().toISOString() });
        console.log(`failed (${(e as Error).message.split("\n")[0].slice(0, 120)})`);
        if (!skipped.some((x) => x.url === site.url)) skipped.push({ url: site.url, reason: (e as Error).message.split("\n")[0].slice(0, 200) });
        break; // a site that can't be loaded won't load on the next run either
      }
    }
  }
  const report = summarizeAudits(ids, cfg, skipped);
  const file = saveCalibration(report);
  console.log(`\n${calibrationMarkdown(report)}\nSaved: ${file}`);
  if (report.verdict === "needs attention") process.exitCode = 2;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
