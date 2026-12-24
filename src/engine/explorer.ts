import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Browser, Page } from "playwright";
import { config } from "../config.js";
import { PERSONAS } from "../personas.js";
import type { LLMProvider } from "../providers/types.js";
import { judgeClick } from "../security/actionGuard.js";
import { leaveEvent, recordScene, stepEvent } from "../scene.js";
import type { ExplorerStep, PersonaId, PersonaJourney } from "../types.js";
import { gotoSafe, newGuardedContext, settle, type NetworkLog } from "./browser.js";
import { EvidenceLog, locateRid, snapshot, type InteractiveEl, type PageSnapshot } from "./collect.js";

const StepSchema = z.object({
  observation: z.string().describe("What you (as this persona) see and understand on the current screen, in one or two plain sentences."),
  thought: z.string().describe("Your inner monologue in the persona's voice — what you think this is, what you're unsure about."),
  confusion: z.string().nullable().describe("If something confuses or frustrates you right now, describe it specifically; otherwise null."),
  confidence: z.number().int().describe("1 (totally lost) to 5 (completely sure what to do next)"),
  goal_progress: z.enum(["no progress", "some progress", "goal achieved"]),
  action: z.object({
    type: z.enum(["click", "scroll_down", "scroll_up", "scroll_right", "scroll_left", "go_back", "search", "done", "give_up"]),
    element_id: z.string().nullable().describe("The [rN] id from the element list, for click"),
    text: z.string().nullable().describe("Search text, only for search"),
    reason: z.string(),
  }),
});
type StepDecision = z.infer<typeof StepSchema>;

export function describeElements(els: InteractiveEl[], vw?: number): string {
  const near = els.filter((e) => e.vy > -50 && e.vy < 1400);
  return [...near.filter((e) => e.inViewport), ...near.filter((e) => !e.inViewport)]
    .slice(0, 70)
    .map((e) => {
      const label = e.name ? `"${e.name.slice(0, 70)}"` : "(no visible text or label)";
      const where = e.inHeader ? " [top menu]" : e.inFooter ? " [footer]" : e.embedded ? " [in a pop-up or embedded box]" : "";
      const vis = e.inViewport ? "" : e.x + e.w <= 0 ? " [off to the left — scroll_left needed]" : e.vy >= 0 && e.x >= (vw ?? Infinity) ? " [off to the right — scroll_right needed]" : " [below the fold — scroll needed]";
      const icon = e.iconOnly ? " [icon only]" : "";
      const exp = e.ariaExpanded !== null ? ` [expandable:${e.ariaExpanded}]` : "";
      const kind = e.tag === "a" ? "link" : e.tag === "input" ? `input:${e.type ?? "text"}` : e.role || e.tag;
      return `[${e.rid}] ${kind} ${label}${icon}${where}${exp}${vis}`;
    })
    .join("\n");
}

export type ActionType = "click" | "scroll_down" | "scroll_up" | "scroll_right" | "scroll_left" | "go_back" | "search" | "done" | "give_up";

/**
 * Performs one visitor action on the page. Clicks go through the safe-action guard: anything that
 * could buy, send, submit, delete or download is refused and recorded as a safety stop.
 * Shared by the web-app explorer and the Claude Code visitor subagents (src/mcp/tools.ts).
 */
export async function performAction(
  page: Page,
  snap: PageSnapshot,
  action: { type: ActionType; elementId?: string | null; text?: string | null },
  net: NetworkLog,
  who: string,
  opts: { loggedIn?: boolean } = {},
): Promise<{ outcome: string; target?: InteractiveEl; safetyBlocked: boolean; actionRec: ExplorerStep["action"] }> {
  const target = action.elementId ? [...snap.interactive, ...(snap.embedded ?? [])].find((x) => x.rid === action.elementId) : undefined;
  const actionRec: ExplorerStep["action"] = { type: action.type, elementId: action.elementId ?? undefined, elementLabel: target?.name, text: action.text ?? undefined };
  let safetyBlocked = false;
  let outcome = "";
  if (action.type === "click") {
    if (!target) {
      outcome = `Wanted to click ${action.elementId}, but that element doesn't exist.`;
    } else {
      const decision = judgeClick({ text: target.name, ariaLabel: target.ariaLabel, href: target.href, tag: target.tag, type: target.type, inForm: target.inForm, formIsSearch: target.formIsSearch, download: target.download, role: target.role, ariaExpanded: target.ariaExpanded, embedded: target.embedded, loggedIn: opts.loggedIn });
      if (!decision.allowed) {
        outcome = `NOT CLICKED (safety): ${decision.reason}.`;
        // A closed-off widget isn't the site asking for something risky, so it doesn't end the visit
        if (decision.category !== "embedded-widget") {
          net.safetyStops.push(`${who} visitor wanted to click "${target.name}" — ${decision.reason}`);
          safetyBlocked = true;
        }
      } else {
        const before = page.url();
        try {
          const loc = await locateRid(page, target.rid);
          await loc.evaluate((el) => el instanceof HTMLAnchorElement && el.removeAttribute("target")).catch(() => {});
          await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
          await loc.click({ timeout: 6000 });
          await settle(page);
          outcome = page.url() !== before ? `Clicked "${target.name}" → now on ${page.url()}` : `Clicked "${target.name}" — stayed on the same page`;
        } catch (e) {
          outcome = `Tried to click "${target.name}" but it didn't respond (${(e as Error).message.split("\n")[0].slice(0, 100)})`;
        }
      }
    }
  } else if (action.type === "scroll_down" || action.type === "scroll_up") {
    await page.mouse.wheel(0, action.type === "scroll_down" ? 700 : -700);
    await page.waitForTimeout(500);
    outcome = action.type === "scroll_down" ? "Scrolled down" : "Scrolled up";
  } else if (action.type === "scroll_right" || action.type === "scroll_left") {
    const at = () => page.evaluate("Math.round(window.scrollX)") as Promise<number>;
    const before = await at(), way = action.type === "scroll_right" ? 1 : -1;
    await page.mouse.wheel(way * Math.round(snap.viewport.w * 0.8), 0);
    await page.waitForTimeout(500);
    outcome = (await at()) !== before ? `Scrolled ${way > 0 ? "right" : "left"}` : `Tried to scroll ${way > 0 ? "right" : "left"}, but there's nothing more there`;
  } else if (action.type === "go_back") {
    await page.goBack({ timeout: 10_000 }).catch(() => {});
    outcome = `Went back to ${page.url()}`;
  } else if (action.type === "search") {
    const box = snap.interactive.find((x) => x.tag === "input" && (x.type === "search" || /search/i.test(x.name)));
    if (box && action.text) {
      await page.locator(`[data-rid="${box.rid}"]`).fill(action.text.slice(0, 60)).catch(() => {});
      await page.keyboard.press("Enter").catch(() => {});
      await settle(page);
      outcome = `Searched for "${action.text}" → ${page.url()}`;
    } else outcome = "Wanted to search but couldn't find a search box";
  } else {
    outcome = action.type === "done" ? "Finished — goal reached (or as far as safely possible)" : "Gave up";
  }
  return { outcome, target, safetyBlocked, actionRec };
}

export async function runPersonaExplorer(
  browser: Browser,
  provider: LLMProvider,
  persona: PersonaId,
  startUrl: string,
  customTasks: string[],
  ev: EvidenceLog,
  net: NetworkLog,
  log: (m: string) => void,
): Promise<PersonaJourney> {
  const P = PERSONAS[persona];
  const goal = customTasks.length ? `${P.goal} Specifically, also try to: ${customTasks.join("; ")}.` : P.goal;
  const journey: PersonaJourney = { persona, goal, outcome: "step_limit", steps: [] };
  const ctx = await newGuardedContext(browser, net, persona === "impatient" ? "mobile" : "desktop");
  const page: Page = await ctx.newPage();
  const viewport = persona === "impatient" ? "mobile" : "desktop";
  recordScene(ev.dir, { agent: persona, type: "enter", action: `Opened the site on a ${viewport === "mobile" ? "phone" : "computer"}` });
  try {
    const first = await gotoSafe(page, startUrl);
    if (!first.ok && (!first.status || first.botWall)) {
      journey.outcome = "error";
      journey.note = first.error;
      return journey;
    }
    const system = `You are role-playing a real website visitor for a usability test.

PERSONA: ${P.name}
${P.description}
They typically struggle with: ${P.struggles.join(", ")}.
Their key question: "${P.question}"

YOUR GOAL: ${goal}
GIVE-UP RULE: ${P.giveUpRule}

How to behave:
- Act exactly as this person would — not as a web expert. Only use what's visible in the screenshot and listed elements. Don't use knowledge of how "websites usually work" beyond this persona's skill level.
- Prefer elements that are visible on screen. Only items marked [icon only] or with no label: this persona would hesitate to click them unless the icon is universally obvious.
- You can't type into forms other than a search box, and you can't buy, sign up, log in, or send messages. If the next step requires that, choose "done" (if the goal is basically met) or "give_up" and explain.
- Be honest about confusion — it's the most valuable output. If you'd leave the site in real life, choose give_up.
- One action per step. Answer in the persona's plain voice.`;

    const history: string[] = [];
    let safetyBlocks = 0;
    for (let step = 1; step <= config.audit.personaMaxSteps; step++) {
      await settle(page);
      const snap = await snapshot(page).catch(() => null);
      if (!snap) break;
      const file = await ev.shot(page, `${persona}-step${step}`);
      recordScene(ev.dir, { agent: persona, type: "look", shot: file, url: page.url() });
      const parts: Parameters<LLMProvider["json"]>[0]["parts"] = [];
      if (file && provider.capabilities.vision) {
        parts.push({ type: "image", mediaType: "image/jpeg", base64: fs.readFileSync(path.join(ev.dir, file)).toString("base64") });
      }
      parts.push({
        type: "text",
        text: `Step ${step} of at most ${config.audit.personaMaxSteps}.
Current page: ${page.url()} — title "${snap.title}"
Visible text near the top: "${snap.aboveFoldText.slice(0, 600)}"
${snap.overlays.length ? `An overlay/pop-up is showing: "${snap.overlays[0].text.slice(0, 160)}"\n` : ""}
Clickable elements:
${describeElements([...(snap.embedded ?? []), ...snap.interactive], snap.viewport.w)}

What you've done so far:
${history.length ? history.join("\n") : "(just arrived)"}

Decide your next single action.`,
      });

      let d: StepDecision;
      try {
        d = await provider.json({ system, parts, schema: StepSchema, schemaName: "persona_step", maxTokens: 4000, effort: config.ai.explorerEffort });
      } catch (e) {
        journey.outcome = "error";
        journey.note = `AI step failed: ${(e as Error).message}`;
        break;
      }

      const done = await performAction(page, snap, { type: d.action.type, elementId: d.action.element_id, text: d.action.text }, net, P.short);
      const { target, outcome, actionRec } = done;
      if (done.safetyBlocked) safetyBlocks++;

      const evid = ev.add({
        journeyId: `persona-${persona}`,
        kind: "interaction",
        url: snap.url,
        title: `${P.short} visitor, step ${step}: ${d.action.type}${target ? ` "${target.name}"` : ""}`,
        detail: `Saw: ${d.observation} Thought: "${d.thought}"${d.confusion ? ` CONFUSED: ${d.confusion}` : ""} → ${outcome}`,
        element: target?.name,
        screenshot: file,
        viewport,
        persona,
      }).id;
      journey.steps.push({ step, url: snap.url, observation: d.observation, thought: d.thought, confusion: d.confusion, confidence: Math.max(1, Math.min(5, d.confidence)), action: actionRec, outcome, evidence: evid });
      recordScene(ev.dir, stepEvent(persona, journey.steps.at(-1)!, file));
      history.push(`${step}. ${d.action.type}${target ? ` "${target.name}"` : ""}${d.action.text ? ` "${d.action.text}"` : ""} → ${outcome}${d.confusion ? ` (confused: ${d.confusion})` : ""}`);
      log(`${P.short}: step ${step} — ${d.action.type}${target ? ` "${target.name}"` : ""}${d.confusion ? " (confused)" : ""}`);

      if (d.action.type === "done") {
        journey.outcome = "succeeded";
        break;
      }
      if (d.action.type === "give_up") {
        journey.outcome = "gave_up";
        break;
      }
      if (safetyBlocks >= 2) {
        journey.outcome = "stopped_for_safety"; // the next step needs a real-world action; we stop here
        break;
      }
    }
    if (journey.outcome === "step_limit" && journey.steps.at(-1)?.outcome.startsWith("NOT CLICKED")) journey.outcome = "stopped_for_safety";
  } finally {
    recordScene(ev.dir, leaveEvent(journey));
    await ctx.close();
  }
  return journey;
}
