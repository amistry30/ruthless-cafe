import { competitorsEvent, recordScene, scoreEvents, verdictEvents, visitEvent } from "./scene.js";
import { config } from "./config.js";
import * as db from "./db.js";
import { launchBrowser, newNetworkLog } from "./engine/browser.js";
import { buildChecks, NOT_ENGLISH } from "./engine/checks.js";
import { EvidenceLog } from "./engine/collect.js";
import { runPersonaExplorer } from "./engine/explorer.js";
import { runScriptedJourneys } from "./engine/journeys.js";
import { accountFor, type TestAccount } from "./security/testAccounts.js";
import { imagePart } from "./critic/evidencePack.js";
import { heuristicPersona } from "./critic/heuristicCritic.js";
import { critiquePersona, synthesize, type SynthesisOut } from "./critic/llmCritic.js";
import { applySynthesis, buildReport, finishAndSave, loadPrevious } from "./report/assemble.js";
import { PERSONAS } from "./personas.js";
import { getProvider } from "./providers/index.js";
import { researchCompetitors } from "./research/competitors.js";
import { PERSONA_IDS, type AuditReport, type CheckResult, type Finding, type PersonaJourney, type PersonaResult } from "./types.js";

export type Logger = (stage: string, message: string, level?: "info" | "warn" | "error") => void;

export interface AuditInput {
  auditId: string;
  siteId: number;
  url: string;
  customTasks: string[];
  competitorUrls: string[];
}

export async function runAudit(input: AuditInput, log: Logger): Promise<AuditReport> {
  const t0 = Date.now();
  const provider = getProvider();
  const ev = new EvidenceLog(db.auditDir(input.auditId));
  const net = newNetworkLog();
  const limitations: string[] = [];
  const browser = await launchBrowser();
  const createdAt = db.getAudit(input.auditId)?.created_at ?? new Date().toISOString();

  try {
    // 1. Real browser testing — the same journeys every time
    let account: TestAccount | null = null;
    try {
      account = accountFor(input.url);
    } catch (e) {
      limitations.push(`Test account not used: ${(e as Error).message}`);
    }
    recordScene(ev.dir, { agent: "system", type: "start", url: input.url, action: `Audit of ${input.url}` });
    const r = await runScriptedJourneys(browser, input.url, ev, net, (m) => { log("browser", m); recordScene(ev.dir, { agent: "system", type: "note", action: m }); }, account);
    if (r.loggedIn && !r.loggedIn.ok) limitations.push(`Couldn't sign in with the test account (${r.loggedIn.reason}), so the logged-in part of the site wasn't tested.`);
    if (!r.home.snap) throw new Error(`The homepage could not be loaded: ${r.home.error ?? `HTTP ${r.home.status}`}`);
    if (r.home.snap.english === false) limitations.push(NOT_ENGLISH);
    if (r.botWalls?.length) limitations.push(`These menu pages showed a bot check, so they were not tested: ${r.botWalls.join(", ")}.`);
    if (r.home.axe?.error) limitations.push(`Automated accessibility scan failed: ${r.home.axe.error}`);
    const checks: CheckResult[] = buildChecks(r, net);
    log("checks", `${checks.filter((c) => !c.passed && !c.skipped).length} of ${checks.length} automated checks failed`);

    // 2. Competitor research
    log("research", "Researching competitors and alternatives");
    recordScene(ev.dir, { agent: "researcher", type: "enter", action: "Looking for similar sites" });
    const competitors = await researchCompetitors({ provider, browser, r, userUrls: input.competitorUrls, ev, net, log: (m) => log("research", m) });
    if (competitors.limitation) limitations.push(competitors.limitation);
    recordScene(ev.dir, ...competitors.competitors.map((c) => visitEvent(c)), competitorsEvent(competitors));

    // 3. Simulated personas driving the browser (AI only)
    const journeys: PersonaJourney[] = [];
    for (const p of PERSONA_IDS) {
      if (!provider) {
        journeys.push({ persona: p, goal: PERSONAS[p].goal, outcome: "not_run", steps: [], note: "No AI provider configured — only the scripted journeys were run." });
        continue;
      }
      log("personas", `${PERSONAS[p].name} is exploring the site`);
      try {
        journeys.push(await runPersonaExplorer(browser, provider, p, r.finalUrl, input.customTasks, ev, net, (m) => log("personas", m)));
      } catch (e) {
        journeys.push({ persona: p, goal: PERSONAS[p].goal, outcome: "error", steps: [], note: (e as Error).message.slice(0, 200) });
      }
    }
    if (!provider) limitations.push("Heuristic mode: no AI provider configured. Persona walkthroughs, AI judgement of clarity/value/trust, and competitor discovery were not performed. Scores are derived from automated checks only and capped at 80% per category.");

    // 4. Critique
    recordScene(ev.dir, { agent: "critic", type: "enter", action: "Reading everyone's notes" });
    const previous = loadPrevious(input.siteId, input.auditId, createdAt);
    const checkKeys = checks.filter((c) => !c.passed && !c.skipped).map((c) => `check:${c.id}`);
    const knownKeys = [...new Set([...checkKeys, ...(previous?.findings.map((f) => f.key) ?? [])])];
    let personas: PersonaResult[] = [];
    const aiFindings: Finding[] = [];
    if (provider) {
      log("critic", "Each persona is judging the evidence");
      const results = await Promise.allSettled(
        PERSONA_IDS.map((p) => critiquePersona({ provider, persona: p, r, net, checks, evidence: ev.items, journeys, competitors, knownKeys, dir: ev.dir })),
      );
      results.forEach((res, i) => {
        if (res.status === "fulfilled") {
          personas.push(res.value.result);
          aiFindings.push(...res.value.findings);
        } else {
          const p = PERSONA_IDS[i];
          log("critic", `AI evaluation failed for ${p}: ${(res.reason as Error).message}. Falling back to heuristic scoring.`, "warn");
          limitations.push(`AI evaluation failed for the ${p} persona (${(res.reason as Error).message.slice(0, 120)}); heuristic scores used instead.`);
          personas.push(heuristicPersona(p, r, checks, competitors));
        }
      });
    } else {
      personas = PERSONA_IDS.map((p) => heuristicPersona(p, r, checks, competitors));
    }
    const ctx = buildReport({
      url: input.url, r, net, checks, evidence: ev.items, competitors, journeys, personas,
      aiFindings: provider ? aiFindings : null,
      mode: provider ? "ai" : "heuristic",
      provider: provider?.id ?? "none",
      model: provider?.model ?? "heuristic",
      customTasks: input.customTasks, limitations, previous,
    });

    // 5. Synthesis (AI)
    let synthesized = false;
    if (provider) {
      log("critic", "Writing the combined verdict and recommendations");
      try {
        const s: SynthesisOut = await synthesize({ provider, r, net, personas, findings: ctx.findings, competitors, evidence: ev.items, combined: ctx.report.combinedScore, previous: previous && ctx.progress ? { findings: previous.findings, deterministic: ctx.progress } : null, homeImage: imagePart(ev.dir, ev.items.find((e) => e.id === r.home.evidence.desktop)) });
        applySynthesis(ctx, s);
        synthesized = true;
      } catch (e) {
        log("critic", `Synthesis failed: ${(e as Error).message}`, "warn");
        limitations.push(`AI synthesis failed (${(e as Error).message.slice(0, 120)}); recommendations derived from findings directly.`);
      }
    }
    recordScene(ev.dir, ...scoreEvents(ctx.report));
    const report = finishAndSave(ctx, input.auditId, t0, { synthesized });
    recordScene(ev.dir, ...verdictEvents(report));
    log("done", `Audit complete: ${report.combinedScore}/100 — ${report.finalVerdict.verdict}`);
    return report;
  } finally {
    await browser.close().catch(() => {});
  }
}

export function withTimeout<T>(p: Promise<T>, ms = config.audit.maxAuditMs): Promise<T> {
  return Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`Audit exceeded ${Math.round(ms / 60000)} minutes`)), ms).unref())]);
}
