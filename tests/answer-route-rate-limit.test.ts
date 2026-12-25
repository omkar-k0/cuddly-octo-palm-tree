import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Intent (DEF-20 item 2): /api/answer refuses an IP that asks too often, with
 * a friendly message and Retry-After, before any model call is made. The
 * answer pipeline is replaced; the route and the limiter are real.
 */
const pipeline = vi.hoisted(() => ({ answerQuery: vi.fn() }));
vi.mock("@/lib/pipeline/run", () => pipeline);

import { POST } from "@/app/api/answer/route";
import { resetRateLimit } from "@/lib/onboarding/rate-limit";
import { RULES } from "@/lib/rate-limit";

const ask = (ip: string, query = "My landlord has not returned my deposit for two months.") =>
  POST(
    new Request("https://dem-fragen.test/api/answer", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: JSON.stringify({ query }),
    }),
  );

beforeEach(() => {
  resetRateLimit();
  pipeline.answerQuery.mockReset();
  pipeline.answerQuery.mockResolvedValue({ response: { ok: true } });
  for (const k of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) vi.stubEnv(k, "");
});

describe("POST /api/answer rate limit", () => {
  it("answers up to the limit, then returns 429 with Retry-After and no model call", async () => {
    for (let i = 0; i < RULES.answer.limit; i++) expect((await ask("198.51.100.4")).status).toBe(200);
    expect(pipeline.answerQuery).toHaveBeenCalledTimes(RULES.answer.limit);

    const res = await ask("198.51.100.4");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(res.headers.get("Cache-Control")).toContain("no-store");
    const body = await res.json();
    expect(body.error).toBe(RULES.answer.message);
    expect(pipeline.answerQuery).toHaveBeenCalledTimes(RULES.answer.limit);
  });

  it("does not slow down a different visitor", async () => {
    for (let i = 0; i <= RULES.answer.limit; i++) await ask("198.51.100.4");
    expect((await ask("198.51.100.5")).status).toBe(200);
  });

  it("counts requests the validation rejects, so junk cannot be sent for free", async () => {
    for (let i = 0; i < RULES.answer.limit; i++) expect((await ask("198.51.100.6", "short")).status).toBe(400);
    expect((await ask("198.51.100.6", "short")).status).toBe(429);
  });
});
