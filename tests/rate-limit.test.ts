import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Intent (DEF-20 item 2, ROADMAP milestone 1): per-IP rate limits that use
 * Upstash Redis when it is configured and never lock visitors out when it is
 * not. Only the Upstash client is replaced; the limiter around it is real.
 */
const upstash = vi.hoisted(() => ({
  limit: vi.fn(),
  windows: [] as { tokens: number; window: string }[],
  prefixes: [] as string[],
  keys: [] as string[],
}));

vi.mock("@upstash/redis", () => ({ Redis: class {} }));
vi.mock("@upstash/ratelimit", () => ({
  Ratelimit: class {
    static slidingWindow(tokens: number, window: string) {
      upstash.windows.push({ tokens, window });
      return { tokens, window };
    }
    constructor(opts: { prefix: string }) {
      upstash.prefixes.push(opts.prefix);
    }
    limit(key: string) {
      upstash.keys.push(key);
      return upstash.limit(key);
    }
  },
}));

import { resetRateLimit } from "@/lib/onboarding/rate-limit";
import { checkRateLimit, clientIp, RULES } from "@/lib/rate-limit";

const NOW = 1_700_000_000_000;

beforeEach(() => {
  resetRateLimit();
  upstash.limit.mockReset();
  upstash.windows.length = upstash.prefixes.length = upstash.keys.length = 0;
  vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
  vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
  vi.stubEnv("KV_REST_API_URL", "");
  vi.stubEnv("KV_REST_API_TOKEN", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("in-memory fallback (no Upstash configured)", () => {
  it("lets the first answer requests through and refuses the next with the seconds to wait", async () => {
    for (let i = 0; i < RULES.answer.limit; i++) expect(await checkRateLimit("answer", "203.0.113.7", NOW)).toEqual({ ok: true });
    const refused = await checkRateLimit("answer", "203.0.113.7", NOW + 60_000);
    // The oldest request was at NOW, so the window frees up 540 s later.
    expect(refused).toEqual({ ok: false, retryAfterSeconds: 540 });
    expect(upstash.limit).not.toHaveBeenCalled();
  });

  it("counts each address and each route on its own", async () => {
    for (let i = 0; i < RULES.login.limit; i++) await checkRateLimit("login", "203.0.113.7", NOW);
    expect((await checkRateLimit("login", "203.0.113.7", NOW)).ok).toBe(false);
    expect((await checkRateLimit("login", "203.0.113.8", NOW)).ok).toBe(true);
    expect((await checkRateLimit("answer", "203.0.113.7", NOW)).ok).toBe(true);
  });

  it("frees the address once the window has passed", async () => {
    for (let i = 0; i < RULES.answer.limit; i++) await checkRateLimit("answer", "203.0.113.7", NOW);
    expect((await checkRateLimit("answer", "203.0.113.7", NOW + 1000)).ok).toBe(false);
    expect((await checkRateLimit("answer", "203.0.113.7", NOW + RULES.answer.windowSeconds * 1000 + 1)).ok).toBe(true);
  });
});

describe("Upstash (configured)", () => {
  beforeEach(() => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "https://example-1234.upstash.io");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "test-token");
  });

  it("asks Upstash with a hash of the IP, never the IP itself, and turns its reset time into seconds", async () => {
    upstash.limit.mockResolvedValue({ success: false, reset: NOW + 42_300 });
    expect(await checkRateLimit("answer", "203.0.113.7", NOW)).toEqual({ ok: false, retryAfterSeconds: 43 });
    expect(upstash.keys).toHaveLength(1);
    expect(upstash.keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(upstash.keys[0]).not.toContain("203");
    expect(upstash.prefixes).toEqual(["dem-fragen:rl:answer"]);
    expect(upstash.windows).toEqual([{ tokens: RULES.answer.limit, window: `${RULES.answer.windowSeconds} s` }]);
  });

  it("lets a request through when Upstash allows it", async () => {
    upstash.limit.mockResolvedValue({ success: true, reset: NOW + 600_000 });
    expect(await checkRateLimit("login", "203.0.113.7", NOW)).toEqual({ ok: true });
  });

  it("reads the Vercel Marketplace variable names too", async () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubEnv("KV_REST_API_URL", "https://example-1234.upstash.io");
    vi.stubEnv("KV_REST_API_TOKEN", "test-token");
    upstash.limit.mockResolvedValue({ success: true, reset: NOW });
    await checkRateLimit("login", "203.0.113.7", NOW);
    expect(upstash.limit).toHaveBeenCalledOnce();
  });

  it("falls back to counting in memory when Upstash fails, and logs the error class only", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    upstash.limit.mockRejectedValue(new TypeError("fetch failed for https://example-1234.upstash.io/?token=secret"));
    for (let i = 0; i < RULES.answer.limit; i++) expect(await checkRateLimit("answer", "203.0.113.7", NOW)).toEqual({ ok: true });
    expect((await checkRateLimit("answer", "203.0.113.7", NOW)).ok).toBe(false);
    expect(log.mock.calls.every(([line]) => String(line).includes("TypeError") && !String(line).includes("secret"))).toBe(true);
    log.mockRestore();
  });
});

describe("clientIp", () => {
  const req = (headers: Record<string, string>) => new Request("https://dem-fragen.test/x", { headers });
  it("takes the first address of x-forwarded-for", () => {
    expect(clientIp(req({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
  });
  it("uses a fixed key when there is no proxy header (local development)", () => {
    expect(clientIp(req({}))).toBe("local");
  });
});
