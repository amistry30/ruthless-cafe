import http from "node:http";

/**
 * A fake OpenAI-compatible LLM used ONLY by the e2e test, so the full AI pipeline (persona
 * browsing, critique, synthesis, competitor comparison, history review) can be exercised
 * without an API key. Its answers are canned but derived from the prompt it receives.
 */
type Msg = { role: string; content: string | { type: string; text?: string }[] };

function textOf(messages: Msg[]): string {
  return messages.map((m) => (typeof m.content === "string" ? m.content : m.content.map((c) => c.text ?? "").join("\n"))).join("\n");
}

function respond(name: string, prompt: string): unknown {
  const current = prompt.split("=== PREVIOUS AUDIT")[0];
  // judge only the audited site (critic facts / explorer's current page), not competitor evidence
  const improved = !/Main heading\(s\): NONE|Visible text near the top: "[^"]*Synergize/.test(current);
  if (name === "persona_step") {
    const persona = /PERSONA: The (\w+)/.exec(prompt)?.[1] ?? "";
    const step = Number(/Step (\d+) of/.exec(prompt)?.[1] ?? 1);
    const els = [...prompt.matchAll(/\[(r\d+)\] (link|button)[^"\n]*"([^"]+)"/g)];
    const target = els.find((m) => /started|how|booking|pricing|prices|about/i.test(m[3])) ?? els[0];
    if (persona === "Skeptical" && !improved) {
      return { observation: "Buzzwords everywhere and a pop-up.", thought: "Who even runs this?", confusion: "I can't tell what this company actually does or who is behind it.", confidence: 1, goal_progress: "no progress", action: { type: "give_up", element_id: null, text: null, reason: "No facts, only jargon." } };
    }
    if (step === 1 && target) {
      return { observation: `I see a button "${target[3]}".`, thought: "Let me try the obvious thing.", confusion: improved ? null : "The text is so faint I can barely read it.", confidence: improved ? 4 : 2, goal_progress: "some progress", action: { type: "click", element_id: target[1], text: null, reason: "It's the most obvious action" } };
    }
    return { observation: "I found what I was looking for.", thought: improved ? "That was easy." : "That took effort.", confusion: null, confidence: 4, goal_progress: "goal achieved", action: { type: "done", element_id: null, text: null, reason: "done" } };
  }
  if (name === "persona_evaluation") {
    const base = improved ? 0.82 : 0.3;
    const sc = (max: number) => ({ points: Math.round(max * base), rationale: improved ? "Clear, plain wording and visible next steps (E1)." : "Jargon, faint text and a pop-up block understanding (E1).", evidence: ["E1"] });
    const findings = improved
      ? [{ key: "minor-polish", title: "Testimonials are thin", what_happened: "Only one testimonial is shown.", why_confusing: "Skeptics want more proof.", visitor_thought: "Is that one review real?", abandonment_risk: "low", fix: "Show 3-5 recent reviews with dates.", fix_benefit: "Builds trust.", severity: "low", problem_type: "cognitive", certainty: "observed", evidence: ["E1"], url: null, related_checks: [] }]
      : [
          { key: "jargon-heavy-hero", title: "Headline is meaningless buzzwords", what_happened: "The hero says 'Synergize your holistic pet-care ecosystem'.", why_confusing: "Nobody knows what is being sold.", visitor_thought: "Is this dog walking or software?", abandonment_risk: "high", fix: "Say 'Dog walking in Bristol, booked in two minutes'.", fix_benefit: "Visitors understand the offer instantly.", severity: "critical", problem_type: "cognitive", certainty: "observed", evidence: ["E1", "E999"], url: null, related_checks: ["text.jargon"] },
          { key: "hidden-owner", title: "No idea who runs the site", what_happened: "No About page.", why_confusing: "Trust requires a name.", visitor_thought: "Who am I giving my dog to?", abandonment_risk: "high", fix: "Add an About page.", fix_benefit: "Trust.", severity: "high", problem_type: "cognitive", certainty: "observed", evidence: ["E1"], url: null, related_checks: ["trust.about"] },
          { key: "maybe-slow-support", title: "Support might be slow", what_happened: "Speculation with no evidence.", why_confusing: "n/a", visitor_thought: "", abandonment_risk: "low", fix: "Publish response times.", fix_benefit: "Sets expectations.", severity: "low", problem_type: "practical", certainty: "observed", evidence: ["E12345"], url: null, related_checks: [] },
        ];
    return {
      first_impression: improved ? "A dog-walking service in Bristol with prices up front." : "A grey wall of jargon behind a newsletter pop-up.",
      verdict: improved ? "would use" : "would leave",
      would_recommend: improved,
      summary: improved ? "Clear and quick." : "Leaves within seconds.",
      scores: { understanding: sc(20), navigation: sc(20), accessibility: sc(20), purpose: sc(15), trust: sc(10), originality: { points: null, rationale: "Not enough competitor evidence.", evidence: [] } },
      findings,
      abandonment_points: improved ? [] : [{ where: "Newsletter pop-up on arrival", why: "Covers the page before anything is explained.", evidence: ["E1"], url: null }],
    };
  }
  if (name === "audit_synthesis") {
    const keys = [...prompt.matchAll(/^([a-z0-9:.-]+) \| (critical|high|medium|low) \|/gm)].map((m) => m[1]);
    const prevKeys = [...(prompt.split("=== PREVIOUS AUDIT")[1] ?? "").matchAll(/^([a-z0-9:.-]+) \| (critical|high|medium|low) \|/gm)].map((m) => m[1]);
    return {
      first_impressions: improved ? "Purpose is obvious within seconds." : "The purpose is buried under jargon and a pop-up.",
      biggest_problems: keys.slice(0, 5),
      accessibility: { technical: ["Contrast"], practical: ["Pop-up"], cognitive: ["Jargon"] },
      recommendations: {
        critical: improved ? [] : [{ title: "Rewrite the headline", solution: "Say what you do in plain words.", benefit: "Instant understanding.", related_findings: ["jargon-heavy-hero", "nonexistent-key"] }],
        high: [], medium: [], low: [],
      },
      final_verdict: improved ? "Excellent" : "Fundamentally Flawed",
      final_explanation: improved ? "Much better." : "Broken at the first screen.",
      // claims everything previous is fixed — the app must not let this override automated checks
      previous_findings_review: prevKeys.map((k) => ({ key: k, status: "fixed-verified", how: "The mock says so." })),
      progress_narrative: prevKeys.length ? { improved: ["Headline rewritten"], worse: [], remaining: [], easier_to_use: "Yes.", next_steps: ["Add more reviews"] } : null,
    };
  }
  if (name === "competitor_suggestions") {
    // 4102 loads but is NOT a real alternative (judged below); 4104 is genuine; 4103 doesn't load at all
    return {
      problem_solved: "Booking local dog walkers.",
      candidates: [
        { name: "BadDogCo", url: "http://127.0.0.1:4102/", what_it_offers: "Pet care software" },
        { name: "GhostWalkers", url: "http://127.0.0.1:4103/", what_it_offers: "Dog walking (made up — should be dropped)" },
        { name: "WalkiesNow", url: "http://127.0.0.1:4104/", what_it_offers: "Dog walking in Bristol" },
      ],
    };
  }
  if (name === "competitor_analysis") {
    const listed = [...prompt.matchAll(/^- (.+?) \((http[^)]+)\) \[found via/gm)].map((m) => ({ name: m[1], url: m[2] }));
    return {
      relevance: listed.map((c) => ({ competitor: c.name, is_genuine_alternative: !c.url.includes(":4102"), reason: c.url.includes(":4102") ? "Observed page is jargon-heavy software, not a dog-walking service." : "Same service, same city." })),
      comparison: listed.filter((c) => !c.url.includes(":4102")).map((c) => ({ competitor: c.name, ease_of_use: "Easier", accessibility: "Better", functionality: "Similar", clarity: "Clearer", differentiation: "None", value_proposition: "Clearer" })),
      differentiation: "Nothing observable.",
      underserved_audience: null,
      necessity_verdict: "The alternatives do the same thing more clearly.",
      reason_to_exist: "weak",
      originality_points: 5,
      originality_rationale: "PawWalk and WalkiesNow offer the same local dog-walking booking; the target shows no visible advantage.",
      facts: ["Competitor homepage states prices up front (observed)."],
      opinions: ["The target offers no visible advantage."],
    };
  }
  return {};
}

export function startMockLlm(port = 4300): Promise<{ server: http.Server; calls: Record<string, number> }> {
  const calls: Record<string, number> = {};
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const j = JSON.parse(body || "{}");
      const name: string = j.response_format?.json_schema?.name ?? "unknown";
      calls[name] = (calls[name] ?? 0) + 1;
      const content = JSON.stringify(respond(name, textOf(j.messages ?? [])));
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content }, finish_reason: "stop" }] }));
    });
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ server, calls })));
}
