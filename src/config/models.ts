/**
 * Claude model IDs. Taken from Anthropic's current model table (checked
 * Nov 2026), not from memory. Change here only.
 *
 * - classifier: cheap, fast routing call
 * - answerer:   the cited answer, run only when sources were retrieved
 */
export const models = {
  classifier: "claude-haiku-5-5",
  answerer: "claude-opus-5-5",
} as const;

/** Effort per call. Opus 5.5 defaults to "medium"; set explicitly. */
export const effort = {
  classifier: "low",
  answerer: "medium",
} as const;

/**
 * Defaults for the "openai-compatible" provider: the Experiential Labs gateway
 * serving standard DeepSeek for both calls (see docs/adr/0003). Each can be
 * overridden by an environment variable; see .env.example.
 */
export const openAiCompatibleDefaults = {
  baseUrl: "https://api.experientiallabs.ai/v1",
  classifier: "deepseek-v4.1-flash-1017",
  answerer: "deepseek-v4.1-flash-1017",
} as const;
