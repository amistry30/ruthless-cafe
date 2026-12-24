import dotenv from "dotenv";
import path from "node:path";

// quiet: dotenv otherwise logs to stdout, which would corrupt the MCP stdio protocol (src/mcp/server.ts)
dotenv.config({ quiet: true });

function int(name: string, fallback: number): number {
  const v = process.env[name];
  const n = v ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export type ProviderId = "anthropic" | "openai-compatible" | "none";

function detectProvider(): ProviderId {
  const explicit = (process.env.AI_PROVIDER ?? "").trim().toLowerCase();
  if (explicit === "anthropic" || explicit === "openai-compatible" || explicit === "none") return explicit;
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return "anthropic";
  if (process.env.OPENAI_COMPAT_API_KEY || process.env.OPENAI_COMPAT_BASE_URL) return "openai-compatible";
  return "none";
}

export const config = {
  port: int("PORT", 3000),
  host: process.env.HOST ?? "127.0.0.1",
  dataDir: path.resolve(process.env.DATA_DIR ?? "./data"),
  /** Optional shared secret protecting the dashboard + API when deployed. */
  accessToken: process.env.APP_ACCESS_TOKEN ?? "",

  ai: {
    provider: detectProvider(),
    anthropicModel: process.env.ANTHROPIC_MODEL ?? "claude-opus-5-5",
    /** effort for the critic calls (low|medium|high|xhigh|max) */
    criticEffort: (process.env.CRITIC_EFFORT ?? "high") as "low" | "medium" | "high" | "xhigh" | "max",
    /** effort for per-step persona browsing decisions */
    explorerEffort: (process.env.EXPLORER_EFFORT ?? "low") as "low" | "medium" | "high" | "xhigh" | "max",
    openaiBaseUrl: (process.env.OPENAI_COMPAT_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, ""),
    openaiModel: process.env.OPENAI_COMPAT_MODEL ?? "",
    openaiVision: (process.env.OPENAI_COMPAT_VISION ?? "true") !== "false",
  },

  audit: {
    concurrency: Math.max(1, int("AUDIT_CONCURRENCY", 1)),
    maxQueued: int("AUDIT_MAX_QUEUED", 10),
    maxNavPages: int("AUDIT_MAX_NAV_PAGES", 4),
    personaMaxSteps: int("PERSONA_MAX_STEPS", 7),
    navTimeoutMs: int("NAV_TIMEOUT_MS", 30000),
    maxAuditMs: int("MAX_AUDIT_MS", 15 * 60 * 1000),
    competitorLimit: Math.min(5, int("COMPETITOR_LIMIT", 5)),
  },

  security: {
    /** host:port pairs exempt from the private-network block. For local development ONLY. */
    allowPrivateHosts: list("ALLOW_PRIVATE_HOSTS").map((s) => s.toLowerCase()),
    allowedPorts: list("ALLOWED_PORTS").length ? list("ALLOWED_PORTS").map(Number) : [80, 443, 8080, 8443],
    /** Optional outbound proxy for the browser (e.g. an egress-filtering proxy). */
    browserProxy: process.env.BROWSER_PROXY ?? "",
    /**
     * When the server cannot resolve DNS itself and all browser traffic goes through BROWSER_PROXY,
     * allow hostnames that fail to resolve locally (the proxy resolves them and MUST enforce egress rules).
     */
    trustProxyDns: (process.env.TRUST_PROXY_DNS ?? "false") === "true",
  },

  browser: {
    /**
     * Which browser runs the audits. Empty = Playwright's own Chromium. Set by `npm run setup` when
     * that isn't available (e.g. macOS 12/13, which Playwright 1.63 no longer ships Chromium for):
     *   BROWSER_CHANNEL=chrome            → your installed Google Chrome (or msedge)
     *   BROWSER_EXECUTABLE_PATH=/path/... → a specific Chrome/Chromium binary
     */
    channel: process.env.BROWSER_CHANNEL ?? "",
    executablePath: process.env.BROWSER_EXECUTABLE_PATH ?? "",
  },
};

export type AppConfig = typeof config;
