import "server-only";
import crypto from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { hitRateLimit } from "@/lib/onboarding/rate-limit";

/**
 * Per-IP request limits for the routes that cost money or guess passwords.
 *
 * With UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or the KV_REST_API_*
 * names the Vercel Marketplace sets) the counters live in Upstash Redis and
 * are shared by every serverless instance. Without them, or when Upstash does
 * not answer in time, the in-memory limiter used by the application form
 * counts instead: per instance, best effort, never a reason to refuse a visitor.
 *
 * Privacy: Redis only ever sees a SHA-256 of the IP, and a counter expires with
 * its window. The question and the answer are never part of a key.
 */
export type LimitName = "answer" | "login";

export interface LimitRule {
  limit: number;
  windowSeconds: number;
  message: string;
}

export const RULES: Record<LimitName, LimitRule> = {
  // Each answer is a paid model call: a person asking follow-ups stays well under this.
  answer: {
    limit: 10,
    windowSeconds: 10 * 60,
    message: "You have asked a lot of questions in a short time. Please wait a few minutes and try again.",
  },
  // Counts every attempt, successful or not, before the password is checked.
  login: {
    limit: 20,
    windowSeconds: 15 * 60,
    message: "Too many sign-in attempts from this connection. Try again in a few minutes.",
  },
};

/** Milliseconds Upstash gets to answer before the in-memory limiter decides instead. */
const UPSTASH_TIMEOUT_MS = 1500;

export type LimitResult = { ok: true } | { ok: false; retryAfterSeconds: number };

/** The caller's address as the hosting platform reports it; "local" when no proxy header is present (dev). */
export function clientIp(request: Request): string {
  return request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

function upstashCredentials(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

const upstashLimiters = new Map<string, Ratelimit>();

function upstashLimiter(name: LimitName, credentials: { url: string; token: string }): Ratelimit {
  const key = `${name}:${credentials.url}`;
  let limiter = upstashLimiters.get(key);
  if (!limiter) {
    const rule = RULES[name];
    limiter = new Ratelimit({
      redis: new Redis(credentials),
      limiter: Ratelimit.slidingWindow(rule.limit, `${rule.windowSeconds} s`),
      prefix: `dem-fragen:rl:${name}`,
      timeout: UPSTASH_TIMEOUT_MS,
      analytics: false,
    });
    upstashLimiters.set(key, limiter);
  }
  return limiter;
}

const fingerprint = (ip: string) => crypto.createHash("sha256").update(ip).digest("hex").slice(0, 32);

export async function checkRateLimit(name: LimitName, ip: string, now = Date.now()): Promise<LimitResult> {
  const rule = RULES[name];
  const credentials = upstashCredentials();
  if (credentials) {
    try {
      const { success, reset } = await upstashLimiter(name, credentials).limit(fingerprint(ip));
      return success ? { ok: true } : { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((reset - now) / 1000)) };
    } catch (err) {
      // The error class only: a failure message could carry the request URL.
      console.error(`[rate-limit] upstash unavailable for ${name}: ${err instanceof Error ? err.name : "unknown"}`);
    }
  }
  const wait = hitRateLimit(`${name}:${fingerprint(ip)}`, now, rule.limit, rule.windowSeconds * 1000);
  return wait === null ? { ok: true } : { ok: false, retryAfterSeconds: wait };
}

/** The 429 response for a refused request, or null when the request may go on. */
export async function rateLimitResponse(
  name: LimitName,
  request: Request,
  headers: Record<string, string> = {},
): Promise<Response | null> {
  const result = await checkRateLimit(name, clientIp(request));
  if (result.ok) return null;
  return Response.json(
    { error: RULES[name].message, retryAfterSeconds: result.retryAfterSeconds },
    { status: 429, headers: { ...headers, "Retry-After": String(result.retryAfterSeconds) } },
  );
}
