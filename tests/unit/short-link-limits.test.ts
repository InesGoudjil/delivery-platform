import { beforeEach, describe, expect, it, vi } from "vitest";
import { InMemoryRatelimit } from "@/lib/upstash/ratelimit";

/** Short-link rate limits: who counts as one visitor, and when they're turned away or alerted on. */

const logged = vi.hoisted(() => ({ lines: [] as Array<{ level: string; args: unknown[] }> }));

vi.mock("@/lib/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/logger")>();
  const record =
    (level: string) =>
    (...args: unknown[]) => {
      logged.lines.push({ level, args });
    };
  const fake: any = { debug: record("debug"), info: record("info"), warn: record("warn"), error: record("error") };
  fake.child = () => fake;
  return { ...actual, createScopedLogger: () => fake };
});

const { admitShortLinkVisitor, rateLimitNetwork, recordShortLinkMiss, resetShortLinkLimitWarnings, shortLinkVisitorKey } =
  await import("@/lib/share-links/short-link-limits");

beforeEach(() => {
  InMemoryRatelimit.reset();
  resetShortLinkLimitWarnings();
  logged.lines.length = 0;
});

describe("rateLimitNetwork", () => {
  it.each([
    ["203.0.113.7", "v4:203.0.113.7"],
    [" 203.0.113.7 ", "v4:203.0.113.7"],
    ["2001:db8:85a3:8d3:1319:8a2e:370:7348", "v6:2001:0db8:85a3:08d3::/64"],
    ["2001:db8:85a3:8d3::1", "v6:2001:0db8:85a3:08d3::/64"],
    ["[2001:DB8:85A3:8D3::ABCD]", "v6:2001:0db8:85a3:08d3::/64"],
    ["2001:db8:85a3:8d3::1%en0", "v6:2001:0db8:85a3:08d3::/64"],
    ["2001:db8:85a3:8d4::1", "v6:2001:0db8:85a3:08d4::/64"],
    ["::1", "v6:0000:0000:0000:0000::/64"],
    ["::ffff:203.0.113.7", "v4:203.0.113.7"],
    ["::ffff:cb00:7107", "v4:203.0.113.7"],
    ["1.2.3.256", "other:1.2.3.256"],
    ["1:2:3:4:5:6:7:8:9", "other:1:2:3:4:5:6:7:8:9"],
    ["1::2::3", "other:1::2::3"],
    ["not-an-address", "other:not-an-address"],
  ])("%s counts as %s", (ip, network) => {
    expect(rateLimitNetwork(ip)).toBe(network);
  });
});

describe("shortLinkVisitorKey", () => {
  const key = (ip: string) => shortLinkVisitorKey(new Headers({ "x-vercel-forwarded-for": ip }));

  it("is one key per IPv4 address or IPv6 /64, and never the address itself", () => {
    expect(key("2001:db8:85a3:8d3::1")).toBe(key("2001:db8:85a3:8d3:ffff::2"));
    expect(key("2001:db8:85a3:8d3::1")).not.toBe(key("2001:db8:85a3:8d4::1"));
    expect(key("203.0.113.7")).not.toBe(key("203.0.113.8"));
    expect(key("203.0.113.7")).toBe(key("::ffff:203.0.113.7"));
    for (const ip of ["203.0.113.7", "2001:db8:85a3:8d3::1"]) {
      expect(key(ip)).toMatch(/^[A-Za-z0-9_-]{24}$/);
      expect(key(ip)).not.toContain(ip);
    }
  });
});

describe("short-link limits", () => {
  it("turn a visitor away after 20 misses until the window ends, and nobody else", async () => {
    for (let i = 0; i < 20; i++) await recordShortLinkMiss("visitor-a");
    const refused = await admitShortLinkVisitor("visitor-a");
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThan(500);
    expect((await admitShortLinkVisitor("visitor-b")).allowed).toBe(true);
  });

  it("raise one alert when codes open nothing across the site, without blocking anyone", async () => {
    for (let i = 0; i < 310; i++) await recordShortLinkMiss(`visitor-${i}`);
    const alerts = logged.lines.filter((line) => line.level === "error");
    expect(alerts).toHaveLength(1);
    expect(String(alerts[0].args[1])).toContain("guessing");
    expect((await admitShortLinkVisitor("visitor-new")).allowed).toBe(true);
  });
});
