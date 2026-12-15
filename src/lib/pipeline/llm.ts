import Anthropic from "@anthropic-ai/sdk";
import { models, openAiCompatibleDefaults } from "@/config/models";

export type Provider = "mock" | "anthropic" | "openai-compatible";

const nonEmpty = (v: string | undefined) => (v?.trim() ? v.trim() : undefined);

/**
 * Which provider LLM_PROVIDER selects. Unset means "anthropic" when
 * ANTHROPIC_API_KEY is set (the behaviour before the provider setting existed)
 * and "mock" otherwise.
 */
export function provider(): Provider {
  const chosen = nonEmpty(process.env.LLM_PROVIDER)?.toLowerCase();
  if (chosen === "mock" || chosen === "anthropic" || chosen === "openai-compatible") return chosen;
  if (chosen) throw new Error(`LLM_PROVIDER must be mock, anthropic or openai-compatible, not "${chosen}".`);
  return process.env.ANTHROPIC_API_KEY ? "anthropic" : "mock";
}

/** The environment variable that holds the selected provider's key, if it needs one. */
export function providerKeyName(p: Provider): "ANTHROPIC_API_KEY" | "OPENAI_COMPATIBLE_API_KEY" | null {
  return p === "anthropic" ? "ANTHROPIC_API_KEY" : p === "openai-compatible" ? "OPENAI_COMPATIBLE_API_KEY" : null;
}

/**
 * "live" calls the selected provider; "mock" uses local stand-ins. Mock is the
 * default when no key is configured, so the app runs without one. LLM_MODE
 * forces either mode: "mock" always wins, and "live" with no provider chosen
 * means Anthropic, as before.
 */
export function llmMode(): "live" | "mock" {
  const forced = nonEmpty(process.env.LLM_MODE)?.toLowerCase();
  if (forced === "mock") return "mock";
  const p = provider();
  if (forced === "live") return "live";
  const key = providerKeyName(p);
  return key && process.env[key] ? "live" : "mock";
}

/** The provider live calls go to; "anthropic" when LLM_MODE=live is forced with none chosen. */
export function liveProvider(): Exclude<Provider, "mock"> {
  const p = provider();
  return p === "mock" ? "anthropic" : p;
}

/** The model ids live calls use, for the answer's label and the eval trace. */
export function liveModels(): { provider: Exclude<Provider, "mock">; classifier: string; answerer: string } {
  const p = liveProvider();
  if (p === "anthropic") return { provider: p, ...models };
  const c = openAiCompatibleConfig();
  return { provider: p, classifier: c.classifierModel, answerer: c.answererModel };
}

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string | undefined;
  classifierModel: string;
  answererModel: string;
}

/** Server-side only. Never exposed to the browser. */
export function openAiCompatibleConfig(): OpenAiCompatibleConfig {
  const d = openAiCompatibleDefaults;
  return {
    baseUrl: (nonEmpty(process.env.OPENAI_COMPATIBLE_BASE_URL) ?? d.baseUrl).replace(/\/+$/, ""),
    apiKey: nonEmpty(process.env.OPENAI_COMPATIBLE_API_KEY),
    classifierModel: nonEmpty(process.env.OPENAI_COMPATIBLE_CLASSIFIER_MODEL) ?? d.classifier,
    answererModel: nonEmpty(process.env.OPENAI_COMPATIBLE_ANSWERER_MODEL) ?? d.answerer,
  };
}

let client: Anthropic | undefined;

/** Server-side only. Reads ANTHROPIC_API_KEY from the environment. */
export function anthropic(): Anthropic {
  client ??= new Anthropic({ maxRetries: 2, timeout: 55_000 });
  return client;
}
