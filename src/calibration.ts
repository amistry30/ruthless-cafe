import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "./config.js";
import * as db from "./db.js";
import { PERSONA_IDS, type AuditReport, type PersonaId } from "./types.js";

/**
 * Calibration: audit reference sites with a known reputation (calibration/sites.json), several
 * times each, then check that
 *   - each site lands in its expected band,
 *   - every "good" site outranks every "poor" one, and
 *   - how much the same site's score moves between identical runs (the noise floor).
 * The noise floor is saved per mode (data/calibration.json) and used by progress reports, so a
 * change smaller than normal run-to-run variation isn't presented as an improvement.
 */

export type Expectation = "good" | "mixed" | "poor";
export interface CalibrationSite {
  url: string;
  /** type of site (shop, portfolio, startup, …), so one type can be calibrated on its own */
  kind?: string;
  expect: Expectation;
  why: string;
  optional?: boolean;
}
export interface CalibrationConfig {
  bands: Record<Expectation, [number, number]>;
  sites: CalibrationSite[];
  kind?: string;
}

export interface SiteResult {
  url: string;
  kind?: string;
  expect: Expectation;
  why: string;
  band: [number, number];
  auditIds: string[];
  scores: number[];
  personaScores: Record<PersonaId, number[]>;
  mean: number;
  spread: number; // max - min of the combined score across runs
  inBand: boolean;
}

export interface CalibrationReport {
  mode: AuditReport["mode"];
  /** set when only one type of site was calibrated */
  kind?: string;
  createdAt: string;
  runsPerSite: number;
  sites: SiteResult[];
  skipped: { url: string; reason: string }[];
  orderingOk: boolean;
  orderingViolations: string[];
  /** largest combined-score change seen between identical runs of the same site (null with 1 run) */
  noiseFloor: number | null;
  personaNoiseFloor: Record<PersonaId, number | null>;
  verdict: "calibrated" | "needs attention" | "insufficient data";
  issues: string[];
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function loadCalibrationConfig(file = path.join(root, "calibration", "sites.json"), kind?: string): CalibrationConfig {
  const raw = JSON.parse(fs.readFileSync(file, "utf8")) as CalibrationConfig;
  if (!kind) return { bands: raw.bands, sites: raw.sites };
  const sites = raw.sites.filter((s) => s.kind === kind);
  if (!sites.length) throw new Error(`No reference sites of type "${kind}". Types: ${[...new Set(raw.sites.map((s) => s.kind).filter(Boolean))].join(", ")}.`);
  return { bands: raw.bands, sites, kind };
}

const norm = (u: string) => {
  const x = new URL(u);
  return `${x.host.replace(/^www\./, "")}${x.pathname.replace(/\/$/, "")}`.toLowerCase();
};
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Builds the calibration report from finished audits (any mode, all of the same mode). */
export function summarizeAudits(auditIds: string[], cfg: CalibrationConfig = loadCalibrationConfig(), extraSkipped: { url: string; reason: string }[] = []): CalibrationReport {
  const reports = auditIds
    .map((id) => ({ id, row: db.getAudit(id) }))
    .filter((x) => x.row?.status === "completed" && x.row.report)
    .map((x) => ({ id: x.id, r: JSON.parse(x.row!.report!) as AuditReport }));
  const modes = [...new Set(reports.map((x) => x.r.mode))];
  if (modes.length > 1) throw new Error(`Calibration audits mix modes (${modes.join(", ")}); calibrate one mode at a time.`);
  const mode = modes[0] ?? "heuristic";

  const sites: SiteResult[] = [];
  const skipped = [...extraSkipped];
  for (const site of cfg.sites) {
    const mine = reports.filter((x) => norm(x.r.url) === norm(site.url) || norm(x.r.finalUrl) === norm(site.url));
    if (!mine.length) {
      if (!skipped.some((s) => s.url === site.url)) skipped.push({ url: site.url, reason: "no completed audit" });
      continue;
    }
    const scores = mine.map((x) => x.r.combinedScore);
    const personaScores = Object.fromEntries(PERSONA_IDS.map((p) => [p, mine.map((x) => x.r.personas.find((y) => y.persona === p)?.normalized ?? 0)])) as Record<PersonaId, number[]>;
    const mean = round1(scores.reduce((a, b) => a + b, 0) / scores.length);
    const band = cfg.bands[site.expect];
    sites.push({ url: site.url, kind: site.kind, expect: site.expect, why: site.why, band, auditIds: mine.map((x) => x.id), scores, personaScores, mean, spread: Math.max(...scores) - Math.min(...scores), inBand: mean >= band[0] && mean <= band[1] });
  }

  const violations: string[] = [];
  for (const g of sites.filter((s) => s.expect === "good")) {
    for (const p of sites.filter((s) => s.expect === "poor")) {
      if (g.mean <= p.mean) violations.push(`${g.url} (good, ${g.mean}) did not outscore ${p.url} (poor, ${p.mean})`);
    }
  }
  const multi = sites.filter((s) => s.scores.length > 1);
  const noiseFloor = multi.length ? Math.max(...multi.map((s) => s.spread)) : null;
  const personaNoiseFloor = Object.fromEntries(
    PERSONA_IDS.map((p) => [p, multi.length ? Math.max(...multi.map((s) => Math.max(...s.personaScores[p]) - Math.min(...s.personaScores[p]))) : null]),
  ) as Record<PersonaId, number | null>;

  const issues: string[] = [];
  const required = cfg.sites.filter((s) => !s.optional);
  const missingRequired = required.filter((s) => !sites.some((x) => x.url === s.url));
  if (missingRequired.length) issues.push(`Required reference sites could not be audited: ${missingRequired.map((s) => s.url).join(", ")}.`);
  for (const s of sites.filter((x) => !x.inBand)) {
    const dir = s.mean < s.band[0] ? "too harsh" : "too lenient";
    issues.push(`${s.url} averaged ${s.mean}, outside its expected "${s.expect}" band ${s.band[0]}–${s.band[1]} (the scores look ${dir} here).`);
  }
  issues.push(...violations.map((v) => `Ordering: ${v}.`));
  if (noiseFloor !== null && noiseFloor > 10) issues.push(`Scores for the same site moved by up to ${noiseFloor} points between identical runs; treat changes smaller than that as noise.`);
  const goodCount = sites.filter((s) => s.expect === "good").length;
  const poorCount = sites.filter((s) => s.expect === "poor").length;
  const verdict: CalibrationReport["verdict"] = !sites.length ? "insufficient data" : issues.length ? "needs attention" : !goodCount || !poorCount ? "insufficient data" : "calibrated";
  const runsPerSite = sites.length ? Math.max(...sites.map((s) => s.scores.length)) : 0;
  return { mode, kind: cfg.kind, createdAt: new Date().toISOString(), runsPerSite, sites, skipped, orderingOk: violations.length === 0, orderingViolations: violations, noiseFloor, personaNoiseFloor, verdict, issues };
}

const storeFile = () => path.join(config.dataDir, "calibration.json");

/** Saves the report (latest per mode) and a readable markdown copy. Returns the markdown path. */
export function saveCalibration(report: CalibrationReport): string {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const all = fs.existsSync(storeFile()) ? (JSON.parse(fs.readFileSync(storeFile(), "utf8")) as Record<string, CalibrationReport>) : {};
  // One type of site alone must not replace the full calibration that progress reports rely on
  const key = report.kind ? `${report.mode}-${report.kind}` : report.mode;
  all[key] = report;
  fs.writeFileSync(storeFile(), JSON.stringify(all, null, 2));
  const md = path.join(config.dataDir, `calibration-${key}.md`);
  fs.writeFileSync(md, calibrationMarkdown(report));
  return md;
}

/** The measured noise floor for a mode, if calibration has been run with 2+ runs per site. */
export function noiseFloorFor(mode: AuditReport["mode"]): number | null {
  try {
    const all = JSON.parse(fs.readFileSync(storeFile(), "utf8")) as Record<string, CalibrationReport>;
    return all[mode]?.noiseFloor ?? null;
  } catch {
    return null;
  }
}

export function calibrationMarkdown(r: CalibrationReport): string {
  const L = [
    `# Calibration — ${r.mode} mode${r.kind ? `, ${r.kind} sites only` : ""}`,
    "",
    `${new Date(r.createdAt).toUTCString()} · ${r.runsPerSite} run(s) per site · **${r.verdict}**`,
    "",
    "| Site | Type | Expected | Band | Runs | Mean | Spread | In band |",
    "|---|---|---|---|---|---|---|---|",
    ...r.sites.map((s) => `| ${s.url} | ${s.kind ?? ""} | ${s.expect} | ${s.band[0]}–${s.band[1]} | ${s.scores.join(", ")} | ${s.mean} | ${s.spread} | ${s.inBand ? "yes" : "**no**"} |`),
    "",
    `**Good sites outrank poor ones:** ${!r.orderingOk ? "no" : r.sites.some((s) => s.expect === "good") && r.sites.some((s) => s.expect === "poor") ? "yes" : "not tested (needs at least one good and one poor site)"}`,
    `**Noise floor (largest change between identical runs):** ${r.noiseFloor === null ? "not measured — run at least 2 runs per site" : `±${r.noiseFloor} points combined`}${r.noiseFloor !== null ? ` (per visitor: ${PERSONA_IDS.map((p) => `${p} ±${r.personaNoiseFloor[p]}`).join(", ")})` : ""}`,
    "",
  ];
  if (r.issues.length) L.push("## Issues", "", ...r.issues.map((i) => `- ${i}`), "");
  if (r.skipped.length) L.push("## Skipped", "", ...r.skipped.map((s) => `- ${s.url}: ${s.reason}`), "");
  L.push("## Why each site is expected where it is", "", ...r.sites.map((s) => `- ${s.url} (${s.expect}): ${s.why}`), "");
  return L.join("\n");
}

/** Plain-language reading of a score change, given the measured noise floor. */
export function describeChange(delta: number, noise: number | null): { meaningful: boolean; text: string } {
  const signed = `${delta >= 0 ? "+" : ""}${delta}`;
  if (noise === null) return { meaningful: Math.abs(delta) >= 5, text: `${signed} points (no calibration yet, so normal run-to-run variation is unknown)` };
  if (Math.abs(delta) <= noise) return { meaningful: false, text: `${signed} points, within normal run-to-run variation (±${noise}, measured by calibration)` };
  return { meaningful: true, text: `${signed} points, beyond normal run-to-run variation (±${noise})` };
}
