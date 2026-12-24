---
name: calibrate
description: Check that the Ruthless subagents score sensibly by auditing reference sites with a known reputation (very good and deliberately bad), and measure how much scores vary between identical runs. Use when the user asks to calibrate, sanity-check or test the reliability of the scores.
argument-hint: [runs per site, default 2] [type: public-service|shop|portfolio|startup|other]
---

# Calibrate the Ruthless subagents

Arguments: `$ARGUMENTS`

1. **Plan.** Call `mcp__ruthless__calibration_plan`, passing `runs` if a number was given (default 2) and `kind` if a type of site was named (default: all types).
   - Tell the user in two lines how many audits it will run and that it uses their Claude usage. Then continue: they asked for it.
2. **Audit each reference site once per run, one audit at a time** (not several sites at once). For each audit, do exactly what `/audit` does, with no competitors or tasks:
   1. Call `mcp__ruthless__start_audit` with the site's URL and `freshResearch: true`, so every run is independent.
      - If the site can't be loaded and is optional, record it as skipped, with the reason, and move to the next site.
      - If a required site can't be loaded, record it as skipped too. The summary will flag it.
   2. Run `visitor-inexperienced`, `visitor-impatient`, `visitor-skeptical` and `competitor-researcher` **in parallel**, in one message with four Agent calls, and wait for them. Give each this prompt: `AUDIT ID: <id>. Site: <url>. Do your job as described in your instructions.`
   3. Run `critic` with the same prompt and wait for it. Keep the AUDIT ID.
   4. After each audit, tell the user one line: the site, the run number, and the score.
3. **Summarize.** Call `mcp__ruthless__calibration_summary` with every finished AUDIT ID and any skipped sites, plus the same `kind` if you used one.
4. **Report.** Show the summary table as returned. Then explain in plain words:
   - whether the scores can be trusted: good sites high, bad sites low, good always above bad
   - the noise floor: how many points a score can move by chance, so smaller changes between audits aren't real improvements
   - any issues it found, such as the critic being too harsh or too lenient somewhere
