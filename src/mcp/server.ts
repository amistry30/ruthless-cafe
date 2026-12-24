import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PersonaSchema, SynthesisSchema } from "../critic/llmCritic.js";
import { Analysis } from "../research/competitors.js";
import { BlockedUrlError } from "../security/urlGuard.js";
import * as ideas from "../ideas.js";
import * as tools from "./tools.js";

/**
 * Ruthless MCP server: gives the Claude Code subagents in .claude/agents/ their tools.
 * Registered for this project in .mcp.json; Claude Code starts it automatically.
 * stdout is the protocol channel, so nothing in here may print to it.
 */
const server = new McpServer({ name: "ruthless", version: "1.0.0" });
// A program that runs one agent on its own only needs that agent's tools described to it
const only = process.env.RUTHLESS_TOOLS?.split(",");
if (only) {
  const register = server.registerTool.bind(server) as (name: string, ...rest: unknown[]) => unknown;
  server.registerTool = ((name: string, ...rest: unknown[]) => (only.includes(name) ? register(name, ...rest) : undefined)) as typeof server.registerTool;
}
const Persona = z.enum(["inexperienced", "impatient", "skeptical"]);

type Handler<T> = (args: T) => Promise<tools.ToolResult> | tools.ToolResult;
function safe<T>(fn: Handler<T>) {
  return async (args: T) => {
    try {
      const r = await fn(args);
      return { content: r.content };
    } catch (e) {
      const msg = e instanceof BlockedUrlError ? `That address can't be visited: ${e.reason}` : (e as Error).message;
      return { content: [{ type: "text" as const, text: `ERROR: ${msg}` }], isError: true };
    }
  };
}

server.registerTool(
  "start_audit",
  {
    description: "LEAD ONLY. Starts a Ruthless audit of a public website: validates the URL, runs the fixed browser journeys (desktop, phone, main button, menu pages, keyboard, forms) and ~46 automated checks. Returns the AUDIT ID that every subagent needs, plus the site facts.",
    inputSchema: {
      url: z.string().describe("The website to audit"),
      competitorUrls: z.array(z.string()).max(5).optional().describe("Competitor sites the owner wants compared (remembered for repeat audits)"),
      customTasks: z.array(z.string()).max(5).optional().describe("Specific things the visitors should try (remembered for repeat audits)"),
      freshResearch: z.boolean().optional().describe("true: look for competitors again even if a recent audit already did"),
    },
  },
  safe((a: { url: string; competitorUrls?: string[]; customTasks?: string[]; freshResearch?: boolean }) => tools.startAudit(a)),
);

server.registerTool(
  "get_audit_context",
  {
    description: "Everything measured so far for an audit, tailored to your role: 'visitor' (needs persona) gets your goal, site facts, failed checks and evidence IDs; 'researcher' gets the site summary and owner-supplied competitors; 'critic' gets the assembled results of all subagents, the computed scores, all findings and the previous audit to compare against.",
    inputSchema: { auditId: z.string(), role: z.enum(["visitor", "researcher", "critic"]), persona: Persona.optional() },
  },
  safe((a: { auditId: string; role: "visitor" | "researcher" | "critic"; persona?: z.infer<typeof Persona> }) => tools.getAuditContext(a)),
);

server.registerTool(
  "open_session",
  {
    description: "VISITORS. Opens your own fresh browser on the audited site (phone-sized for the impatient visitor, desktop otherwise) and shows you the first screen. Returns a SESSION ID for look/act.",
    inputSchema: { auditId: z.string(), persona: Persona, viewport: z.enum(["mobile", "desktop"]).optional().describe("RECHECKER only: which screen to use") },
  },
  safe((a: { auditId: string; persona: z.infer<typeof Persona>; viewport?: "mobile" | "desktop" }) => tools.openSession(a)),
);

server.registerTool(
  "look",
  {
    description: "VISITORS. Screenshot of what is on screen now, plus the visible text and the clickable elements with their [rN] ids. Call before every act.",
    inputSchema: { sessionId: z.string() },
  },
  safe((a: { sessionId: string }) => tools.look(a)),
);

server.registerTool(
  "act",
  {
    description: "VISITORS. Do ONE thing, the way your persona would, and say what you saw and thought (this is the evidence). Actions: click (needs elementId), scroll_down, scroll_up, scroll_right and scroll_left (pages wider than the screen), go_back, search (needs text), done (goal reached or as far as safely possible), give_up (you'd leave the site). Clicks that could buy, send, submit, sign up, delete or download are refused and recorded as safety stops.",
    inputSchema: {
      sessionId: z.string(),
      action: z.enum(["click", "scroll_down", "scroll_up", "scroll_right", "scroll_left", "go_back", "search", "done", "give_up"]),
      elementId: z.string().nullable().optional().describe("[rN] id from look, for click"),
      text: z.string().nullable().optional().describe("search text, for search"),
      observation: z.string().describe("What you see and understand on this screen, in one or two plain sentences"),
      thought: z.string().describe("Your inner monologue in the persona's voice"),
      confusion: z.string().nullable().optional().describe("What confuses or frustrates you right now, specifically; null if nothing"),
      confidence: z.number().describe("1 (totally lost) to 5 (completely sure what to do next)"),
    },
  },
  safe((a: Parameters<typeof tools.act>[0]) => tools.act(a)),
);

server.registerTool(
  "log_in",
  {
    description: "VISITORS. Only when your goal needs the logged-in part of the site and the audit has a test account: signs in with the owner's test account (you never see the password) so you can continue as if you had signed up. Inside the app it's look, don't touch: anything that would change data is refused. Experience and judge the logged-out site and its sign-in wall first.",
    inputSchema: { sessionId: z.string() },
  },
  safe((a: { sessionId: string }) => tools.logIn(a)),
);

server.registerTool(
  "save_persona_result",
  {
    description: "VISITORS. Save your scores and findings once you've finished browsing. Evidence IDs that don't exist are removed, and findings left without evidence are marked unverified — cite real E-numbers.",
    inputSchema: { auditId: z.string(), persona: Persona, evaluation: PersonaSchema },
  },
  safe((a: { auditId: string; persona: z.infer<typeof Persona>; evaluation: z.infer<typeof PersonaSchema> }) => tools.savePersonaResult(a)),
);

server.registerTool(
  "visit_site",
  {
    description: "COMPETITOR RESEARCHER. Loads a similar site in the guarded browser (desktop + phone), records it as evidence and returns what was observed plus a screenshot. A site that doesn't load is not verified and must not be used.",
    inputSchema: {
      auditId: z.string(),
      url: z.string(),
      name: z.string(),
      foundVia: z.enum(["user-supplied", "web-search", "ai-suggested"]),
      whatItOffers: z.string(),
      source: z.string().describe("For web-search: the search result URL that confirmed it. For user-supplied: 'user-supplied'."),
    },
  },
  safe((a: Parameters<typeof tools.visitSite>[0]) => tools.visitSite(a)),
);

server.registerTool(
  "save_competitor_report",
  {
    description: "COMPETITOR RESEARCHER. Save your comparison once every candidate has been visited. relevance must cover every visited site (judged from what was observed); originality_points (0-15) becomes the anchor for every visitor's originality score.",
    inputSchema: { auditId: z.string(), problemSolved: z.string(), method: z.string(), analysis: Analysis },
  },
  safe((a: Parameters<typeof tools.saveCompetitorReport>[0]) => tools.saveCompetitorReport(a)),
);

server.registerTool(
  "finalize_audit",
  {
    description: "CRITIC. Save the combined judgement and finish the audit: builds and saves the report (history, before/after comparison, dashboard), writes report.md and fix-prompts.md, closes the browsers. Use finding keys exactly as listed by get_audit_context.",
    inputSchema: { auditId: z.string(), synthesis: SynthesisSchema },
  },
  safe((a: { auditId: string; synthesis: z.infer<typeof SynthesisSchema> }) => tools.finalizeAudit(a)),
);

server.registerTool(
  "start_recheck",
  {
    description: "RECHECKER. Starts a quick re-check of an earlier audit's problems: runs the browser journeys and automated checks again, settles what they can, and lists the biggest problems left for you to look at. With no arguments, uses the most recent audit.",
    inputSchema: { auditId: z.string().optional(), url: z.string().optional() },
  },
  safe((a: { auditId?: string; url?: string }) => tools.startRecheck(a)),
);

server.registerTool(
  "save_recheck",
  {
    description: "RECHECKER. Save one result for every problem you were given, and finish. 'fixed' and 'still-there' need an E-number from today that shows it; without one they're recorded as can't tell.",
    inputSchema: { auditId: z.string().describe("the RECHECK ID"), results: z.array(z.object({ key: z.string(), status: z.enum(["fixed", "still-there", "cant-tell"]), what_i_saw: z.string().describe("One or two plain sentences: what is there now, quoting real words"), evidence: z.array(z.string()) })) },
  },
  safe((a: Parameters<typeof tools.saveRecheck>[0]) => tools.saveRecheck(a)),
);

server.registerTool(
  "get_fix_prompts",
  {
    description: "FIXER. The Claude Code fix prompts from a finished audit: the combined prompt for the most damaging problems, or one problem's prompt by key. With no arguments, uses the most recent audit.",
    inputSchema: { auditId: z.string().optional(), url: z.string().optional(), key: z.string().optional() },
  },
  safe((a: { auditId?: string; url?: string; key?: string }) => tools.getFixPrompts(a)),
);

server.registerTool(
  "calibration_plan",
  {
    description: "LEAD ONLY, for /calibrate. Lists the reference sites (calibration/sites.json) with the score band a sound critic should give each, and how many audits calibration will run.",
    inputSchema: { runs: z.number().int().min(1).max(5).optional().describe("audits per site (default 2; 2+ measures run-to-run noise)"), kind: z.string().optional().describe("only one type of site: public-service, shop, portfolio, startup or other; omit for all") },
  },
  safe((a: { runs?: number; kind?: string }) => tools.calibrationPlan(a)),
);

server.registerTool(
  "calibration_summary",
  {
    description: "LEAD ONLY, for /calibrate. After auditing the reference sites, pass every finished AUDIT ID (and any skipped sites with the reason). Reports whether each site landed in its expected band, whether good sites outrank poor ones, and the noise floor; saves it so progress reports can tell real changes from noise.",
    inputSchema: { auditIds: z.array(z.string()).min(1), skipped: z.array(z.object({ url: z.string(), reason: z.string() })).optional(), kind: z.string().optional().describe("the same type you passed to calibration_plan, if any") },
  },
  safe((a: { auditIds: string[]; skipped?: { url: string; reason: string }[]; kind?: string }) => tools.calibrationSummary(a)),
);

// ---- /idea
server.registerTool(
  "start_ideas",
  {
    description: "LEAD ONLY, for /idea. Starts a brainstorming session from what the person told you. Returns the IDEA SESSION ID every idea subagent needs.",
    inputSchema: {
      goal: z.enum(["startup", "passion"]).describe("startup: meant to have users or income. passion: made for enjoyment, learning or meaning."),
      ownIdea: z.string().optional().describe("only if the person already has an idea to be judged: the idea word for word as they wrote it. Then interests may be empty."),
      interests: z.string().describe("in the person's own words; never made up"),
      skills: z.string().describe("what they can do today; empty if they didn't say"),
      time: z.string().describe("hours a week and any deadline; empty if they didn't say"),
      constraints: z.string().optional().describe("budget, things to avoid, place, team"),
      count: z.number().int().min(ideas.IDEA_COUNT.min).max(ideas.IDEA_COUNT.max).optional().describe(`how many ideas (default ${ideas.IDEA_COUNT.default})`),
    },
  },
  safe((a: Parameters<typeof ideas.startIdeas>[0]) => ideas.startIdeas(a)),
);

server.registerTool(
  "get_idea_context",
  {
    description: "IDEA SUBAGENTS. What you need for your role: 'generator' gets the person's profile; 'researcher' gets the ideas; 'reactor' (needs persona) gets who you are and the ideas; 'critic' gets everything.",
    inputSchema: { sessionId: z.string(), role: z.enum(["generator", "researcher", "reactor", "critic"]), persona: Persona.optional() },
  },
  safe((a: Parameters<typeof ideas.getIdeaContext>[0]) => ideas.getIdeaContext(a)),
);

server.registerTool(
  "save_ideas",
  { description: "IDEA GENERATOR. Save all your ideas in one call. They get the ids I1, I2, …", inputSchema: { sessionId: z.string(), ideas: z.array(ideas.IdeaSchema) } },
  safe((a: Parameters<typeof ideas.saveIdeas>[0]) => ideas.saveIdeas(a)),
);

server.registerTool(
  "check_similar",
  {
    description: `IDEA RESEARCHER. Loads an existing alternative to an idea in the guarded browser and records what it shows (max ${ideas.MAX_SITES_PER_IDEA} per idea). Only sites from your search results. A site that doesn't load isn't listed.`,
    inputSchema: { sessionId: z.string(), ideaId: z.string(), url: z.string(), name: z.string(), whatItOffers: z.string(), source: z.string().describe("the search result URL") },
  },
  safe((a: Parameters<typeof ideas.checkSimilar>[0]) => ideas.checkSimilar(a)),
);

server.registerTool(
  "save_idea_research",
  { description: "IDEA RESEARCHER. Save your findings for every idea in one call.", inputSchema: { sessionId: z.string(), research: z.array(ideas.IdeaResearchSchema) } },
  safe((a: Parameters<typeof ideas.saveIdeaResearch>[0]) => ideas.saveIdeaResearch(a)),
);

server.registerTool(
  "save_idea_reactions",
  { description: "IDEA REACTOR. Save your persona's reaction to every idea in one call.", inputSchema: { sessionId: z.string(), persona: Persona, reactions: z.array(ideas.ReactionSchema) } },
  safe((a: Parameters<typeof ideas.saveIdeaReactions>[0]) => ideas.saveIdeaReactions(a)),
);

server.registerTool(
  "finalize_ideas",
  { description: "IDEA CRITIC. Save the ratings, the picks and the cuts, and write the report. Every idea must be rated, and be either a pick or a cut.", inputSchema: { sessionId: z.string(), verdict: ideas.IdeaVerdictSchema } },
  safe((a: Parameters<typeof ideas.finalizeIdeas>[0]) => ideas.finalizeIdeas(a)),
);

const shutdown = async () => {
  await tools.shutdownAll();
  await ideas.shutdownIdeas();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);

await server.connect(new StdioServerTransport());
