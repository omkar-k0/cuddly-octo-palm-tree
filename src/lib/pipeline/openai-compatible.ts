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
 * Runs one attempt under a deadline of our own. AbortSignal.timeout is not used
 * alone: its timer does not keep the process awake, and a call on a socket the
 * gateway never answers could then wait long past its deadline (a question
 * stalled for well over an hour in a live eval run). The race settles the
 * attempt at the deadline even when the request itself does not.
 */
async function within<T>(ms: number, attempt: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new DOMException("The model call timed out.", "TimeoutError");
      controller.abort(error);
      reject(error);
    }, ms);
  });
  try {
    return await Promise.race([attempt(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}

/** One HTTP attempt: the status of a failed reply, or the reply's content, or a body that is not JSON. */
type Reply = { kind: "http"; status: number } | { kind: "invalid" } | { kind: "ok"; content: unknown };

async function send<T>(cfg: OpenAiCompatibleConfig, call: JsonCall<T>, signal: AbortSignal): Promise<Reply> {
  const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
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
    signal,
  });
  if (!res.ok) {
    await res.body?.cancel();
    return { kind: "http", status: res.status };
  }
  try {
    const reply = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    return { kind: "ok", content: reply.choices?.[0]?.message?.content };
  } catch {
    return { kind: "invalid" };
  }
}

/**
 * One chat-completions call on an OpenAI-compatible endpoint, asking for JSON
 * output and validating it with the caller's zod schema. Anything else is a
 * ModelFailure. Server-side only: the key never leaves this process.
 */
export async function completeJson<T>(call: JsonCall<T>): Promise<T> {
  const cfg = call.config ?? openAiCompatibleConfig();
  if (!cfg.apiKey) throw new ModelFailure("config");
  const retries = call.retries ?? 1;
  const timeoutMs = call.timeoutMs ?? 55_000;

  for (let attempt = 0; ; attempt++) {
    let reply: Reply;
    try {
      reply = await within(timeoutMs, (signal) => send(cfg, call, signal));
    } catch (e) {
      // A timeout is not retried: the route's time budget would be gone.
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      if (attempt < retries && !timedOut) {
        await sleep((call.retryDelayMs ?? 500) * 2 ** attempt);
        continue;
      }
      throw new ModelFailure("connection");
    }

    if (reply.kind === "http") {
      const transient = reply.status === 429 || reply.status >= 500;
      if (transient && attempt < retries) {
        await sleep((call.retryDelayMs ?? 500) * 2 ** attempt);
        continue;
      }
      throw new ModelFailure(reply.status === 429 ? "rate_limited" : "http", reply.status);
    }
    if (reply.kind === "invalid") throw new ModelFailure("invalid_json");

    const content = reply.content;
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
