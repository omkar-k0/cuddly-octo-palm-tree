import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Intent (DEF-20 item 2): the admin login refuses an IP that tries too often,
 * before the password is checked. The accounts service is replaced; the route
 * and the limiter are real.
 */
vi.mock("@/lib/accounts", () => ({
  SESSION_COOKIE: "ds_session",
  SESSION_TTL_SECONDS: 43200,
  accountsAvailable: vi.fn(async () => true),
  signIn: vi.fn(async () => ({ ok: false, error: "invalid" })),
}));

import * as accounts from "@/lib/accounts";
import { POST } from "@/app/api/admin/login/route";
import { resetRateLimit } from "@/lib/onboarding/rate-limit";
import { RULES } from "@/lib/rate-limit";

const signIn = vi.mocked(accounts.signIn);

const login = (ip: string) =>
  POST(
    new Request("https://dem-fragen.test/api/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", "x-forwarded-for": ip },
      body: JSON.stringify({ email: "owner@example.in", password: "wrong-password-123" }),
    }),
  );

beforeEach(() => {
  resetRateLimit();
  signIn.mockClear();
  for (const k of ["UPSTASH_REDIS_REST_URL", "UPSTASH_REDIS_REST_TOKEN", "KV_REST_API_URL", "KV_REST_API_TOKEN"]) vi.stubEnv(k, "");
});

describe("POST /api/admin/login rate limit", () => {
  it("rejects wrong passwords with 401 up to the limit, then 429 without checking the password", async () => {
    for (let i = 0; i < RULES.login.limit; i++) expect((await login("198.51.100.9")).status).toBe(401);
    expect(signIn).toHaveBeenCalledTimes(RULES.login.limit);

    const res = await login("198.51.100.9");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect((await res.json()).error).toBe(RULES.login.message);
    expect(signIn).toHaveBeenCalledTimes(RULES.login.limit);
  });

  it("leaves another address able to sign in", async () => {
    for (let i = 0; i <= RULES.login.limit; i++) await login("198.51.100.9");
    expect((await login("198.51.100.10")).status).toBe(401);
  });

  it("still refuses a cross-site request with 403 before it counts against the limit", async () => {
    const cross = () =>
      POST(
        new Request("https://dem-fragen.test/api/admin/login", {
          method: "POST",
          headers: { "content-type": "application/json", "sec-fetch-site": "cross-site", "x-forwarded-for": "198.51.100.11" },
          body: "{}",
        }),
      );
    for (let i = 0; i < RULES.login.limit + 2; i++) expect((await cross()).status).toBe(403);
    expect((await login("198.51.100.11")).status).toBe(401);
  });
});
