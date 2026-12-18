import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import * as serverModule from "@/core/server";
import * as rateLimits from "@/lib/upstash/assert-rate-limit";
import { InMemoryRatelimit } from "@/lib/upstash/ratelimit";
import { RATELIMIT_POLICIES } from "@/lib/upstash/ratelimit-policies";
import type { ShareLink } from "@/core/entities/share-link";

/**
 * GET /r/<code>: a share link's short URL. It only ever redirects to the room (/deliver/<token>),
 * every code that opens nothing gets the same plain page, and nothing secret reaches the logs.
 */

const logged = vi.hoisted(() => ({ lines: [] as Array<{ level: string; args: unknown[] }> }));

vi.mock("@/lib/logger", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/logger")>();
  const record =
    (level: string) =>
    (...args: unknown[]) => {
      logged.lines.push({ level, args });
    };
  const fake: any = {
    trace: record("trace"),
    debug: record("debug"),
    info: record("info"),
    warn: record("warn"),
    error: record("error"),
    fatal: record("fatal"),
    isLevelEnabled: () => true,
  };
  fake.child = () => fake;
  return { ...actual, createScopedLogger: () => fake };
});

const { GET } = await import("@/app/(public)/r/[code]/route");
const { resetShortLinkLimitWarnings, shortLinkVisitorKey } = await import("@/lib/share-links/short-link-limits");

const WS = "10000000-0000-4000-8000-00000000000a";
const DEL = "30000000-0000-4000-8000-00000000000a";
const CODE = "Xk7pQ2mA9d";
const OTHER_CODE = "Hn4tR8wZ2c";
const TOKEN = "agency_token_room_a_00001";
const IP = "203.0.113.7";
const BROWSER =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const now = new Date().toISOString();
const past = new Date(Date.now() - 60_000).toISOString();

const PRIVATE_HEADERS = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

function makeLink(overrides: Partial<ShareLink> = {}): ShareLink {
  return {
    id: "c0000000-0000-4000-8000-0000000000a1",
    workspaceId: WS,
    deliveryId: DEL,
    token: TOKEN,
    shortCode: CODE,
    label: "Agency",
    recipientName: null,
    recipientEmail: null,
    isPrimary: false,
    passcodeHash: null,
    passcodeSealed: null,
    expiresAt: null,
    revokedAt: null,
    deletedAt: null,
    canComment: true,
    canApprove: true,
    canDownload: false,
    notifyOnOpen: false,
    notifyOnDownload: false,
    notifyOnComment: true,
    openCount: 0,
    downloadCount: 0,
    firstOpenedAt: null,
    lastOpenedAt: null,
    lastDownloadedAt: null,
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const baseDelivery = {
  id: DEL,
  workspaceId: WS,
  title: "Wedding film",
  shareToken: "primary_token_room_a_0001",
  passcodeHash: null,
  status: "in_review",
  isDownloadAllowed: false,
  isCommentAllowed: true,
  notifyOnDownload: false,
  expiresAt: null,
  siloStatus: null as string | null,
  createdAt: now,
  updatedAt: now,
};

let link: ShareLink;
let delivery: typeof baseDelivery;
let workspace: { id: string; brandName: string; suspendedAt: string | null };
let admin: any;

const findLink = async (code: string) => (code === link.shortCode ? { link, delivery } : null);

beforeEach(() => {
  vi.restoreAllMocks();
  InMemoryRatelimit.reset();
  resetShortLinkLimitWarnings();
  logged.lines.length = 0;
  link = makeLink();
  delivery = { ...baseDelivery };
  workspace = { id: WS, brandName: "Studio A", suspendedAt: null };
  admin = {
    shareLink: { findByShortCode: vi.fn(findLink), findByToken: vi.fn(async () => null) },
    workspace: { getWorkspaceById: vi.fn(async () => workspace) },
  };
  vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(admin);
});

function call(code: string, { ua = BROWSER, ip = IP }: { ua?: string; ip?: string } = {}) {
  const req = new NextRequest(`https://cinespace.test/r/${code}`, {
    headers: { "user-agent": ua, "x-vercel-forwarded-for": ip },
  });
  return GET(req, { params: Promise.resolve({ code }) });
}

async function snapshot(res: Response) {
  return { status: res.status, body: await res.text(), headers: Object.fromEntries(res.headers.entries()) };
}

function limiterThat(behavior: { limit: () => Promise<unknown>; getRemaining: () => Promise<unknown> }) {
  vi.spyOn(rateLimits, "getLimiterForPolicy").mockReturnValue(behavior as any);
}

describe("GET /r/<code>", () => {
  it("sends an open link's code to its room: a relative 307, private and uncached", async () => {
    const res = await call(CODE);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`/deliver/${TOKEN}`);
    for (const [name, value] of Object.entries(PRIVATE_HEADERS)) expect(res.headers.get(name), name).toBe(value);
    expect(admin.shareLink.findByShortCode).toHaveBeenCalledWith(CODE);
  });

  it("sends a passcode-protected link to its room too, where the passcode is asked for", async () => {
    link = makeLink({ passcodeHash: "scrypt$agency" });
    const res = await call(CODE);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(`/deliver/${TOKEN}`);
  });

  it("gives every code that opens nothing the same plain 404, whatever the reason", async () => {
    const unknown = await snapshot(await call(OTHER_CODE));
    expect(unknown.status).toBe(404);
    for (const [name, value] of Object.entries(PRIVATE_HEADERS)) expect(unknown.headers[name], name).toBe(value);

    const closeRoom = [
      () => (link = makeLink({ revokedAt: now })),
      () => (link = makeLink({ expiresAt: past })),
      () => (delivery = { ...baseDelivery, status: "archived" }),
      () => (delivery = { ...baseDelivery, siloStatus: "archived" }),
      () => (workspace = { ...workspace, suspendedAt: now }),
    ];
    for (const close of closeRoom) {
      link = makeLink();
      delivery = { ...baseDelivery };
      workspace = { id: WS, brandName: "Studio A", suspendedAt: null };
      close();
      expect(await snapshot(await call(CODE))).toEqual(unknown);
    }

    for (const secret of [TOKEN, CODE, "Wedding film", "Studio A"]) expect(unknown.body).not.toContain(secret);
    expect(unknown.body).not.toMatch(/<script/i);
    expect(unknown.body).toContain('lang="ar" dir="rtl"');
    expect(unknown.headers["content-security-policy"]).toContain("default-src 'none'");
  });

  it("answers a code of the wrong shape with that page, without a lookup or a rate-limit count", async () => {
    const dead = await snapshot(await call(OTHER_CODE));
    for (const code of ["short", "Xk0pQ2mA9d", "Xk7pQ2mA9dZzQ", "..%2Fadmin", "Xk7pQ2mA9d.png"]) {
      expect(await snapshot(await call(code)), code).toEqual(dead);
    }
    expect(admin.shareLink.findByShortCode).toHaveBeenCalledTimes(1);
    const visitor = shortLinkVisitorKey(new Headers({ "x-vercel-forwarded-for": IP }));
    const left = await rateLimits.getLimiterForPolicy(RATELIMIT_POLICIES.shortLinkRequest).getRemaining(visitor);
    expect(left.remaining).toBe(RATELIMIT_POLICIES.shortLinkRequest.attempts - 1);
  });

  it("gives link-preview bots a generic card for any code, without a lookup or the token", async () => {
    const whatsapp = await snapshot(await call(CODE, { ua: "WhatsApp/2.23.20.0 A" }));
    expect(whatsapp.status).toBe(200);
    expect(whatsapp.body).toContain("Private review link");
    expect(whatsapp.body).toContain('property="og:title"');
    for (const secret of [TOKEN, "Wedding film", "Studio A"]) expect(whatsapp.body).not.toContain(secret);
    expect(whatsapp.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(await snapshot(await call(OTHER_CODE, { ua: "facebookexternalhit/1.1" }))).toEqual(whatsapp);
    expect(serverModule.getServerAdminServices).not.toHaveBeenCalled();
  });

  it("turns a visitor away after 120 requests a minute, before any lookup", async () => {
    for (let i = 0; i < 120; i++) expect((await call(CODE)).status).toBe(307);
    const res = await call(CODE);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(admin.shareLink.findByShortCode).toHaveBeenCalledTimes(120);
    expect((await call(CODE, { ip: "203.0.113.8" })).status).toBe(307);
  });

  it("turns a visitor away after 20 dead codes, even for a live one, before any lookup", async () => {
    for (let i = 0; i < 20; i++) expect((await call(OTHER_CODE)).status).toBe(404);
    expect((await call(CODE)).status).toBe(429);
    expect(admin.shareLink.findByShortCode).toHaveBeenCalledTimes(20);
    expect((await call(CODE, { ip: "203.0.113.8" })).status).toBe(307);
  });

  it("counts a whole IPv6 /64 as one visitor", async () => {
    for (let i = 1; i <= 20; i++) await call(OTHER_CODE, { ip: `2001:db8:85a3:8d3::${i.toString(16)}` });
    expect((await call(CODE, { ip: "2001:db8:85a3:8d3:ffff:ffff:ffff:ffff" })).status).toBe(429);
    expect((await call(CODE, { ip: "2001:db8:85a3:8d4::1" })).status).toBe(307);
  });

  it("says try again (503), never dead link, when the lookup fails, and counts no miss", async () => {
    admin.shareLink.findByShortCode.mockRejectedValue(new Error("Error fetching share link by short code: connection reset"));
    for (let i = 0; i < 25; i++) {
      const res = await call(CODE);
      expect(res.status).toBe(503);
      expect(res.headers.get("retry-after")).toBe("30");
      expect(res.headers.get("cache-control")).toBe("private, no-store");
    }
    admin.shareLink.findByShortCode.mockImplementation(findLink);
    expect((await call(CODE)).status).toBe(307);
    // One error line for the 25 failures: an outage can't flood the logs.
    expect(logged.lines.filter((line) => line.level === "error")).toHaveLength(1);
  });

  it("lets visitors through when the rate limiter fails, and warns", async () => {
    const down = async () => {
      throw new Error("fetch failed");
    };
    limiterThat({ limit: down, getRemaining: down });
    expect((await call(CODE)).status).toBe(307);
    expect((await call(OTHER_CODE)).status).toBe(404);
    expect(logged.lines.some((line) => line.level === "warn" && String(line.args[1]).includes("unavailable"))).toBe(true);
  });

  it("lets a visitor through when Upstash answers with a timeout, and warns", async () => {
    limiterThat({
      limit: async () => ({ success: true, limit: 0, remaining: 0, reset: 0, reason: "timeout" }),
      getRemaining: async () => ({ remaining: 20, reset: Date.now() + 600_000 }),
    });
    expect((await call(CODE)).status).toBe(307);
    expect(logged.lines.some((line) => line.level === "warn" && String(line.args[1]).includes("unavailable"))).toBe(true);
  });

  it("doesn't wait for a limiter that never answers", async () => {
    const never = () => new Promise(() => {});
    limiterThat({ limit: never, getRemaining: never });
    const started = Date.now();
    expect((await call(CODE)).status).toBe(307);
    expect(Date.now() - started).toBeLessThan(3_000);
  }, 10_000);

  it("writes no code, token or address into the logs", async () => {
    await call(CODE);
    await call(OTHER_CODE);
    admin.shareLink.findByShortCode.mockRejectedValue(new Error("Error fetching share link by short code: connection reset"));
    await call(CODE);
    const down = async () => {
      throw new Error("fetch failed");
    };
    limiterThat({ limit: down, getRemaining: down });
    await call(CODE);

    expect(logged.lines.length).toBeGreaterThan(0);
    const text = JSON.stringify(logged.lines, (_key, value) =>
      value instanceof Error ? { message: value.message, stack: value.stack } : value
    );
    for (const secret of [CODE, OTHER_CODE, TOKEN, IP]) expect(text).not.toContain(secret);
  });
});
