---
name: fix
description: Fix the most damaging problems from the latest Ruthless audit directly in the website's own code, using the fixer subagent. Only when the user asks to fix their site after an audit.
argument-hint: [audit id or site url]
---

# Fix problems from a Ruthless audit

Arguments: `$ARGUMENTS`

1. **Find the website's code.** It has to be a folder added to this session (started with `claude --add-dir ../YourWebsite`, or added with `/add-dir`), separate from the Ruthless project.
   - If no such folder is available, explain how to add it and stop. Never edit the Ruthless project itself.
   - If there are several candidates, ask which one.
2. **Check before editing.** Tell the user which folder will be edited. Changes are left uncommitted for them to review.
3. **Run the `fixer` subagent** and wait for it. Prompt: `Website code folder: <absolute path>. Audit: <the argument, or "latest">. Fix the most damaging problems as described in your instructions.`
4. **Report the fixer's summary.** Include fixed / skipped / needs-you items and the changed files. Then remind the user to:
   - review the changes
   - deploy them
   - run `/recheck` to see which problems are gone, or `/audit <url>` for a new score
