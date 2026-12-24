---
name: audit
description: Run a Ruthless usability audit of a website with subagents (three simulated visitors, a competitor researcher and a critic), save it to history and report the verdict. Use when the user asks to audit, grade, review or critique a website.
argument-hint: <url> [--competitor <url>]... [--task "<something the visitors should try>"]... [--fresh-research]
---

# Ruthless audit

Arguments: `$ARGUMENTS`

1. **Parse the arguments.**
   - The first URL is the site to audit (add `https://` if missing).
   - Each `--competitor <url>` is a competitor the owner wants compared.
   - Each `--task "<text>"` is something the visitors should try.
   - `--fresh-research` means look for competitors again, even if a recent audit already did.

   If no URL was given, ask for one and stop.

2. **Start.** Call `mcp__ruthless__start_audit` with `url`, plus `competitorUrls` and `customTasks` if any were given, and `freshResearch: true` for `--fresh-research`.
   - If it returns an error, tell the user plainly (e.g. a private or unreachable address) and stop.
   - Otherwise note the **AUDIT ID**.
   - Tell the user in one line that the browser journeys are done and the visitors are starting. A full audit takes several minutes.

3. **Run four subagents in parallel.** Use one message with four Agent calls, and wait for all of them. Don't run them in the background.
   - `visitor-inexperienced`
   - `visitor-impatient`
   - `visitor-skeptical`
   - `competitor-researcher`, unless `start_audit` said the competitor research is reused. Then run only the three visitors.

   Give each this prompt: `AUDIT ID: <id>. Site: <url>. Do your job as described in your instructions.`
   If one of them fails, carry on. The audit falls back to automated-check scores for a missing visitor, and the report says so.

4. **Run the `critic` subagent** with the same prompt and wait for it. It finalizes the audit.
   - If it fails, run it once more.
   - If it fails again, tell the user the audit could not be finalized, and give them the AUDIT ID.

5. **Report to the user.**
   - Show the critic's final block exactly as returned: verdict, score, persona scores, top problems, report paths, dashboard link.
   - Add one line on each visitor's walkthrough outcome, from their replies.
   - Then offer next steps:
     - `/fix`, to fix the top problems in the site's code
     - re-running `/audit <url>` after changes, to verify fixes and see progress
