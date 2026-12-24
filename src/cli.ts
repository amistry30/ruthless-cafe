import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import * as db from "./db.js";
import { runAudit } from "./pipeline.js";
import { buildFixPrompts, fixPromptsMarkdown } from "./report/fixPrompts.js";
import { toMarkdown } from "./report/markdown.js";
import { validateAuditTarget } from "./security/urlGuard.js";

/** Usage: npm run audit -- <url> [--competitor <url>]... [--task "Find the price"]... */
async function main() {
  const args = process.argv.slice(2);
  const url = args.find((a, i) => !a.startsWith("--") && !["--competitor", "--task"].includes(args[i - 1]));
  if (!url) {
    console.error('Usage: npm run audit -- <url> [--competitor <url>] [--task "something to try"]');
    process.exit(1);
  }
  const pick = (flag: string) => args.flatMap((a, i) => (a === flag && args[i + 1] ? [args[i + 1]] : []));
  const target = await validateAuditTarget(url);
  const competitorUrls = await Promise.all(pick("--competitor").map(validateAuditTarget));
  const site = db.upsertSite(target, { customTasks: pick("--task"), competitorUrls });
  const id = randomUUID();
  db.createAudit(id, site.id, target);
  db.updateAudit(id, { status: "running" });
  const report = await runAudit(
    { auditId: id, siteId: site.id, url: target, customTasks: pick("--task").length ? pick("--task") : JSON.parse(site.custom_tasks), competitorUrls: competitorUrls.length ? competitorUrls : JSON.parse(site.competitor_urls) },
    (stage, msg, level) => {
      db.appendLog(id, { at: new Date().toISOString(), stage, message: msg, level });
      console.log(`[${stage}] ${msg}`);
    },
  );
  const audit = db.getAudit(id)!;
  const md = toMarkdown(report, JSON.parse(audit.evidence ?? "[]"), id);
  const out = path.join(db.auditDir(id), "report.md");
  fs.writeFileSync(out, md);
  const promptsOut = path.join(db.auditDir(id), "fix-prompts.md");
  fs.writeFileSync(promptsOut, fixPromptsMarkdown(buildFixPrompts(report, JSON.parse(audit.evidence ?? "[]"), id)));
  console.log(`\n${report.finalVerdict.verdict} — ${report.combinedScore}/100`);
  for (const p of report.personas) console.log(`  ${p.persona}: ${p.normalized}/100 (${p.verdict})`);
  if (report.progress) console.log(`  vs previous: ${report.progress.scoreDeltas.map((d) => `${d.persona} ${d.delta >= 0 ? "+" : ""}${d.delta}`).join(", ")}`);
  console.log(`\nReport: ${out}\nFix prompts for Claude Code: ${promptsOut}\nAudit id: ${id}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
