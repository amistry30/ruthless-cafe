import { config } from "../config.js";
import { AnthropicProvider } from "./anthropic.js";
import { OpenAICompatibleProvider } from "./openaiCompatible.js";
import type { LLMProvider } from "./types.js";

export function getProvider(): LLMProvider | null {
  switch (config.ai.provider) {
    case "anthropic":
      return new AnthropicProvider();
    case "openai-compatible":
      return new OpenAICompatibleProvider();
    default:
      return null; // heuristic-only mode
  }
}

/** Safe for the browser: never includes keys. */
export function providerStatus() {
  const p = getProvider();
  return {
    provider: p?.id ?? "none",
    model: p?.model ?? null,
    mode: p ? "ai" : "heuristic",
    vision: p?.capabilities.vision ?? false,
    webSearch: p?.capabilities.webSearch ?? false,
    personaMaxSteps: config.audit.personaMaxSteps,
    /** how the originality category gets filled */
    originality: !p
      ? "unavailable"
      : p.capabilities.webSearch
        ? "web-search"
        : "ai-suggestions-verified",
    originalityNote: !p
      ? "Originality isn't scored without an AI provider."
      : p.capabilities.webSearch
        ? "Similar sites are found with live web search, visited in the browser, and compared."
        : "This provider has no web search: similar sites are suggested by the AI and kept only if they load and are confirmed as real alternatives. Add competitor URLs for best results.",
    note: p
      ? undefined
      : "No AI provider configured. Audits run in heuristic mode: real browser testing and automated checks, but no AI persona walkthroughs, no AI judgement, and no competitor discovery.",
  };
}

export type { LLMProvider };
