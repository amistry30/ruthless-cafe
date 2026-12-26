<img src="public/logo.svg" width="96" alt="">

# Ruthless Cafe

Ruthless Cafe picks two things apart: ideas and websites.

- **Have an idea?** Three simulated visitors react to it, a researcher checks who already does it, and a critic scores it next to three changed versions that might be better.
- **Don't know what to build?** Say what you're into. It comes up with eight ideas, checks what already exists, lets three simulated visitors loose on them, and leaves you two or three with a cheap test for each. [How brainstorming works](#brainstorming-ideas-idea).
- **Already have a website?** The same three visitors try to use it in a real browser and report whether it's easy to understand, use, trust and worth choosing. It doesn't hand out praise for a site that merely works.

```
URL → real browser journeys → 3 simulated visitors → evidence-backed critique → saved → run again → verified progress report
```

| Persona | Their question |
|---|---|
| **Inexperienced** | "Would someone who isn't particularly good with computers understand how to use this?" |
| **Impatient** | "Why am I having to work so hard to do something that should be simple?" |
| **Skeptical** | "Why should I use this website instead of something else?" |

There are two ways to run it:
- **[With Claude Code subagents](#run-with-claude-code-subagents-no-api-key):** uses your Claude subscription, no API key needed. **Recommended.**
- **[As a web app](#running-it-with-an-api-key-instead):** needs an Anthropic API key, or runs in a limited heuristic mode without one.

Both share the same browser engine, safety guards, scoring, database and dashboard.

---

## Quick start

You need a paid Claude plan. On a Mac or Linux, paste this into a terminal ([read the script first](site/install.sh)):

```bash
curl -fsSL https://amistry30.github.io/ruthless-cafe/install.sh | bash
```

It puts the cafe in a folder called `Ruthless-Cafe` and opens it. If [Claude Code](https://claude.com/claude-code) is missing, it asks before running Anthropic's installer. If [Node.js](https://nodejs.org) 22.13 or newer is missing, it keeps a copy inside the cafe's folder. On a Mac, double-click **Open Ruthless Cafe** in that folder to open it again. Paste the line again to update; your past runs are kept. If you downloaded the code yourself instead, you need both of those installed. Run this once in its folder:

```bash
npm install && npm run setup
```

Then, whenever you want to use it:

```bash
npm run cafe
```

Your browser opens on the cafe, where you do everything: see [Doing everything from the cafe](#doing-everything-from-the-cafe). (`npm run office`, the old name, still works.)

## Run with Claude Code subagents (no API key)

You need:
- [Claude Code](https://code.claude.com), signed in with your Claude subscription. Claude Code requires **macOS 13 or newer** on a Mac.
- Node.js ≥ 22.13

Then run each step in a terminal:

```bash
git clone https://github.com/amistry30/ruthless-cafe.git
```

```bash
cd ruthless-cafe
```

```bash
npm install
```

```bash
npm run setup
```

`npm run setup` finds a browser that starts on this computer and checks that Claude Code is installed. It uses Playwright's own Chromium, or your installed Google Chrome/Edge on older macOS versions. Then:

```bash
claude
```

Start Claude Code **from inside the `ruthless-cafe` folder** so it picks up this project's subagents, skills and MCP server. Then type:

```
/audit https://your-site.com
```

The first time, Claude Code asks you to approve the project's **`ruthless` MCP server** (the guarded browser), and then each of its tools. You can approve them one at a time or choose to always allow them.

Optional extras on the `/audit` line:
- `--competitor https://rival.com` adds a competitor the owner wants compared.
- `--task "Find the price of the basic plan"` adds something the visitors should try.

Both are remembered for repeat audits.

A repeat audit within two weeks reuses the last check of similar sites, as long as the site's title, headline and description haven't changed. The report says so and gives the date. `--fresh-research` (or the checkbox in the cafe) looks again.

### What happens
```
/audit <url>
 1. start_audit ─ the Ruthless MCP server runs the fixed browser journeys + ~46 automated checks
 2. in parallel, each in its own guarded browser:
      visitor-inexperienced  ┐
      visitor-impatient      ├─ browse step by step (look → act), think aloud, then score + save findings
      visitor-skeptical      ┘
      competitor-researcher ── web search → loads each alternative → compares → originality score
 3. critic ─ ranks problems, writes recommendations + verdict, finalizes the audit
 4. you get the verdict, the scores, the top problems, report.md, fix-prompts.md and a dashboard link
```

- **Subagents** are Markdown files in [`.claude/agents/`](.claude/agents/). Each has its own instructions, a restricted set of tools and a model: the visitors and researcher use Sonnet to save usage; the critics and the idea generator use Opus, because judging is what the grade depends on; the fixer uses your session's model. Runs started from the office page use Sonnet for the coordinator, which only follows a checklist.
- **The visitors' and critic's instructions are generated** from `src/personas.ts`, the same definitions the web app uses. After changing a persona, run `npm run agents:build`; the tests fail if you forget.
- **Subagents never touch the browser or the database directly.** They only use the tools of the **Ruthless MCP server** (`src/mcp/`), which wraps the same guarded engine as the web app:
  - no private or internal addresses
  - no purchases, messages or form submissions
  - fake evidence IDs are stripped
  - scores are sanity-checked
- **Audits are saved to the same database**, so `npm start` shows them in the dashboard with score history, before/after screenshots and verified progress.
- **To delete a run,** press **Delete** next to it under **Past runs**, or in a site's history. That removes its report, pictures and questions for good.

### Doing everything from the cafe

![The front page: a form on the left, and a pixel-art cafe with three tables, a counter and a cat on the right](docs/cafe.png)

```bash
npm run cafe
```

This opens the cafe in your browser. The first time, a pop-up explains how it works; **How it works** at the top brings it back, and **Full screen** under the cafe fills your screen with it. Choose **Grade a website**, **Brainstorm ideas** or **Judge my idea**, fill in the box and press **Start**. You watch the agents work, the result opens under the cafe, and you can ask the critic questions about it. There's nothing to type into Claude Code.

- **It uses your Claude plan unless you choose otherwise.** Behind the page, Ruthless starts the Claude Code installed on your computer, signed in as you (type `claude` once to sign in). An API key in `.env` is ignored here. The badge at the top shows how much of your plan is used, and a run stops rather than continue on paid extra usage. Under each finished run you can see what it used.
- **Or your own Anthropic API key.** Open **Change how you pay** under the form. Anthropic then bills you for each run, usually about $1, and a run that reaches $5 is stopped. The key is saved in `data/pay.json`, readable only by your account on this computer, and is handed only to your Claude Code.
- **The agents can't touch your computer.** They read strangers' websites, so they get no shell, no file access and none of your own connectors. Questions about a result are answered with no tools at all.
- **It only works on your own computer.** Starting agents is switched off unless the dashboard listens on `127.0.0.1`, and requests from other websites are refused.
- **One run at a time.** **Stop** ends it and everything it started, and so does closing the dashboard.

#### Showing someone an idea

**Download to share**, under an idea, makes one file you can send to a friend or a possible partner. It opens in any browser, without the internet. It has that one idea: its score, the reactions, the risk, the test and what's already out there. It leaves out the other ideas, your answers on the form and what you wrote about your tests. The idea's own text can still mention some of that, so read the file before you send it.

#### Your ideas

**Your ideas** at the top lists every idea from every brainstorm, best first: the ones you're testing, the ones worth testing, and the ones that were cut. A test with real people counts for more than the first verdict, so an idea the critic told you to stop moves to the cut ones. Startups and passion projects are kept apart because they're scored on different things. It's made from saved results, so it uses no Claude.

#### Finding a reason to exist

Every report says whether the site has a reason to exist next to the similar ones it found. **Find a better reason** goes one step further. You can say what you know or have that those sites don't, and you get the best case for using something else, then up to three reasons people could have to pick yours: who it's for, a sentence for the page, which sites it beats, whether it's true today, the biggest risk and a test for this week. It may also say there isn't one. Each comes with a prompt for Claude Code that won't put a sentence on your page before it's true.

It only knows what was seen on the similar sites, so check a rival yourself before you say it can't do something. It's one question to Claude, without web search, and it works on reports you already have.

#### Two sites side by side

Grade your site and a rival's, then open **Graded sites** and press **Compare** (or do it from **Reason to exist** in a report). You see both scores, both homepages, where the points went and which automated checks only one of them passes. It's made from the two saved reports, so it uses no Claude. Each site was graded by itself. A gap of 5 points or less is called too close, because grading the same site twice can differ by that much.

#### Fixing your site from the cafe

Under an audit's result, press **Fix this in my code** and choose the folder with your website's code.

1. **The fixer works on a copy.** Hidden files (such as `.env` and `.git`), likely passwords and keys, installed packages, links and very large files are left out. Your home folder, system folders and Ruthless's own folder are refused.
2. **It can only edit files in that copy.** No shell, no web, nothing outside the folder.
3. **You read every change** and tick the files you want. Files you've edited in the meantime are left alone.
4. **Undo** puts your files back. Nothing is committed or published.

It can't run your site's own tests, so try the site before you publish it. Copies are kept in `data/fixes/`; delete the run from **Past runs** when you no longer need its Undo.

`/audit` and `/idea` typed into Claude Code still work, and the cafe shows those live too.

What you're watching:

- **Audits:** each visitor sits at a table with a screen showing what they're really looking at, with what they're thinking in a speech bubble. The researcher pins up similar sites, everyone carries their score to the critic, and the final score goes on the menu board.
- **Ideas:** ideas go up as numbered cards, the three people vote, and the critic keeps a few and crosses out the rest.
- **Replays:** press "Watch the replay" on any report, including ones saved before these recordings existed.

Everything the characters say, feel or score comes from what the real agents recorded; only the walking is decoration. The same events are in the transcript below the picture, and the page respects your computer's "reduce motion" setting. Events are stored in `scene.jsonl` next to each run's other files, with test-account details removed.

### Testing the logged-in part of your site

If most of your site is behind a sign-in, give Ruthless a **test account** you created for it. Copy the example file:

```bash
cp test-accounts.example.json test-accounts.json
```

Then fill in your site's host, its login page URL, the username and the password. The file is git-ignored, so it is never committed. Every audit of that site, in the subagent and web-app versions alike, then:
- **signs in itself:** the Ruthless server types the password. **The AI never sees it**, and it is scrubbed from evidence, reports and logs.
- **tests the app:** a fixed journey visits the app's first screen and its menu pages with accessibility checks, so logged-in problems can be verified as fixed in later audits.
- **lets visitors continue past the wall:** each visitor first judges the logged-out site and its sign-up wall, then may call `log_in` to continue as if it had signed up.

**Look, don't touch.** Once signed in, nothing on the site can be changed:
- Buttons like *Join*, *Save*, *Add friend* or *RSVP* are refused. Only links and show/hide controls work.
- Every write request (POST, PUT, PATCH, DELETE) to your site is blocked by the browser itself, even one triggered by an innocent-looking button.
- Live connections (WebSockets) to your site stay closed.

If your app reads data with POST (e.g. GraphQL), list those paths under `"allowPostPaths": ["/graphql"]` for that site.

Sign-in fails, and the report says why, if the site uses a CAPTCHA or two-factor sign-in.

### Can you trust the scores? `/calibrate`

`/calibrate` audits the reference sites in [`calibration/sites.json`](calibration/sites.json), twice each by default:
- **public services:** GOV.UK, NHS, USA.gov
- **shops:** IKEA, Allbirds, Craigslist, plus two famously cluttered ones (Arngren, LingsCars)
- **portfolios:** Brittany Chiang, Josh Comeau, Bruno Simon
- **startups:** Stripe, Basecamp
- **deliberately terrible:** User Inyerface

To check one type only, name it: `/calibrate 2 shop` (or `portfolio`, `startup`, `public-service`). That result is saved separately and doesn't replace the full one.

It reports:
- whether each site landed in the band its reputation suggests
- whether every good site outranks every bad one
- **the noise floor:** how far the same site's score moves between identical runs

The result is saved, and from then on progress reports label changes smaller than the noise floor as "within normal run-to-run variation", so you don't celebrate a +3 that is really just chance.

**Result on 22 December 2026** (subagents, two runs per site):

| Site | Expected | Scores |
|---|---|---|
| GOV.UK | good (65–100) | 78, 78 |
| NHS | good | 79, 75 |
| USA.gov | good | 68, 70 |
| User Inyerface | poor (0–40) | 34, 32 |
| Arngren | poor | 32, 30 |
| LingsCars | poor | not graded: it showed a bot check |

**Shops, portfolios and startups** (same day, two runs per site; expected ranges were set before seeing any scores):

| Site | Type | Expected | Scores |
|---|---|---|---|
| IKEA | shop | good (65–100) | 66, 67 |
| Allbirds | shop | good | 55, 54 (**below**; its email pop-up comes back on every page after being closed, in an ordinary browser too) |
| Craigslist | shop | mixed (40–75) | 43, 41 |
| Arngren | shop | poor (0–40) | 29, 29 |
| Brittany Chiang | portfolio | good | 60, 56 (**below**) |
| Josh Comeau | portfolio | good | 61, 59 (**below**) |
| Stripe | startup | good | 62, 61 (**below**) |
| Basecamp | startup | good | 62, 62 (**below**) |
| Bruno Simon | portfolio | mixed | not graded: its 3D page crashed the test browser |

Repeat runs stayed within ±4 points. Good sites clearly outrank poor ones, but respected portfolios and startups tend to land around 56–62, so **compare a site with others of its type rather than reading 65 as a pass mark**. There is no deliberately poor portfolio or startup in the set yet. To cover your kind of site, add examples to `calibration/sites.json`.

It runs several full audits, so it uses a fair amount of your Claude usage. Run it once, and again after changing personas or scoring rules. Web-app mode has the same thing as a command (`--runs` sets audits per site):

```bash
npm run calibrate -- --runs 2
```

### Fixing your site: `/fix`

To let the **fixer** subagent edit your website's code, start Claude Code with your site's folder added:

```bash
claude --add-dir ../YourWebsite
```

Then type `/fix`. The fixer works through the fix prompts from your latest audit:
- **Code it changes:** only files in your site's folder, never the cafe itself.
- **Content it can't know:** it never invents business facts; it leaves `TODO`s and asks.
- **Git:** it leaves everything uncommitted for you to review.

Deploy the changes, then check whether they worked:

- **Quick re-check:** `/recheck`, or **Check my fixes** under the result in the cafe. The automated checks run again, and one visitor looks at the biggest problems they can't judge. Each problem comes back as fixed, partly fixed, still there or couldn't tell, with evidence. It also lists checks that passed before and fail now. There's no new score, because one visitor isn't enough for a fair one. On basecamp.com it used about a third as much of the plan as a full audit.
- **New grade:** `/audit` again, for a new score and a full comparison.

---

### Brainstorming ideas: `/idea`

The same three people can also pick apart ideas for a startup or a passion project:

```
/idea passion: I like film photography and maps, I know some Python, about 4 hours a week
```

If you leave something important out, it asks. Then:
1. **idea-generator** writes 8 ideas tied to your interests, skills and time.
2. **idea-researcher** searches the web and loads the closest existing alternatives in the guarded browser. It is given the ideas but not your profile.
3. **idea-reactor** runs three times, as the inexperienced, impatient and skeptical person, each saying whether they'd use every idea and why not.
4. **idea-critic** cuts the list to 2 or 3, each with its biggest risk and a cheap test to run this week.

Startups are rated on the problem, reachable audience, gap and feasibility. Passion projects are rated on enjoyment, learning, finishing and personal meaning, not on market size.

**Already have an idea?** Choose **Judge my idea** in the cafe, or tell `/idea` about it:

```
/idea startup: My own idea: a page where parents on a soccer team swap snack turns, $3 a month per team
```

It's written down as you described it, gaps included, and judged next to three versions that each change one thing. The result starts with yours, even if it was cut, and says why. In one real run this used about a third less than a brainstorm.

**To change an idea,** press **Change this idea** under it. The form opens with the idea filled in, and nothing runs until you press Start.

**To start building one,** press **Copy prompt to build this** under it in the cafe, make an empty folder, open Claude Code there and paste. The prompt covers the idea, your skills, the risks and the test. It prepares the test first and builds the first version when you say so. The prompts are also in `data/ideas/<id>/prompts.md`, and making them uses none of your plan.

**Testing it with real people:** **Plan my week**, under an idea worth testing, turns its test into day-by-day steps, a message to adapt, questions to ask and a sheet for what people do. The sheet saves itself, and the front page shows which day you're on. You send every message yourself. Press **Judge it again** when the week is over: the cafe adds up the sheet and the critic scores the idea on it. What you type in the name boxes stays on your computer; your notes go to Claude. Then you can plan the next week.

**Without a plan,** open **Tried the test? Get a new score** under the idea and say what happened. The critic judges only that idea again, which uses far less than a new brainstorm. What people did counts, what they said counts for little, and the score can go down. One report can lift a category by two points at most, and only with a reason.

The report is saved to `data/ideas/<id>/ideas.md` (the cafe can replay the session), and later sessions avoid repeating earlier ideas. If you tested an idea and had it judged again, the next brainstorm is also told how that went: the score, the decision and the critic's summary, but not your notes or anyone's name. **The reactions are simulated:** they find objections, but only real people can show that anyone wants the idea.

## Running it with an API key instead

Requires **Node.js ≥ 22.13** (uses the built-in `node:sqlite`).

```bash
npm install
cp -n .env.example .env             # add ANTHROPIC_API_KEY (or leave empty for heuristic mode)
npm run setup                       # finds or installs a browser that works on this computer
npm start                           # http://127.0.0.1:3000
```

Paste a URL, click **Audit this site**, and watch the progress log. A typical audit takes 2–8 minutes with AI, under 1 minute in heuristic mode. When it finishes, copy a fix prompt into Claude Code (see below), fix your site, and press **Run again & compare**.

Command line (useful in CI):

```bash
npm run audit -- https://example.com --competitor https://rival.com --task "Find the price of the basic plan"
```

This prints the scores and writes `report.md` and `fix-prompts.md` next to the screenshots in `data/audits/<id>/`.

---

## Fixing problems with Claude Code

**To send a result to someone**, press **Download to share** under it. You get one web-page file with the pictures inside, which opens in any browser without internet and can be printed or saved as a PDF. It leaves out your own tasks, the test account, and pictures and problems from inside a signed-in account, and it says that the visitors are simulated. Read it before you send it: the visitors' own words are included.

Every problem the audit finds comes with a **ready-to-paste prompt for Claude Code**, running in your website's repository:

- **One prompt per problem:** the "Copy fix prompt for Claude Code" button on each card in the confusion report.
- **One combined prompt** for the most damaging problems, in ranked order: the "Fix it with Claude Code" section of the report. It's also embedded in `report.md`.
- **All prompts in one file:** the "Download all prompts (.md)" button, `GET /api/audits/:id/prompts.md`, or `fix-prompts.md` from the CLI.

Each prompt contains:
- what a visitor experiences and why it matters
- the audit's evidence (page, element, observation)
- what to search for in the code (button text, CSS selectors from the accessibility scan, field names)
- the suggested fix
- **"done when" criteria** tied to the same automated check Ruthless re-runs, so a re-audit can verify the fix

Every prompt also includes rules:
- find the code before changing anything, and make the smallest fix
- **never invent facts about your business**; leave clearly marked TODOs and ask instead
- don't add dependencies unnecessarily
- report what changed

Findings the audit couldn't directly observe are marked so Claude checks the problem exists before touching anything.

Prompts are built from the stored report with no extra AI calls, so older audits have them too.

---

## How it works

```
src/
├── engine/            1. BROWSER TESTING ENGINE (Playwright)
│   ├── browser.ts        isolated, guarded browser contexts (SSRF guard on every request)
│   ├── inpage.js         in-page analyser: text, headings, fonts, tap targets, pop-ups, forms, trust signals
│   ├── collect.ts        snapshots, axe-core accessibility scan, screenshots, evidence log (E1, E2…)
│   ├── journeys.ts       fixed, repeatable journeys (same every audit → comparable)
│   ├── checks.ts         ~45 deterministic checks used to VERIFY fixes between audits
│   └── explorer.ts       AI persona walkthroughs: each persona drives the browser step by step
├── critic/            2. AI CRITIC
│   ├── llmCritic.ts      per-persona evaluation + combined synthesis (strict, evidence-cited)
│   ├── heuristicCritic.ts  no-AI fallback, scored from checks only (capped, clearly labelled)
│   ├── evidencePack.ts   what the critic sees: facts, checks, transcripts, screenshots
│   └── scoring.ts        totals, combined score, verdict sanity limits
├── research/          3. COMPETITOR RESEARCH ENGINE
│   └── competitors.ts    web search (Claude) → verify against sources → visit each competitor in the browser → compare
├── history/           4. REPORTING & HISTORY
│   └── compare.ts        previous vs current: score deltas, fixed / still present / worse / new / unverified
├── report/markdown.ts    shareable report (sections A–J)
├── providers/            pluggable AI providers: anthropic, openai-compatible, none
├── security/             urlGuard (SSRF) and actionGuard (no purchases / messages / irreversible actions)
├── db.ts                 SQLite persistence (sites, audits, findings, checks)
├── pipeline.ts           orchestrates one audit
├── queue.ts              job queue + live progress events
└── server.ts             REST API + SSE + static dashboard (public/)
```

### What happens in an audit

1. **Scripted journeys** (always run, identical every time, so they can be compared):
   - homepage first impression on desktop
   - homepage on a 390px phone
   - opening the phone menu
   - following the most prominent call to action, including trying to close a pop-up that's in the way
   - visiting the main menu pages
   - finding about / contact / pricing / privacy / help
   - 30 presses of the Tab key
   - filling in forms with dummy data and checking their validation, never submitting them
2. **Automated checks.** Each journey produces pass/fail checks, including every axe-core rule that ran. These are what make "fixed" claims verifiable.
3. **Competitor research and originality.** Up to 5 similar sites are gathered from:
   1. competitor URLs you supply (remembered for repeat audits)
   2. **live web search** (Anthropic provider), keeping only sites whose URL appeared in real search results
   3. as a fallback (any provider, or when search finds nothing), **AI suggestions**, each kept only if it loads in the browser

   Every site is visited, and the comparison step drops any that turn out not to be genuine alternatives, judged from what was actually on the page. The same step produces an **originality score (0–15) with a rationale naming the alternatives**. That score anchors the "Originality and Reason to Exist" category for all three personas: each persona may move it by at most ±3, and a blank is filled from it.
4. **Persona walkthroughs (AI).** Each persona gets a goal (plus any custom tasks you add) and drives a fresh browser one action at a time. It sees a screenshot and the list of clickable elements, records what it notices, what it thinks, where it gets confused and how confident it is, and gives up when that persona would.
5. **Critique (AI).** Each persona scores six categories (100 points) from the evidence. Then a synthesis pass ranks problems, splits accessibility into technical, practical and cognitive, writes prioritised fixes, gives the final verdict and reviews previous findings.
6. **History.** The audit is compared with the previous completed one for the same site.

### Honesty safeguards

- **Evidence is enforced, not requested.** Evidence IDs the AI cites that don't exist are stripped. A finding left with no valid evidence is downgraded to `unverified`.
- **"Not enough evidence" is a valid score.** Categories can be `null` (e.g. originality without competitor research). Totals are normalised over the categories that were actually scored.
- **"Fixed" means verified.** A previous problem is marked *fixed (verified)* only when its automated check ran again and passed, or the AI cites direct evidence of the fix. A problem that simply wasn't seen this time is reported as *not re-observed (unverified)*. The AI can't override a check-based status.
- **Verdict sanity limits.** The AI's verdict can be at most one band more generous than the measured score, and at most two bands harsher.
- **Facts vs opinions.** Competitor facts (observed in the browser, or from cited sources) are listed separately from opinions.
- **Heuristic mode says so.** With no AI provider, every report is labelled, category scores are capped at 80%, and originality isn't scored.

### Scoring

Each persona is scored independently:

| Category | Points |
|---|---|
| Ease of Understanding | 20 |
| Navigation and Usability | 20 |
| Accessibility and Inclusivity | 20 |
| Clarity of Purpose | 15 |
| User Trust and Confidence | 10 |
| Originality and Reason to Exist | 15 |

- **Combined score** = the average of the three normalised persona scores.
- **Final verdict:** Excellent ≥ 85 · Good ≥ 70 · Mediocre ≥ 50 · Poor ≥ 35 · Fundamentally Flawed < 35 · Potentially Unnecessary (when competitor evidence shows no convincing reason to exist).

---

## Configuration

All configuration is via environment variables (see `.env.example`). API keys live only on the server. They're never sent to the browser, and `/api/config` reports only which provider is active.

| Provider | Setup | Notes |
|---|---|---|
| **Anthropic (Claude)** — recommended | `ANTHROPIC_API_KEY=…` (optional `ANTHROPIC_MODEL`, default `claude-opus-5-5`) | Vision, structured outputs, **live web search** for competitor discovery. Server-side refusal fallback is enabled. |
| **OpenAI-compatible** | `AI_PROVIDER=openai-compatible`, `OPENAI_COMPAT_BASE_URL`, `OPENAI_COMPAT_API_KEY`, `OPENAI_COMPAT_MODEL` | Works with OpenAI, OpenRouter, Groq, local Ollama/vLLM, etc. No web search: similar sites come from AI suggestions, each verified by loading it, plus any URLs you supply. Set `OPENAI_COMPAT_VISION=false` for text-only models. |
| **None** | nothing set | Heuristic mode: real browser testing + automated checks only. Originality isn't scored. |

**Originality when you deploy.** With `ANTHROPIC_API_KEY` set, the originality section is filled on every audit, unless no genuine alternative can be verified; then the report says so instead of guessing. `GET /api/config` reports which method is active (`originality`: `web-search`, `ai-suggestions-verified` or `unavailable`), and the server logs a warning at startup if it isn't `web-search`. If your Anthropic organization has web search disabled, enable it in the Claude Console; otherwise audits fall back to verified AI suggestions.

To add another provider, implement `LLMProvider` in `src/providers/` (`json()` and optionally `research()`) and register it in `src/providers/index.ts`.

**Cost.** An AI audit makes roughly 3 × `PERSONA_MAX_STEPS` browsing calls (small, `EXPLORER_EFFORT=low`), 3 persona critiques and 1 synthesis (with screenshots, `CRITIC_EFFORT=high`), plus 2–3 research calls. Lower `PERSONA_MAX_STEPS` or `CRITIC_EFFORT` to reduce cost.

---

## Security and safe testing

| Risk | Protection |
|---|---|
| SSRF / internal network access | Every URL (the initial one, every redirect, every sub-resource, every WebSocket) is resolved and checked. The guard blocks loopback, private, link-local, carrier-grade NAT, multicast and reserved IPv4/IPv6 ranges, IPv4-mapped/NAT64/6to4 forms, cloud metadata hosts, internal hostnames (`localhost`, `*.internal`, `*.local`, single-label names), URLs containing credentials, and non-web ports. Service workers are disabled, so nothing bypasses the guard. |
| Real-world consequences | Clicks on purchase, checkout, donate, subscribe, send, submit, delete, unsubscribe, log out, `mailto:`/`tel:` links and downloads are refused and reported as **safety stops**. Non-search forms are never submitted, and any non-GET form navigation is blocked at the network layer. Payment pages and payment-provider hosts are blocked. Payment and password fields are never filled. Dummy data only (`test.visitor@example.com`). |
| Session isolation | Each journey and persona runs in a fresh browser context: no cookies or storage carried over, no permissions, no downloads. Each audit has its own browser process. |
| Credentials | API keys are server-side only. Optional `APP_ACCESS_TOKEN` protects the dashboard, API and screenshots (HttpOnly, SameSite=Strict cookie or Bearer header). |
| Abuse | Per-IP rate limit (30 audits/hour), bounded queue, per-audit time limit, strict CSP, and all audited-site and AI text is HTML-escaped in the dashboard. |

**DNS rebinding.** A hostile site could pass the check with a public address, then give the browser a private one. So the browser never looks names up itself: everything goes through a small proxy inside the app (`src/security/pinProxy.ts`) that connects only to the address it checked. With your own `BROWSER_PROXY`, that proxy has to refuse private destinations instead.

**Browser sandbox.** Chromium's sandbox is on. Some Linux systems and containers don't allow it; audits then run without it, and the log says so. For a public deployment, also block private ranges and `169.254.169.254` with the container network's own egress rules.

---

## Deploying

```bash
docker build -t ruthless .
docker run -d -p 3000:3000 -v ruthless-data:/data \
  -e APP_ACCESS_TOKEN='a-long-random-string' \
  -e ANTHROPIC_API_KEY='sk-ant-…' \
  ruthless
```

- **Put it behind HTTPS** (Caddy, nginx, or your host's load balancer) and always set `APP_ACCESS_TOKEN` on a public host.
- **Embed it in your own site** by reverse-proxying a path (e.g. `/ruthless/`) to the container, or call the REST API from your backend:

  | Method | Path | Purpose |
  |---|---|---|
  | `POST` | `/api/audits` | Start an audit. Body: `{ url, competitorUrls?, customTasks? }` → `{ id, siteId }` |
  | `GET` | `/api/audits/:id` | Status, live log and the full report JSON |
  | `GET` | `/api/audits/:id/events` | Server-sent progress events |
  | `GET` | `/api/audits/:id/report.md` | Markdown report |
  | `GET` | `/api/audits/:id/share` | The report as one web-page file, with its pictures inside |
  | `GET` | `/api/audits/:id/prompts` | Claude Code fix prompts (JSON: one per finding + a combined one) |
  | `GET` | `/api/audits/:id/prompts.md` | The same prompts as a markdown file |
  | `GET` | `/api/sites`, `/api/sites/:id` | Sites, and audit history with per-persona scores |

- **Persistence:** SQLite file plus screenshots in `DATA_DIR`. Mount it as a volume and back it up.
- **Hosting:** serverless platforms aren't a good fit (long-running browsers, a local disk, an in-process queue). Use a container host or a VM. To scale beyond one machine, swap the in-process queue in `src/queue.ts` for a real job queue, and SQLite for Postgres.

---

## Testing

```bash
npm run typecheck
npm run test:unit      # guards, fix prompts, originality, subagent MCP tools, agent files
npm run test:e2e       # full web-app workflow, entirely local (~3 min)
```

`npm run test:unit` includes `test/mcp.test.ts`, which plays the subagents' part by calling the Ruthless MCP tools directly against the sample sites. It covers:
- browsing, and unsafe clicks being refused
- fake evidence IDs being stripped
- unreachable competitors being dropped
- originality anchoring
- finalizing and comparing with the previous audit

It also starts the server over the real MCP protocol, and checks that `.claude/agents/` is up to date with `src/personas.ts` and only uses tools that exist.

To try the subagents against the flawed sample site:

```bash
npm run sample-site
```

In a second terminal:

```bash
ALLOW_PRIVATE_HOSTS=127.0.0.1:4100 claude
```

Then type `/audit http://127.0.0.1:4100/`.

The end-to-end test starts a deliberately bad sample website (`test/sample-site/v1`), a competitor site, a **mock AI server** and the real Ruthless server. It then:

1. audits v1 and asserts the obvious problems are found with real evidence
2. "fixes" the site (switches to v2) and audits again
3. asserts that fixes are **verified**, scores improve, history is stored, and before/after screenshots are paired
4. asserts the security guards hold (SSRF inputs, a redirect to the cloud metadata endpoint, no form ever submitted)

The mock AI only proves the plumbing works. Judgement quality needs a real provider.

Run the sample site yourself:

```bash
npm run sample-site
```

```bash
ALLOW_PRIVATE_HOSTS=127.0.0.1:4100 npm start
```

---

## Limitations

- **Sites that can't be graded:** if the homepage shows a bot check (such as Cloudflare's "Just a moment…") or an error page, the audit stops and says why instead of scoring the wrong page. Ruthless never tries to get past a bot check. Menu pages behind one are listed as not tested.
- **Judgement quality depends on the AI provider.** Heuristic mode finds measurable problems but can't judge clarity, value, or whether claims are believable.
- **Accessibility:** axe-core plus keyboard and visual checks catch only part of the real barriers. Reports explicitly do **not** claim WCAG compliance or non-compliance; that needs manual testing with assistive technology. The focus-visibility check is a style heuristic, labelled *inferred*.
- **Logged-in areas need a test account.** Without one, only the public pages are graded. With one, testing is look-don't-touch, so flows that save data aren't completed. Ruthless never creates accounts.
- **Single-page apps:** the agent waits for load and network idle; very slow client-side apps may be captured before they finish rendering.
- **Competitor discovery:** live web search is wired up for the Anthropic provider only. Other providers use AI-suggested sites, which are verified by loading them but limited to what the model knows, plus URLs you supply.
- **Fix prompts target Claude Code** in the site's repository. They can't fix problems outside the code (e.g. hosting, third-party widgets, business content you haven't written yet); for those, the prompt asks Claude to leave TODOs and tell you what's needed.
- **Matching findings across audits:** automated-check findings have stable IDs. AI findings reuse earlier keys when the critic recognises the same problem; when it doesn't, an old problem shows as *not re-observed (unverified)* rather than being falsely marked fixed.
- **Bot protection:** sites behind CAPTCHAs or aggressive bot blocking can't be audited; the run fails with the reason.
