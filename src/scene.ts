import fs from "node:fs";
import path from "node:path";
import { PERSONA_IDS, type AuditReport, type Competitor, type Evidence, type ExplorerStep, type PersonaId, type PersonaJourney } from "./types.js";

/**
 * What the agents did, one event per line in `scene.jsonl` next to the audit's (or idea session's)
 * other files. Subagent runs happen in the MCP server and the office page is served by the dashboard,
 * two separate programs, so this file is how one follows the other live.
 *
 * Only recorded facts go in: the visitor's own words, and a mood worked out from recorded fields.
 */
export type SceneAgent = PersonaId | "researcher" | "critic" | "generator" | "fixer" | "system";
export type Mood = "neutral" | "happy" | "confused" | "annoyed" | "blocked";
export interface SceneEvent {
  at?: string;
  agent: SceneAgent;
  type: "start" | "enter" | "look" | "act" | "leave" | "visit" | "report" | "score" | "idea" | "crowd" | "vote" | "pick" | "cut" | "verdict" | "note" | "edit" | "end";
  text?: string;
  /** what was done, e.g. `Clicked "Shop men"` */
  action?: string;
  mood?: Mood;
  /** screenshot file name in the same folder */
  shot?: string;
  url?: string;
  score?: number;
  ideaId?: string;
  /** a file the fixer changed */
  file?: string;
  vote?: "yes" | "maybe" | "no";
  ok?: boolean;
}
export const SCENE_FILE = "scene.jsonl";
const MAX_TEXT = 300;

const cap = (t: string | undefined) => {
  const s = t?.replace(/\s+/g, " ").trim();
  return s && s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1).trimEnd()}…` : s || undefined;
};
const tidy = (e: SceneEvent): SceneEvent => ({ ...e, text: cap(e.text), action: cap(e.action) });

/** Watching is optional; auditing isn't. A full disk or missing folder must never stop a run. */
export function recordScene(dir: string, ...events: SceneEvent[]): void {
  try {
    const at = new Date().toISOString();
    fs.appendFileSync(path.join(dir, SCENE_FILE), events.map((e) => `${JSON.stringify({ at, ...tidy(e) })}\n`).join(""));
  } catch {
    /* see above */
  }
}

/** Reads complete lines from `offset`; a half-written last line is left for the next read. */
export function readScene(dir: string, offset = 0): { events: SceneEvent[]; offset: number } {
  let fd: number | undefined;
  try {
    fd = fs.openSync(path.join(dir, SCENE_FILE), "r");
    const size = fs.fstatSync(fd).size;
    if (size <= offset) return { events: [], offset };
    const buf = Buffer.alloc(size - offset);
    fs.readSync(fd, buf, 0, buf.length, offset);
    const end = buf.lastIndexOf(10) + 1;
    const events = buf.subarray(0, end).toString("utf8").split("\n").flatMap((l) => {
      try {
        return l ? [JSON.parse(l) as SceneEvent] : [];
      } catch {
        return [];
      }
    });
    return { events, offset: offset + end };
  } catch {
    return { events: [], offset };
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// ---------------------------------------------------------------- audits
export function stepMood(s: Pick<ExplorerStep, "confusion" | "confidence" | "outcome" | "action">): Mood {
  if (s.outcome.startsWith("NOT CLICKED")) return "blocked";
  if (s.action.type === "give_up") return "annoyed";
  if (s.confusion || s.confidence <= 2) return "confused";
  return s.confidence >= 4 ? "happy" : "neutral";
}
export function stepEvent(persona: PersonaId, s: ExplorerStep, shot?: string): SceneEvent {
  return { agent: persona, type: "act", text: s.thought, action: s.outcome.replace(/ \((locator|page|keyboard)\.\w+: .*$/, ""), mood: stepMood(s), shot, url: s.url };
}
const LEAVING: Record<PersonaJourney["outcome"], [string, Mood]> = {
  succeeded: ["Finished: got what they came for, or as far as was safe", "happy"],
  gave_up: ["Gave up and left the site", "annoyed"],
  stopped_for_safety: ["Stopped: the next step would need a real-world action", "blocked"],
  step_limit: ["Ran out of steps", "neutral"],
  error: ["The visit failed", "blocked"],
  not_run: ["Did not browse the site", "neutral"],
};
export function leaveEvent(j: Pick<PersonaJourney, "persona" | "outcome">): SceneEvent {
  const [action, mood] = LEAVING[j.outcome];
  return { agent: j.persona, type: "leave", action, mood, ok: j.outcome !== "gave_up" };
}
export function visitEvent(c: Competitor, ideaId?: string): SceneEvent {
  const ok = !!c.observed?.reachable;
  return { agent: "researcher", type: "visit", action: ok ? `Opened ${c.name}` : `Couldn't open ${c.name}, so it doesn't count`, url: c.url, shot: c.observed?.screenshot, ok, ideaId };
}
export function competitorsEvent(r: AuditReport["competitors"]): SceneEvent {
  const n = r.competitors.length;
  return { agent: "researcher", type: "report", text: r.originality?.rationale ?? r.limitation, action: `${n} similar site${n === 1 ? "" : "s"} compared${r.originality ? `. Originality ${r.originality.points}/15` : ""}` };
}
export function scoreEvents(r: AuditReport): SceneEvent[] {
  return r.personas.map((p) => ({ agent: p.persona, type: "score" as const, score: p.normalized, text: p.summary, action: `Scored it ${p.normalized}/100: ${p.verdict}` }));
}
export function verdictEvents(r: AuditReport): SceneEvent[] {
  return [
    { agent: "critic", type: "verdict", score: r.combinedScore, text: r.finalVerdict.explanation, action: `Verdict: ${r.finalVerdict.verdict}, ${r.combinedScore}/100` },
    { agent: "system", type: "end", ok: true, action: "Audit finished" },
  ];
}

/** Rebuilds the scene for audits saved before scenes were recorded. No times: the order within a visit is real, the interleaving isn't. */
export function sceneFromReport(r: AuditReport, evidence: Evidence[]): SceneEvent[] {
  const shotOf = (id?: string) => evidence.find((e) => e.id === id)?.screenshot;
  const out: SceneEvent[] = [{ agent: "system", type: "start", url: r.finalUrl, action: `Audit of ${r.finalUrl}` }];
  const visits = r.journeys.filter((j) => j.steps.length);
  for (const j of visits) out.push({ agent: j.persona, type: "enter", action: "Opened the site" });
  if (r.competitors.competitors.length) out.push({ agent: "researcher", type: "enter", action: "Looking for similar sites" });
  const sites = r.competitors.competitors.map((c) => visitEvent(c));
  for (let i = 0; i < Math.max(sites.length, ...visits.map((j) => j.steps.length + 1)); i++) {
    for (const j of visits) {
      if (j.steps[i]) out.push(stepEvent(j.persona, j.steps[i], shotOf(j.steps[i].evidence)));
      else if (i === j.steps.length) out.push(leaveEvent(j));
    }
    if (sites[i]) out.push(sites[i]);
  }
  if (r.competitors.performed) out.push(competitorsEvent(r.competitors));
  out.push({ agent: "critic", type: "enter", action: "Reading everyone's notes" }, ...scoreEvents(r), ...verdictEvents(r));
  return out.map(tidy);
}

// ---------------------------------------------------------------- ideas
export interface IdeaRecord {
  profile: { goal: string; interests?: string; ownIdea?: string };
  ideas: { id: string; title: string; pitch: string }[];
  sites: Record<string, Competitor[]>;
  research: Record<string, { idea_id: string; crowding: string; gap: string }>;
  reactions: Partial<Record<PersonaId, { idea_id: string; would_use: "yes" | "maybe" | "no"; reaction: string }[]>>;
  verdict: { ratings?: { idea_id: string; total?: number }[]; bottom_line: string; picks: { idea_id: string; why: string }[]; cut: { idea_id: string; reason: string }[] };
}
const nth = (id: string) => `Idea ${id.replace(/^I/, "")}`;
export const ideaStart = (goal: string, own = false): SceneEvent => ({ agent: "system", type: "start", action: own ? `Judging your ${goal === "startup" ? "startup idea" : "passion project"}` : goal === "startup" ? "Brainstorming startup ideas" : "Brainstorming passion projects" });
export const ideaEvents = (ideas: IdeaRecord["ideas"]): SceneEvent[] => ideas.map((i) => ({ agent: "generator", type: "idea", ideaId: i.id, text: i.pitch, action: i.title }));
export const crowdEvents = (research: IdeaRecord["research"][string][]): SceneEvent[] =>
  research.map((r) => ({ agent: "researcher", type: "crowd", ideaId: r.idea_id, text: r.gap, action: `${nth(r.idea_id)}: ${{ open: "nobody seems to do this", some: "some rivals", crowded: "crowded" }[r.crowding] ?? r.crowding}`, ok: r.crowding !== "crowded" }));
export const voteEvents = (persona: PersonaId, list: NonNullable<IdeaRecord["reactions"][PersonaId]>): SceneEvent[] =>
  list.map((r) => ({ agent: persona, type: "vote", ideaId: r.idea_id, vote: r.would_use, text: r.reaction, action: `${nth(r.idea_id)}: ${r.would_use}`, mood: ({ yes: "happy", maybe: "neutral", no: "annoyed" } as const)[r.would_use] }));
export const ideaVerdictEvents = (v: IdeaRecord["verdict"]): SceneEvent[] => [
  ...v.cut.map((c) => ({ agent: "critic" as const, type: "cut" as const, ideaId: c.idea_id, text: c.reason, action: `Cut ${nth(c.idea_id).toLowerCase()}` })),
  ...v.picks.map((p) => ({ agent: "critic" as const, type: "pick" as const, ideaId: p.idea_id, text: p.why, action: `Kept ${nth(p.idea_id).toLowerCase()}` })),
  { agent: "critic", type: "verdict", text: v.bottom_line, action: v.picks.length ? `${v.picks.length} idea${v.picks.length === 1 ? "" : "s"} worth testing` : "None worth testing" },
  { agent: "system", type: "end", ok: true, action: "Brainstorm finished" },
];
export function sceneFromIdeas(r: IdeaRecord): SceneEvent[] {
  return [
    ideaStart(r.profile.goal, !!r.profile.ownIdea),
    { agent: "generator", type: "enter", action: r.profile.ownIdea ? "Reading your idea" : "Thinking up ideas" } as SceneEvent,
    ...ideaEvents(r.ideas),
    { agent: "researcher", type: "enter", action: "Checking what already exists" } as SceneEvent,
    ...Object.entries(r.sites).flatMap(([id, cs]) => cs.map((c) => visitEvent(c, id))),
    ...crowdEvents(Object.values(r.research)),
    ...PERSONA_IDS.flatMap((p) => (r.reactions[p] ? [{ agent: p, type: "enter", action: "Reading the ideas" } as SceneEvent, ...voteEvents(p, r.reactions[p]!)] : [])),
    { agent: "critic", type: "enter", action: "Weighing every idea" } as SceneEvent,
    ...ideaVerdictEvents(r.verdict),
  ].map(tidy);
}
