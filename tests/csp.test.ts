import { describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "@/config/csp";
import nextConfig from "../next.config";

/** Intent (DEF-20 item 2): every response carries a Content-Security-Policy that stays on this site's own origin. */

const directives = (policy: string) =>
  new Map(policy.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)] as const));

describe("contentSecurityPolicy", () => {
  const prod = directives(contentSecurityPolicy(false));

  it("allows only the site's own origin for scripts, fonts, requests and everything else", () => {
    expect(prod.get("default-src")).toEqual(["'self'"]);
    expect(prod.get("script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(prod.get("font-src")).toEqual(["'self'"]);
    expect(prod.get("connect-src")).toEqual(["'self'"]);
    expect(prod.get("img-src")).toEqual(["'self'", "data:", "blob:"]);
  });

  it("blocks plugins, framing, and base or form targets elsewhere", () => {
    expect(prod.get("object-src")).toEqual(["'none'"]);
    expect(prod.get("frame-ancestors")).toEqual(["'none'"]);
    expect(prod.get("base-uri")).toEqual(["'self'"]);
    expect(prod.get("form-action")).toEqual(["'self'"]);
    expect(prod.has("upgrade-insecure-requests")).toBe(true);
  });

  it("allows eval only in development, where React needs it", () => {
    expect(contentSecurityPolicy(false)).not.toContain("unsafe-eval");
    expect(directives(contentSecurityPolicy(true)).get("script-src")).toContain("'unsafe-eval'");
  });

  it("never names another host or a wildcard", () => {
    expect(contentSecurityPolicy(false)).not.toMatch(/https?:|\*/);
  });
});

describe("next.config headers", () => {
  it("sends the policy on every path, next to the existing headers", async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((r) => r.source === "/:path*")!;
    const byKey = Object.fromEntries(all.headers.map((h) => [h.key, h.value]));
    expect(byKey["Content-Security-Policy"]).toBe(contentSecurityPolicy(process.env.NODE_ENV === "development"));
    expect(byKey["X-Content-Type-Options"]).toBe("nosniff");
    expect(byKey["Referrer-Policy"]).toBe("no-referrer");
  });
});
