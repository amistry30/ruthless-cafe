import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { config } from "../config.js";
import { ProviderError, type JsonRequest, type LLMProvider, type Part, type ResearchResult } from "./types.js";

/** Claude via the official Anthropic SDK. Credentials come from the server environment only. */
export class AnthropicProvider implements LLMProvider {
  id = "anthropic";
  model = config.ai.anthropicModel;
  capabilities = { vision: true, webSearch: true };
  private client = new Anthropic({ maxRetries: 3, timeout: 10 * 60 * 1000 });

  private content(parts: Part[]): Anthropic.Beta.BetaContentBlockParam[] {
    return parts.map((p) =>
      p.type === "text"
        ? { type: "text" as const, text: p.text }
        : { type: "image" as const, source: { type: "base64" as const, media_type: p.mediaType, data: p.base64 } },
    );
  }

  async json<T>(req: JsonRequest<T>): Promise<T> {
    try {
      const response = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: req.maxTokens ?? 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default", // if the model declines on policy grounds, the API retries on its default fallback
        system: req.system,
        output_config: {
          effort: req.effort ?? config.ai.criticEffort,
          format: betaZodOutputFormat(req.schema as never),
        },
        messages: [{ role: "user", content: this.content(req.parts) }],
      });
      if (response.stop_reason === "refusal") {
        throw new ProviderError(`Model declined the request (${response.stop_details?.category ?? "unspecified"})`);
      }
      if (response.stop_reason === "max_tokens") throw new ProviderError("Model response was cut off (max_tokens)", true);
      const parsed = response.parsed_output as T | null;
      if (!parsed) throw new ProviderError("Model returned output that did not match the schema", true);
      return req.schema.parse(parsed);
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if (e instanceof Anthropic.AuthenticationError) throw new ProviderError("Anthropic authentication failed — check ANTHROPIC_API_KEY");
      if (e instanceof Anthropic.RateLimitError) throw new ProviderError("Anthropic rate limit reached", true);
      if (e instanceof Anthropic.BadRequestError) throw new ProviderError(`Anthropic rejected the request: ${e.message}`);
      if (e instanceof Anthropic.APIError) throw new ProviderError(`Anthropic API error ${e.status}: ${e.message}`, (e.status ?? 0) >= 500);
      throw new ProviderError(`Anthropic call failed: ${(e as Error).message}`, true);
    }
  }

  async research(req: { system: string; prompt: string; maxSearches?: number }): Promise<ResearchResult> {
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: req.prompt }];
    const sources = new Map<string, string>();
    let text = "";
    for (let turn = 0; turn < 4; turn++) {
      const response = await this.client.beta.messages.create({
        model: this.model,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        system: req.system,
        output_config: { effort: "medium" },
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: req.maxSearches ?? 6 }],
        messages,
      });
      if (response.stop_reason === "refusal") throw new ProviderError("Model declined the research request");
      for (const block of response.content) {
        if (block.type === "text") {
          text += block.text;
          for (const c of block.citations ?? []) {
            if ("url" in c && c.url) sources.set(c.url, ("title" in c && c.title) || c.url);
          }
        } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) if (r.type === "web_search_result") sources.set(r.url, r.title);
        }
      }
      if (response.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: response.content as Anthropic.Beta.BetaContentBlockParam[] });
    }
    return { text, sources: [...sources].map(([url, title]) => ({ url, title })) };
  }
}
