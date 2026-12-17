import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

/** next.config.js: the security headers on client rooms. */

const require = createRequire(import.meta.url);
const nextConfig = require("../../next.config.js");
const { pathToRegexp } = require("next/dist/compiled/path-to-regexp");

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };

const ROOM_HEADERS = {
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
};

async function rules(): Promise<HeaderRule[]> {
  return nextConfig.headers();
}

describe("client room headers", () => {
  it("keep rooms and the demo room out of other sites' frames, and their URLs out of referrers", async () => {
    for (const source of ["/deliver/:path*", "/demo"]) {
      const rule = (await rules()).find((candidate) => candidate.source === source);
      expect(rule, source).toBeDefined();
      expect(Object.fromEntries(rule!.headers.map((header) => [header.key, header.value]))).toEqual(ROOM_HEADERS);
    }
  });

  it("applies global baseline security headers across all routes", async () => {
    const globalRule = (await rules()).find((candidate) => candidate.source === "/:path*");
    expect(globalRule).toBeDefined();
    expect(Object.fromEntries(globalRule!.headers.map((header) => [header.key, header.value]))).toEqual({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    });
  });

  it("covers every room, admin, and auth URL with frame-ancestors 'none' while leaving public portfolios embeddable", async () => {
    const all = await rules();
    const frameRules = all.filter((rule) =>
      rule.headers.some((h) => h.key === "X-Frame-Options" && h.value === "DENY")
    );
    const frameDenied = (path: string) => frameRules.some((rule) => pathToRegexp(rule.source).test(path));
    for (const path of ["/deliver/abc123token", "/deliver/abc123token/more", "/demo", "/admin/users", "/login", "/signup", "/mfa", "/invite/tok"]) {
      expect(frameDenied(path), path).toBe(true);
    }
    for (const path of ["/", "/deliverables", "/demo-reel", "/studio-a/deliveries", "/r/Xk7pQ2mA9d", "/p/studio-a"]) {
      expect(frameDenied(path), path).toBe(false);
    }
  });
});
