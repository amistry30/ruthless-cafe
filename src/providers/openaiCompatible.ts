import { z } from "zod";
import { config } from "../config.js";
import { ProviderError, type JsonRequest, type LLMProvider } from "./types.js";

/**
 * Any provider that speaks the OpenAI-style chat completions API (OpenAI, OpenRouter, Together,
 * Groq, a local Ollama/vLLM server, ...). Configure OPENAI_COMPAT_BASE_URL / _API_KEY / _MODEL.
 * No built-in web search, so competitor research relies on user-supplied competitor URLs.
 */
export class OpenAICompatibleProvider implements LLMProvider {
  id = "openai-compatible";
  model = config.ai.openaiModel || "gpt-4o";
  capabilities = { vision: config.ai.openaiVision, webSearch: false };

  async json<T>(req: JsonRequest<T>): Promise<T> {
    const jsonSchema = z.toJSONSchema(req.schema, { target: "draft-7" });
    const content = req.parts
      .filter((p) => p.type === "text" || this.capabilities.vision)
      .map((p) => (p.type === "text" ? { type: "text", text: p.text } : { type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.base64}` } }));
    const body = {
      model: this.model,
      max_tokens: req.maxTokens ?? 16000,
      messages: [
        { role: "system", content: `${req.system}\n\nRespond ONLY with a JSON object matching this JSON Schema:\n${JSON.stringify(jsonSchema)}` },
        { role: "user", content },
      ],
      response_format: { type: "json_schema", json_schema: { name: req.schemaName, schema: jsonSchema, strict: false } },
    };
    let lastErr = "";
    for (let attempt = 0; attempt < 3; attempt++) {
      const resp = await fetch(`${config.ai.openaiBaseUrl}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...(process.env.OPENAI_COMPAT_API_KEY ? { authorization: `Bearer ${process.env.OPENAI_COMPAT_API_KEY}` } : {}) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10 * 60 * 1000),
      }).catch((e: Error) => {
        lastErr = e.message;
        return null;
      });
      if (!resp) continue;
      if (resp.status === 401 || resp.status === 403) throw new ProviderError("Provider authentication failed — check OPENAI_COMPAT_API_KEY");
      if (resp.status === 429 || resp.status >= 500) {
        lastErr = `HTTP ${resp.status}`;
        await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
        continue;
      }
      if (!resp.ok) throw new ProviderError(`Provider rejected the request: HTTP ${resp.status} ${(await resp.text()).slice(0, 300)}`);
      const data = (await resp.json()) as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
      const raw = data.choices?.[0]?.message?.content ?? "";
      const jsonText = raw.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
      try {
        return req.schema.parse(JSON.parse(jsonText));
      } catch (e) {
        lastErr = `invalid JSON from model: ${(e as Error).message.slice(0, 200)}`;
      }
    }
    throw new ProviderError(`Provider call failed: ${lastErr}`, true);
  }
}
