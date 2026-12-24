import type { z } from "zod";

export type Part = { type: "text"; text: string } | { type: "image"; mediaType: "image/jpeg" | "image/png"; base64: string };

export interface JsonRequest<T> {
  system: string;
  parts: Part[];
  schema: z.ZodType<T>;
  schemaName: string;
  maxTokens?: number;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
}

export interface ResearchResult {
  text: string;
  sources: { url: string; title: string }[];
}

export interface LLMProvider {
  id: string;
  model: string;
  capabilities: { vision: boolean; webSearch: boolean };
  json<T>(req: JsonRequest<T>): Promise<T>;
  /** Web research with live search; only some providers support it. */
  research?(req: { system: string; prompt: string; maxSearches?: number }): Promise<ResearchResult>;
}

export class ProviderError extends Error {
  constructor(message: string, public readonly retryable = false) {
    super(message);
  }
}
