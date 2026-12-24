---
name: idea
description: Brainstorm new startup, personal or passion-project ideas that fit the user's interests, skills and time, then stress-test them with subagents (existing alternatives, three simulated people, a critic) and recommend two or three to test. Also judges an idea the user already has. Use when the user asks for project or startup ideas, what they should build, or whether their idea is any good.
argument-hint: [startup|passion]: <your interests, skills and time>
---

# Ruthless ideas

Arguments: `$ARGUMENTS`

1. **Do they already have an idea** they want judged ("My own idea: …", "is this any good", "tear this apart")? Then pass it word for word as `ownIdea`. Interests may be empty. The cafe judges it next to three changed versions of it, and the steps below stay the same.

   Otherwise **get the person's profile** from the arguments and this conversation:
   - goal: `startup` (meant to have users or income) or `passion` (enjoyment, learning or meaning)
   - interests, skills, time per week, and any constraints (budget, place, things to avoid)

   If the goal is missing, or there are neither interests nor an idea, ask for everything that's missing in one short message and stop. If only skills or time are missing, go ahead, leave them empty and say so. Never make up facts about the person.
2. **Start.** Call `mcp__ruthless__start_ideas`. Note the **IDEA SESSION ID**. Tell the user in one line what's starting, and that it uses their Claude usage.
3. **Generate.** Run `idea-generator` with the prompt `IDEA SESSION ID: <id>. Do your job as described in your instructions.` and wait for it. If it fails, run it once more; if it fails again, tell the user and stop.
4. **Attack.** Use one message with four Agent calls, and wait for all of them. Don't run them in the background.
   - `idea-researcher`, with the same prompt
   - `idea-reactor` three times, adding `PERSONA: inexperienced.`, `PERSONA: impatient.` and `PERSONA: skeptical.`

   If one fails, carry on. The report says what's missing.
5. **Decide.** Run `idea-critic` with the same prompt and wait for it. If it fails, run it once more.
6. **Report.** Show the critic's report as returned, including the note that the ideas are criticized, not proven. Then offer to:
   - go deeper on one idea
   - run `/idea` again with a different direction (it won't repeat these)
   - run `/audit` on the site once they've built one
