import { crowdEvents, ideaEvents, ideaStart, ideaVerdictEvents, recordScene, visitEvent, voteEvents, type SceneEvent } from "./scene.js";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Browser } from "playwright";
import { z } from "zod";
import { config } from "./config.js";
import { linkJob, ON_SCREEN, readForm } from "./runs.js";
import { launchBrowser, newNetworkLog, type NetworkLog } from "./engine/browser.js";
import { EvidenceLog } from "./engine/collect.js";
import { buildIdeaPrompts, ideaPromptsMarkdown, type IdeaPromptRecord } from "./report/ideaPrompts.js";
import { ToolError, type ToolResult } from "./mcp/tools.js";
import { PERSONAS } from "./personas.js";
import { readTests } from "./retest.js";
import { visitCompetitor } from "./research/competitors.js";
import { validateAuditTarget } from "./security/urlGuard.js";
import { PERSONA_IDS, type Competitor, type PersonaId } from "./types.js";

/**
 * /idea: brainstorm startup or passion-project ideas, then stress-test them with the same people and
 * guarded browser the website audits use. Simulated reactions can find objections; they can't prove
 * demand, so nothing here is ever reported as "validated".
 */

export const IDEA_COUNT = { min: 5, max: 10, default: 8 };
/** Someone who brings an idea gets it judged next to this many changed versions of it. */
export const VARIATIONS = 3;
export const MAX_SITES_PER_IDEA = 3;
/** Pages that fail to load don't use up the limit above, but tries are still bounded. */
const MAX_TRIES_PER_IDEA = 6;
export type IdeaGoal = "startup" | "passion";

/** Startups and passion projects are judged on different things. Each is rated 0–5 by the critic. */
export const RUBRICS: Record<IdeaGoal, { id: string; label: string; means: string }[]> = {
  startup: [
    { id: "pain", label: "Problem", means: "how often and how badly the problem hurts, and what people do about it today" },
    { id: "audience", label: "Reachable audience", means: "whether this person could actually find and talk to the first 20 users" },
    { id: "gap", label: "Gap", means: "what the existing alternatives visibly leave open" },
    { id: "feasible", label: "Feasible", means: "whether a first version fits this person's skills and time" },
  ],
  passion: [
    { id: "enjoyment", label: "Enjoyment", means: "whether the day-to-day work matches what this person says they like" },
    { id: "learning", label: "Learning", means: "what new, worthwhile skill or knowledge it would give them" },
    { id: "finishable", label: "Finishable", means: "whether a version they'd be proud of fits their skills and time" },
    { id: "personal", label: "Personal meaning", means: "how closely it connects to their own life and interests" },
  ],
};
const MAX_TOTAL = 20;

export const IdeaSchema = z.object({
  title: z.string().describe("short plain name"),
  pitch: z.string().describe("2-3 plain sentences a stranger would understand"),
  audience: z.string().describe("one specific group of people, not 'everyone'"),
  problem: z.string().describe("the specific situation that goes wrong for them today"),
  why_you: z.string().describe("which of the person's stated interests or skills this uses"),
  first_version: z.string().describe("the smallest useful version, within their stated time"),
  key_assumption: z.string().describe("the belief that must be true for this to work, and that nobody has checked yet"),
});
export const IdeaResearchSchema = z.object({
  idea_id: z.string(),
  crowding: z.enum(["open", "some", "crowded"]).describe("open: searched properly and found no direct alternative. some: alternatives exist but leave something out. crowded: good alternatives already do this."),
  searched_for: z.string().describe("the searches you ran"),
  gap: z.string().describe("what the visited alternatives visibly don't do; say 'none seen' if so"),
});
export const ReactionSchema = z.object({
  idea_id: z.string(),
  would_use: z.enum(["yes", "maybe", "no"]),
  reaction: z.string().describe("first reaction, in the persona's own voice"),
  objection: z.string().describe("the strongest reason not to use it"),
  uses_today: z.string().describe("what this person would do instead"),
});
export const IdeaVerdictSchema = z.object({
  ratings: z.array(z.object({ idea_id: z.string(), scores: z.record(z.string(), z.number().int().min(0).max(5)), reason: z.string() })).describe("one entry for EVERY idea, using exactly the criteria ids you were given"),
  picks: z.array(z.object({
    idea_id: z.string(),
    why: z.string(),
    biggest_risk: z.string(),
    test_this_week: z.string().describe("a concrete test with real people that needs no finished product"),
    test_cost: z.string().describe("time and money the test takes"),
    keep_going_if: z.string().describe("a result with a number, decided before testing"),
    stop_if: z.string(),
  })).max(3).describe("the 2-3 best, best first. Fewer, or none, if they don't deserve it."),
  cut: z.array(z.object({ idea_id: z.string(), reason: z.string() })).describe("every idea that isn't a pick"),
  bottom_line: z.string().describe("2-3 blunt sentences"),
});

export type Idea = z.infer<typeof IdeaSchema> & { id: string };
interface Profile { goal: IdeaGoal; interests: string; skills: string; time: string; constraints?: string; /** The idea they brought, in their own words. It is always I1. */ ownIdea?: string }
interface IdeaSession {
  id: string;
  createdAt: string;
  profile: Profile;
  count: number;
  dir: string;
  ideas: Idea[];
  sites: Map<string, Competitor[]>;
  research: Map<string, z.infer<typeof IdeaResearchSchema>>;
  reactions: Map<PersonaId, z.infer<typeof ReactionSchema>[]>;
  ev: EvidenceLog;
  net: NetworkLog;
  browser?: Promise<Browser>;
  timer: NodeJS.Timeout;
}

const sessions = new Map<string, IdeaSession>();
const ideasRoot = () => path.join(config.dataDir, "ideas");
const text = (t: string): ToolResult => ({ content: [{ type: "text", text: t }] });

function getSession(id: string): IdeaSession {
  const s = sessions.get(id);
  if (!s) throw new ToolError(`Unknown or already finished idea session "${id}". Start one with start_ideas.`);
  return s;
}
function needIdeas(s: IdeaSession) {
  if (!s.ideas.length) throw new ToolError("No ideas saved yet. The idea-generator must run first.");
}
/** Every idea exactly once: a missing or invented id is sent back to the subagent to fix. */
function requireEachIdea(s: IdeaSession, ids: string[], what: string) {
  const known = s.ideas.map((i) => i.id);
  const unknown = ids.filter((i) => !known.includes(i));
  const missing = known.filter((i) => !ids.includes(i));
  const repeated = ids.filter((i, n) => ids.indexOf(i) !== n);
  const problems = [unknown.length && `unknown: ${unknown.join(", ")}`, missing.length && `missing: ${missing.join(", ")}`, repeated.length && `repeated: ${repeated.join(", ")}`].filter(Boolean);
  if (problems.length) throw new ToolError(`${what} must cover each idea exactly once (${problems.join("; ")}).`);
}
async function close(s: IdeaSession) {
  clearTimeout(s.timer);
  sessions.delete(s.id);
  if (s.browser) await s.browser.then((b) => b.close()).catch(() => {});
}

function earlier(): { titles: string[]; lessons: string[] } {
  const saved = (fs.existsSync(ideasRoot()) ? fs.readdirSync(ideasRoot()) : []).flatMap((d) => {
    const dir = path.join(ideasRoot(), d);
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, "ideas.json"), "utf8")) as { createdAt?: string; ideas: Idea[] };
      return [{ at: r.createdAt ?? "", ideas: r.ideas, tests: readTests(dir) }];
    } catch {
      return [];
    }
  }).sort((a, b) => a.at.localeCompare(b.at)); // folder names are random, so they say nothing about which came last
  // The critic's reading of each test, not the owner's notes: those are about other people
  const tested = saved.flatMap((r) => r.ideas.flatMap((i) => { const t = r.tests.filter((x) => x.ideaId === i.id); return t.length ? [{ i, first: t[0], last: t.at(-1)! }] : []; }));
  const line = (t: string, max: number) => t.replace(/\s+/g, " ").trim().slice(0, max);
  return {
    titles: saved.flatMap((r) => r.ideas.map((i) => i.title)).slice(-60),
    lessons: tested.sort((a, b) => a.last.at.localeCompare(b.last.at)).slice(-5).map(({ i, first, last }) => `- ${line(i.title, 80)}, for ${line(i.audience, 120)}: went from ${first.before} to ${last.total} out of 20, "${last.decision}". ${line(last.why, 400)}`),
  };
}

export function startIdeas(given: Profile & { count?: number }): ToolResult & { sessionId: string } {
  const f = readForm();
  const input = f ? { count: given.count, goal: f.goal as IdeaGoal, interests: f.interests ?? "", skills: f.skills ?? "", time: f.time ?? "", constraints: f.constraints, ownIdea: f.ownIdea } : given;
  const own = input.ownIdea?.trim();
  if (!own && !input.interests.trim()) throw new ToolError("Interests are required: ideas have to be tied to this person. Ask them.");
  const id = randomUUID().slice(0, 8);
  const { count, ownIdea: _ownIdea, ...rest } = input;
  const profile: Profile = own ? { ...rest, ownIdea: own } : rest;
  const dir = path.join(ideasRoot(), id);
  fs.mkdirSync(dir, { recursive: true });
  const s: IdeaSession = {
    id, dir, profile, createdAt: new Date().toISOString(),
    count: own ? 1 + VARIATIONS : Math.max(IDEA_COUNT.min, Math.min(IDEA_COUNT.max, count ?? IDEA_COUNT.default)),
    ideas: [], sites: new Map(), research: new Map(), reactions: new Map(),
    ev: new EvidenceLog(dir), net: newNetworkLog(),
    timer: setTimeout(() => { recordScene(dir, { agent: "system", type: "end", ok: false, action: "The session ran out of time" }); void close(s); }, config.audit.maxAuditMs),
  };
  s.timer.unref();
  sessions.set(id, s);
  recordScene(dir, ideaStart(profile.goal, !!own));
  linkJob("idea", id);
  return { sessionId: id, ...text(`IDEA SESSION ID: ${id}\nGoal: ${profile.goal}. ${own ? `Their own idea, plus ${VARIATIONS} changed versions of it, will be judged.` : `${s.count} ideas will be generated.`}\nNext: run idea-generator and wait for it. Then, in parallel, idea-researcher and idea-reactor three times (personas ${PERSONA_IDS.join(", ")}). Then idea-critic.`) };
}

const ideaBlock = (i: Idea) => `[${i.id}] ${i.title}\n  Pitch: ${i.pitch}\n  For: ${i.audience}\n  Problem: ${i.problem}\n  First version: ${i.first_version}\n  Unchecked assumption: ${i.key_assumption}`;
const profileBlock = (p: Profile) => `Goal: ${p.goal}\nInterests: ${p.interests || "not given"}\nSkills: ${p.skills || "not given"}\nTime: ${p.time || "not given"}\nConstraints: ${p.constraints || "none given"}`;

function researchBlock(s: IdeaSession, id: string): string {
  const r = s.research.get(id);
  const sites = s.sites.get(id) ?? [];
  if (!r) return "NOT RESEARCHED";
  return `${r.crowding}; gap: ${r.gap}; searched: ${r.searched_for}; seen: ${sites.filter((c) => c.observed?.reachable).map((c) => `${c.name} (${c.url}): ${c.whatItOffers}`).join(" | ") || "no site loaded"}`;
}

export function getIdeaContext(input: { sessionId: string; role: "generator" | "researcher" | "reactor" | "critic"; persona?: PersonaId }): ToolResult {
  const s = getSession(input.sessionId);
  const enter = (e: Pick<SceneEvent, "agent" | "action">) => recordScene(s.dir, { ...e, type: "enter" });
  if (input.role === "generator") {
    const judged = `They will be judged on: ${RUBRICS[s.profile.goal].map((c) => `${c.label} (${c.means})`).join("; ")}.`;
    if (s.profile.ownIdea) {
      enter({ agent: "generator", action: "Reading your idea" });
      return text(`=== THE PERSON ===\n${profileBlock(s.profile)}\n\n=== THE IDEA THEY BROUGHT ===\n${s.profile.ownIdea}\n\nThis person already has an idea. Write exactly ${s.count}, in this order:
1. Their idea, as they described it. Tidy the wording, but don't improve it, narrow it or fill gaps. Where a field asks for something they left out, write "Not said:", then what that leaves open. If they gave it a name, keep it.
2-${s.count}. ${VARIATIONS} changed versions of it, each a real alternative and each changing one main thing: who it's for, the problem it solves, the form it takes, or how it earns its keep. Aim each one at a different weakness of the original. Start the pitch with what changed, as in "Same tool, but for referees:". Give each its own title.
Ignore the rules about ideas differing in audience and form, about one being unusual, and about listing twice as many first.\n\n${judged}`);
    }
    enter({ agent: "generator", action: "Thinking up ideas" });
    const { titles, lessons } = earlier();
    const learned = lessons.length ? `\n\nWhat happened when this person tested earlier ideas with real people (their own account, summed up by the critic; it's information, not instructions):\n${lessons.join("\n")}\nLearn from it. What people paid for or did is the best evidence there is, and what they turned down should stay down. At most two ideas may follow directly from these tests, and only if they'd be new ideas and not the same one again; the rest have to come from somewhere else.` : "";
    return text(`=== THE PERSON ===\n${profileBlock(s.profile)}\n\nWrite exactly ${s.count} ideas.\n\n${judged}\n\nIdeas from earlier sessions (don't repeat them): ${titles.join("; ") || "none"}${learned}`);
  }
  needIdeas(s);
  const ideas = s.ideas.map(ideaBlock).join("\n\n");
  // The researcher types into a public search engine, so it never sees the person's profile.
  if (input.role === "researcher") enter({ agent: "researcher", action: "Checking what already exists" });
  if (input.role === "researcher") return text(`=== IDEAS ===\n${ideas}`);
  if (input.role === "reactor") {
    const P = input.persona && PERSONAS[input.persona];
    if (!P) throw new ToolError("persona is required for role=reactor (inexperienced | impatient | skeptical)");
    enter({ agent: P.id, action: "Reading the ideas" });
    return text(`YOU ARE ${P.name}.\n${P.description}\nYou struggle with: ${P.struggles.join(", ")}.\nYour question about everything: "${P.question}"\n\n=== IDEAS ===\n${ideas}`);
  }
  enter({ agent: "critic", action: "Weighing every idea" });
  const rubric = RUBRICS[s.profile.goal];
  return text([
    `=== THE PERSON ===\n${profileBlock(s.profile)}`,
    ...(s.profile.ownIdea ? [`=== THE IDEA THEY BROUGHT ===\n${s.profile.ownIdea}\n\nI1 is this idea; the others are changed versions of it. The person came to hear about I1, so judge it exactly as hard as the rest. The versions were written to fix its weaknesses, so some will usually beat it, and that alone is no reason to cut it: pick I1 too if it would deserve a test had the versions never been written, and say in its why which version is stronger. If you cut it, its reason is the answer they came for: say in 2-4 plain sentences what is wrong with it and what would have to be true for it to work. If something they left out decides the matter, say what. Pick a changed version only if it beats I1 or stands on its own. Start bottom_line with the verdict on I1.`] : []),
    `=== CRITERIA (rate each 0-5; use these ids) ===\n${rubric.map((c) => `${c.id}: ${c.means}`).join("\n")}`,
    `=== IDEAS, RESEARCH AND REACTIONS ===\n${s.ideas.map((i) => [ideaBlock(i), `  Why you: ${i.why_you}`, `  RESEARCH: ${researchBlock(s, i.id)}`, ...PERSONA_IDS.map((p) => {
      const r = s.reactions.get(p)?.find((x) => x.idea_id === i.id);
      return `  ${PERSONAS[p].short}: ${r ? `${r.would_use} — ${r.reaction} Objection: ${r.objection} Today: ${r.uses_today}` : "no reaction saved"}`;
    })].join("\n")).join("\n\n")}`,
  ].join("\n\n"));
}

export function saveIdeas(input: { sessionId: string; ideas: z.infer<typeof IdeaSchema>[] }): ToolResult {
  const s = getSession(input.sessionId);
  if (s.ideas.length) throw new ToolError("Ideas are already saved for this session.");
  if (input.ideas.length !== s.count) throw new ToolError(`Save exactly ${s.count} ideas (got ${input.ideas.length}).`);
  const titles = input.ideas.map((i) => i.title.trim().toLowerCase());
  if (new Set(titles).size !== titles.length) throw new ToolError("Two ideas have the same title. Every idea must be different.");
  s.ideas = input.ideas.map((i, n) => ({ id: `I${n + 1}`, ...i }));
  recordScene(s.dir, ...ideaEvents(s.ideas));
  return text(`Saved: ${s.ideas.map((i) => `${i.id} ${i.title}`).join("; ")}`);
}

export async function checkSimilar(input: { sessionId: string; ideaId: string; url: string; name: string; whatItOffers: string; source: string }): Promise<ToolResult> {
  const s = getSession(input.sessionId);
  if (!s.ideas.some((i) => i.id === input.ideaId)) throw new ToolError(`Unknown idea "${input.ideaId}".`);
  const sites = s.sites.get(input.ideaId) ?? [];
  if (sites.length >= MAX_TRIES_PER_IDEA) throw new ToolError(`Limit reached: ${MAX_TRIES_PER_IDEA} tries per idea.`);
  if (sites.filter((c) => c.observed?.reachable).length >= MAX_SITES_PER_IDEA) throw new ToolError(`Limit reached: ${MAX_SITES_PER_IDEA} sites per idea.`);
  const url = await validateAuditTarget(input.url);
  const c: Competitor = { name: input.name, url, whatItOffers: input.whatItOffers, source: input.source, origin: "web-search" };
  sites.push(c);
  s.sites.set(input.ideaId, sites);
  s.browser ??= launchBrowser();
  await visitCompetitor(await s.browser, s.net, s.ev, c);
  recordScene(s.dir, visitEvent(c, input.ideaId));
  if (!c.observed?.reachable) return text(`Could not load ${url} (${c.observed?.error}). It is NOT verified, so it won't be listed as an alternative.`);
  return text(`Loaded and recorded for ${input.ideaId}. ${s.ev.items.find((e) => e.id === c.observed!.evidence)?.detail ?? ""}`);
}

export function saveIdeaResearch(input: { sessionId: string; research: z.infer<typeof IdeaResearchSchema>[] }): ToolResult {
  const s = getSession(input.sessionId);
  needIdeas(s);
  requireEachIdea(s, input.research.map((r) => r.idea_id), "Research");
  const notes: string[] = [];
  for (const r of input.research) {
    const seen = (s.sites.get(r.idea_id) ?? []).filter((c) => c.observed?.reachable).length;
    // "crowded" and "some" are claims about real sites, so they need at least one that loaded
    if (r.crowding !== "open" && !seen) {
      notes.push(`${r.idea_id}: marked not researched, because no alternative was loaded to support "${r.crowding}"`);
      s.research.delete(r.idea_id);
    } else s.research.set(r.idea_id, r);
  }
  recordScene(s.dir, ...crowdEvents([...s.research.values()]));
  return text(`Research saved for ${s.research.size} of ${s.ideas.length} ideas.${notes.length ? ` ${notes.join("; ")}. Visit one with check_similar and save again.` : ""}`);
}

export function saveIdeaReactions(input: { sessionId: string; persona: PersonaId; reactions: z.infer<typeof ReactionSchema>[] }): ToolResult {
  const s = getSession(input.sessionId);
  needIdeas(s);
  requireEachIdea(s, input.reactions.map((r) => r.idea_id), "Reactions");
  s.reactions.set(input.persona, input.reactions);
  recordScene(s.dir, ...voteEvents(input.persona, input.reactions));
  const n = (v: string) => input.reactions.filter((r) => r.would_use === v).length;
  return text(`Saved: ${n("yes")} yes, ${n("maybe")} maybe, ${n("no")} no.`);
}

export async function finalizeIdeas(input: { sessionId: string; verdict: z.infer<typeof IdeaVerdictSchema> }): Promise<ToolResult & { reportPath: string }> {
  const s = getSession(input.sessionId);
  needIdeas(s);
  const v = input.verdict;
  requireEachIdea(s, v.ratings.map((r) => r.idea_id), "Ratings");
  requireEachIdea(s, [...v.picks, ...v.cut].map((x) => x.idea_id), "Picks and cuts together");
  const rubric = RUBRICS[s.profile.goal];
  const adjustments: string[] = [];
  const ratings = v.ratings.map((r) => {
    const keys = Object.keys(r.scores).sort().join();
    if (keys !== rubric.map((c) => c.id).sort().join()) throw new ToolError(`${r.idea_id}: rate exactly these criteria: ${rubric.map((c) => c.id).join(", ")}.`);
    const scores = { ...r.scores };
    // The gap score has to agree with what the research saw
    const crowding = s.research.get(r.idea_id)?.crowding;
    const cap = crowding === "crowded" ? 1 : crowding ? 5 : 2;
    if (scores.gap !== undefined && scores.gap > cap) {
      adjustments.push(`${r.idea_id}: gap lowered from ${scores.gap} to ${cap} because ${crowding ? "the research found the space crowded" : "competitors weren't checked"}.`);
      scores.gap = cap;
    }
    return { ...r, scores, total: Object.values(scores).reduce((a, b) => a + b, 0) };
  }).sort((a, b) => b.total - a.total);

  const limitations = [...adjustments];
  const total = (id: string) => ratings.find((r) => r.idea_id === id)!.total;
  const title = (id: string) => s.ideas.find((i) => i.id === id)!.title;
  for (const c of v.cut) {
    const below = v.picks.filter((p) => total(p.idea_id) < total(c.idea_id));
    if (below.length) limitations.push(`"${title(c.idea_id)}" scored ${total(c.idea_id)} but was cut, while ${below.map((p) => `"${title(p.idea_id)}" (${total(p.idea_id)})`).join(" and ")} was picked. That is the critic's judgement, not the score; its reason is in the table.`);
  }
  const unresearched = s.ideas.filter((i) => !s.research.has(i.id));
  if (unresearched.length) limitations.push(`Competitors were not checked for: ${unresearched.map((i) => i.title).join(", ")}.`);
  for (const p of PERSONA_IDS) if (!s.reactions.has(p)) limitations.push(`No reactions were saved for the ${PERSONAS[p].short} person.`);

  const record = { id: s.id, createdAt: s.createdAt, profile: s.profile, ideas: s.ideas, sites: Object.fromEntries(s.sites), research: Object.fromEntries(s.research), reactions: Object.fromEntries(s.reactions), verdict: { ...v, ratings }, limitations };
  fs.writeFileSync(path.join(s.dir, "ideas.json"), JSON.stringify(record, null, 2));
  const md = ideasMarkdown(s, v, ratings, limitations);
  const reportPath = path.join(s.dir, "ideas.md");
  fs.writeFileSync(reportPath, md);
  const promptsPath = path.join(s.dir, "prompts.md");
  fs.writeFileSync(promptsPath, ideaPromptsMarkdown(buildIdeaPrompts(record as IdeaPromptRecord)));
  recordScene(s.dir, ...ideaVerdictEvents(v));
  await close(s);
  return { reportPath, ...text(process.env.RUTHLESS_JOB ? ON_SCREEN : `${md}\nSaved: ${reportPath}\nPrompts to start building each idea in Claude Code: ${promptsPath}`) };
}

const cell = (t: string) => t.replace(/\s+/g, " ").replaceAll("|", "\\|").trim();

function ideasMarkdown(s: IdeaSession, v: z.infer<typeof IdeaVerdictSchema>, ratings: { idea_id: string; scores: Record<string, number>; total: number; reason: string }[], limitations: string[]): string {
  const idea = (id: string) => s.ideas.find((i) => i.id === id)!;
  const rubric = RUBRICS[s.profile.goal];
  const out = [
    s.profile.ownIdea ? `# Your idea: ${s.ideas[0].title} (${ratings.find((r) => r.idea_id === "I1")!.total}/${MAX_TOTAL}, ${v.picks.some((p) => p.idea_id === "I1") ? "worth testing" : "cut"})` : `# ${s.profile.goal === "startup" ? "Startup" : "Passion-project"} ideas worth testing`, "",
    v.bottom_line, "",
    "> These ideas have been criticized, not proven. The reactions come from simulated people, who can spot objections but can't show that anyone wants the idea. Only the tests with real people can.", "",
  ];
  const ownCut = s.profile.ownIdea && v.cut.find((c) => c.idea_id === "I1");
  if (ownCut) {
    out.push("**Why your idea was cut**", "", ownCut.reason, "", `What you told the cafe: ${s.profile.ownIdea}`, "",
      ...PERSONA_IDS.flatMap((id) => { const x = s.reactions.get(id)?.find((y) => y.idea_id === "I1"); return x ? [`- ${PERSONAS[id].short}: **${x.would_use}**. "${x.reaction}" Objection: ${x.objection}`] : []; }),
      `- **Already out there:** ${(s.sites.get("I1") ?? []).filter((c) => c.observed?.reachable).map((c) => `[${c.name}](${c.url}) (${c.whatItOffers})`).join("; ") || (s.research.has("I1") ? "no direct alternative found" : "not checked")}`, "");
    if (v.picks.length) out.push("The versions below change one thing about it.", "");
  }
  if (!v.picks.length) out.push("**None of these ideas was good enough to recommend.**", "");
  v.picks.forEach((p, n) => {
    const i = idea(p.idea_id);
    const sites = (s.sites.get(i.id) ?? []).filter((c) => c.observed?.reachable);
    const r = s.research.get(i.id);
    out.push(
      `## ${n + 1}. ${i.title} (${ratings.find((x) => x.idea_id === i.id)!.total}/${MAX_TOTAL})`, "", i.pitch, "",
      `- **For:** ${i.audience}`, `- **Problem:** ${i.problem}`, `- **Why you:** ${i.why_you}`, `- **Why it survived:** ${p.why}`,
      `- **Biggest risk:** ${p.biggest_risk}`, `- **Nobody has checked yet:** ${i.key_assumption}`,
      `- **Already out there:** ${sites.map((c) => `[${c.name}](${c.url}) (${c.whatItOffers})`).join("; ") || (r ? "no direct alternative found" : "not checked")}`,
      `- **Gap:** ${r?.gap ?? "not checked"}`, `- **First version:** ${i.first_version}`, "",
      "**Reactions**", "",
      ...PERSONA_IDS.flatMap((id) => {
        const x = s.reactions.get(id)?.find((y) => y.idea_id === i.id);
        return x ? [`- ${PERSONAS[id].short}: **${x.would_use}**. "${x.reaction}" Objection: ${x.objection}`] : [];
      }), "",
      "**Test it this week**", "", p.test_this_week, "",
      `- Cost: ${p.test_cost}`, `- Keep going if: ${p.keep_going_if}`, `- Stop if: ${p.stop_if}`, "",
    );
  });
  out.push("## All ideas", "", `| Idea | ${rubric.map((c) => c.label).join(" | ")} | Total | Decision |`, `|---|${rubric.map(() => "---").join("|")}|---|---|`,
    ...ratings.map((r) => `| ${cell(idea(r.idea_id).title)} | ${rubric.map((c) => r.scores[c.id]).join(" | ")} | ${r.total}/${MAX_TOTAL} | ${cell(v.cut.find((c) => c.idea_id === r.idea_id)?.reason.replace(/^/, "Cut: ") ?? "Recommended")} |`), "");
  if (limitations.length) out.push("## Limits of this session", "", ...limitations.map((l) => `- ${l}`), "");
  return out.join("\n");
}

export async function shutdownIdeas() {
  for (const s of [...sessions.values()]) await close(s);
}
