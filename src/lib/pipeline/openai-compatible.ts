import { z } from "zod";
import { openAiCompatibleConfig, type OpenAiCompatibleConfig } from "./llm";

export type ModelFailureKind =
  | "config"
  | "connection"
  | "rate_limited"
  | "http"
  | "empty"
  | "invalid_json"
  | "schema";

/**
 * A provider call that produced no usable result. The message never carries
 * the provider's reply or the question, so it is safe to log.
 */
export class ModelFailure extends Error {
  constructor(
    readonly kind: ModelFailureKind,
    readonly status?: number,
  ) {
    super(`model call failed: ${kind}${status ? ` ${status}` : ""}`);
    this.name = "ModelFailure";
  }
}

export interface JsonCall<T> {
  model: string;
  system: string;
  user: string;
  schema: z.ZodType<T>;
  maxTokens: number;
  /** Defaults to the environment. Tests pass a stub server's address. */
  config?: OpenAiCompatibleConfig;
  /** Extra attempts after a 429, a 5xx or a dropped connection. */
  retries?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
}

/** Models in JSON mode need to be told the shape, so the prompt carries the schema. */
function withSchema(system: string, schema: z.ZodType): string {
  return `${system}\n\nReply with a single JSON object and nothing else. Every key is required; use null where a value is unknown. It must match this JSON Schema:\n${JSON.stringify(z.toJSONSchema(schema))}`;
}

/** Some models wrap JSON in a Markdown fence even in JSON mode. */
function unfence(text: string): string {
  const m = text.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1] : text;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One chat-completions call on an OpenAI-compatible endpoint, asking for JSON
 * output and validating it with the caller's zod schema. Anything else is a
 * ModelFailure. Server-side only: the key never leaves this process.
 */
export async function completeJson<T>(call: JsonCall<T>): Promise<T> {
  const cfg = call.config ?? openAiCompatibleConfig();
  if (!cfg.apiKey) throw new ModelFailure("config");
  const retries = call.retries ?? 1;

  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
        body: JSON.stringify({
          model: call.model,
          max_tokens: call.maxTokens,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: withSchema(call.system, call.schema) },
            { role: "user", content: call.user },
          ],
        }),
        signal: AbortSignal.timeout(call.timeoutMs ?? 55_000),
      });
    } catch (e) {
      // A timeout is not retried: the route's time budget would be gone.
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      if (attempt < retries && !timedOut) {
        await sleep((call.retryDelayMs ?? 500) * 2 ** attempt);
        continue;
      }
      throw new ModelFailure("connection");
    }

    if (!res.ok) {
      const transient = res.status === 429 || res.status >= 500;
      if (transient && attempt < retries) {
        await res.body?.cancel();
        await sleep((call.retryDelayMs ?? 500) * 2 ** attempt);
        continue;
      }
      throw new ModelFailure(res.status === 429 ? "rate_limited" : "http", res.status);
    }

    let content: unknown;
    try {
      const reply = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
      content = reply.choices?.[0]?.message?.content;
    } catch {
      throw new ModelFailure("invalid_json");
    }
    if (typeof content !== "string" || !content.trim()) throw new ModelFailure("empty");

    let json: unknown;
    try {
      json = JSON.parse(unfence(content));
    } catch {
      throw new ModelFailure("invalid_json");
    }
    const parsed = call.schema.safeParse(json);
    if (!parsed.success) throw new ModelFailure("schema");
    return parsed.data;
  }
}
