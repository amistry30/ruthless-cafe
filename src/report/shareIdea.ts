import type { IdeaTest } from "../retest.js";
import { PERSONAS } from "../personas.js";
import { PERSONA_IDS } from "../types.js";
import type { IdeaPromptRecord } from "./ideaPrompts.js";
import { day, esc, link, sharePage } from "./share.js";

/**
 * One idea's verdict as a single file, for a friend or a possible partner. Only what's about the idea goes
 * in: not the form the owner filled in, not the other ideas, and not what they wrote about the people they
 * tested it with. The idea's own text can still repeat something from the form, which the page warns about.
 */
export interface SharedIdea extends Omit<IdeaPromptRecord, "reactions" | "verdict"> {
  createdAt: string;
  criteria: { id: string; label: string }[];
  reactions: Partial<Record<(typeof PERSONA_IDS)[number], { idea_id: string; would_use: string; reaction: string; objection?: string }[]>>;
  verdict: IdeaPromptRecord["verdict"] & { ratings?: { idea_id: string; total?: number; scores: Record<string, number> }[] };
  tests?: Pick<IdeaTest, "ideaId" | "before" | "total" | "scores" | "decision">[];
}
const SAYS = { "keep-going": "keep going", "change-it": "change it", stop: "stop" };
const VOTE: Record<string, string> = { yes: "would use it", maybe: "might use it", no: "wouldn't use it" };
const row = (label: string, text: string | undefined) => (text?.trim() ? `<h3>${label}</h3><p>${esc(text)}</p>` : "");

export function ideaToShare(d: SharedIdea, id: string): string | null {
  const i = d.ideas.find((x) => x.id === id), rating = d.verdict.ratings?.find((r) => r.idea_id === id);
  if (!i) return null;
  const pick = d.verdict.picks.find((p) => p.idea_id === id), cut = d.verdict.cut.find((c) => c.idea_id === id);
  const tests = (d.tests ?? []).filter((t) => t.ideaId === id), last = tests.at(-1), scores = last?.scores ?? rating?.scores ?? {}, total = last?.total ?? rating?.total;
  const sites = (d.sites[id] ?? []).filter((s) => s.observed?.reachable), gap = d.research[id]?.gap;
  const votes = PERSONA_IDS.flatMap((p) => { const v = d.reactions[p]?.find((x) => x.idea_id === id); return v ? [{ p, ...v }] : []; });
  const good = last ? last.decision !== "stop" : !!pick;
  return sharePage(`${esc(i.title)}: an idea, picked apart`, `<h1>${esc(i.title)}</h1>
<p class="soft">${d.profile.goal === "startup" ? "A startup idea" : "A passion project"}, picked apart on ${day(d.createdAt)}</p>
<p>${esc(i.pitch)}</p>
<div class="verdict">${total == null ? "" : `<div class="score"><b>${total}</b><small>out of 20</small></div>`}<div><h2 style="margin:0 0 8px" class="v ${last?.decision === "change-it" ? "Mediocre" : good ? "Good" : ""}">${last ? `After a test with real people: ${SAYS[last.decision]}` : good ? "Worth testing" : "Didn't make it"}</h2>
${last ? `<p>${tests[0].before === last.total ? `The score stayed at ${last.total}.` : `The score went from ${tests[0].before} to ${last.total}.`} The owner reported how the test went, and nobody checked that report.</p>` : ""}
${!last && cut ? `<p>${esc(cut.reason)}</p>` : ""}
<p>${d.criteria.filter((c) => scores[c.id] != null).map((c) => `${esc(c.label)}: ${scores[c.id]} of 5`).join("<br>")}</p></div></div>
<p class="small soft">Where it says “you”, it means the person with the idea.</p>
${row("Who it's for", i.audience)}${row("What goes wrong for them today", i.problem)}${row("What a first version would be", i.first_version)}${row("What nobody has checked yet", i.key_assumption)}
${pick ? `<h2>The biggest risk, and how to test it</h2><p>${esc(pick.biggest_risk)}</p>${row("The test", pick.test_this_week)}${row("It costs", pick.test_cost)}${row("Keep going if", pick.keep_going_if)}${row("Stop if", pick.stop_if)}` : ""}
${votes.length ? `<h2>What each visitor thought</h2>${votes.map((v) => `<section class="card"><h3>${esc(PERSONAS[v.p].name)}: ${esc(VOTE[v.would_use] ?? v.would_use)}</h3><blockquote>${esc(v.reaction)}</blockquote>${v.objection ? `<p>${esc(v.objection)}</p>` : ""}</section>`).join("\n")}` : ""}
${sites.length || gap ? `<h2>What's already out there</h2>${sites.length ? `<ul>${sites.map((s) => `<li>${link(s.url, s.name)}: ${esc(s.whatItOffers)}</li>`).join("")}</ul>` : ""}${gap ? `<p><b>What they leave open:</b> ${esc(gap)}</p>` : ""}` : ""}
<h2>How this was judged</h2>
<p>The visitors are simulated, played by AI. They aren't real people, so this can find problems with an idea but can't prove that anyone wants it. A researcher, also AI, searched the web and opened the sites listed here. The scoring is strict: 3 out of 5 is good and 5 is rare.</p>`);
}
export const ideaShareName = (d: SharedIdea, id: string) => `ruthless-idea-${(d.ideas.find((x) => x.id === id)?.title ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || id}.html`;
