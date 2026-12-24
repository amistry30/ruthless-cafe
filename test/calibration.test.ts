import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type http from "node:http";

/** Calibration against the two sample sites (deliberately bad v1, improved v2), heuristic mode. */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ruthless-cal-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.AI_PROVIDER = "none";
process.env.ALLOW_PRIVATE_HOSTS = "127.0.0.1:4220,127.0.0.1:4221";
process.env.TEST_ACCOUNTS_FILE = path.join(tmp, "none.json");

const { startSampleSite } = await import("./sample-site/serve.js");
const db = await import("../src/db.js");
const { runAudit } = await import("../src/pipeline.js");
const cal = await import("../src/calibration.js");

const BAD = "http://127.0.0.1:4220/";
const GOOD = "http://127.0.0.1:4221/";
const cfg = {
  bands: { good: [65, 100] as [number, number], mixed: [40, 75] as [number, number], poor: [0, 40] as [number, number] },
  sites: [
    { url: GOOD, expect: "good" as const, why: "improved sample" },
    { url: BAD, expect: "poor" as const, why: "deliberately flawed sample" },
    { url: "https://unreachable.example/", expect: "good" as const, why: "never audited", optional: true },
  ],
};
let servers: http.Server[] = [];
const ids: string[] = [];

async function audit(url: string) {
  const site = db.upsertSite(url, {});
  const id = randomUUID();
  db.createAudit(id, site.id, url);
  const report = await runAudit({ auditId: id, siteId: site.id, url, customTasks: [], competitorUrls: [] }, () => {});
  return { id, report };
}

before(async () => {
  servers = [await startSampleSite(4220, "v1"), await startSampleSite(4221, "v2")];
});
after(() => servers.forEach((s) => s.close()));

test("calibration: bands, ordering and noise floor from repeated audits", { timeout: 300_000 }, async () => {
  for (const url of [BAD, GOOD]) for (let i = 0; i < 2; i++) ids.push((await audit(url)).id);
  const r = cal.summarizeAudits(ids, cfg);
  assert.equal(r.mode, "heuristic");
  assert.equal(r.sites.length, 2);
  assert.ok(r.sites.every((s) => s.scores.length === 2));
  assert.ok(r.sites.find((s) => s.url === BAD)!.inBand, "bad site lands in the poor band");
  assert.ok(r.sites.find((s) => s.url === GOOD)!.inBand, "improved site lands in the good band");
  assert.ok(r.orderingOk);
  assert.equal(r.noiseFloor, 0, "heuristic mode is deterministic");
  assert.deepEqual(r.skipped.map((s) => s.url), ["https://unreachable.example/"]);
  assert.equal(r.verdict, "calibrated", r.issues.join("; "));
  const md = cal.saveCalibration(r);
  assert.match(fs.readFileSync(md, "utf8"), /Noise floor \(largest change between identical runs\):\*\* ±0 points/);
  assert.equal(cal.noiseFloorFor("heuristic"), 0);
  assert.equal(cal.noiseFloorFor("subagents"), null);
});

test("calibration flags a critic that is too harsh or ranks sites wrongly", () => {
  const wrong = { ...cfg, sites: [{ url: BAD, expect: "good" as const, why: "pretend it's good" }, { url: GOOD, expect: "poor" as const, why: "pretend it's bad" }] };
  const r = cal.summarizeAudits(ids, wrong);
  assert.equal(r.verdict, "needs attention");
  assert.ok(r.issues.some((i) => /too harsh/.test(i)));
  assert.ok(r.issues.some((i) => /too lenient/.test(i)));
  assert.ok(!r.orderingOk);
});

test("progress reports treat changes within the noise floor as noise", { timeout: 120_000 }, async () => {
  assert.equal(cal.describeChange(3, 4).meaningful, false);
  assert.equal(cal.describeChange(-6, 4).meaningful, true);
  assert.match(cal.describeChange(2, null).text, /no calibration yet/);
  const again = await audit(GOOD);
  assert.equal(again.report.progress?.noiseFloor, 0);
  assert.match(again.report.progress!.narrative.easierToUse, /Not meaningfully: the combined score changed \+0 points, within normal run-to-run variation \(±0/);
});

test("calibrating one type of site doesn't replace the full calibration", () => {
  const shops = cal.loadCalibrationConfig(undefined, "shop");
  assert.ok(shops.sites.length >= 3 && shops.sites.every((s) => s.kind === "shop"));
  assert.throws(() => cal.loadCalibrationConfig(undefined, "nope"), /Types: .*portfolio/);
  for (const kind of ["shop", "portfolio", "startup"]) assert.ok(cal.loadCalibrationConfig(undefined, kind).sites.some((s) => s.expect === "good"), kind);
  const before = cal.noiseFloorFor("heuristic");
  const md = cal.saveCalibration({ ...cal.summarizeAudits(ids, { ...cfg, kind: "shop" }), noiseFloor: 9 });
  assert.match(cal.calibrationMarkdown({ ...cal.summarizeAudits(ids, cfg), sites: [] }), /outrank poor ones:\*\* not tested/);
  assert.match(md, /calibration-heuristic-shop\.md$/);
  assert.equal(cal.noiseFloorFor("heuristic"), before);
});
