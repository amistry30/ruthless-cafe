---
name: recheck
description: Quick re-check after fixing a website. Says which problems from an earlier Ruthless audit are fixed, still there or unclear, using the automated checks and one visitor, without a new score. Use when the user asks whether their fixes worked.
argument-hint: [audit id or site url]
---

# Quick re-check

Arguments: `$ARGUMENTS`

1. **Run the `rechecker` subagent** and wait for it. Prompt: `Audit: <the argument, or "latest">. Do your job as described in your instructions.`
2. **Report.** Show its result as returned. Don't add a score: one visitor isn't enough for a fair one. Then mention `/audit <url>` for a full new grade.
