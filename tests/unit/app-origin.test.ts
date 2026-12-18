import { describe, expect, it } from "vitest";
import { APP_ORIGIN_MISSING, linkOrigin } from "@/lib/app-origin";
import { resolveRequestOrigin } from "@/app/actions/deliveries/helpers";

/**
 * Links in emails and WhatsApp messages are only ever made on the app's own address. In
 * production without NEXT_PUBLIC_APP_URL (it then defaults to localhost), no link is made at all.
 */

async function asProduction<T>(appUrl: string, run: () => T | Promise<T>): Promise<T> {
  const saved = { nodeEnv: process.env.NODE_ENV, appUrl: process.env.NEXT_PUBLIC_APP_URL };
  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  process.env.NEXT_PUBLIC_APP_URL = appUrl;
  try {
    return await run();
  } finally {
    (process.env as Record<string, string | undefined>).NODE_ENV = saved.nodeEnv;
    if (saved.appUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = saved.appUrl;
  }
}

describe("linkOrigin", () => {
  it("uses the origin the caller resolved, without a trailing slash", () => {
    expect(linkOrigin("https://cinespace.pro/")).toBe("https://cinespace.pro");
  });

  it("falls back to the configured app URL", async () => {
    await asProduction("https://cinespace.pro", () => {
      expect(linkOrigin()).toBe("https://cinespace.pro");
      expect(linkOrigin(undefined)).toBe("https://cinespace.pro");
      expect(linkOrigin("  ")).toBe("https://cinespace.pro");
    });
  });

  it("refuses to make a link in production without the app URL, rather than use another domain", async () => {
    await asProduction("http://localhost:3000", () => {
      expect(() => linkOrigin()).toThrow(APP_ORIGIN_MISSING);
    });
  });
});

describe("resolveRequestOrigin", () => {
  it("gives the configured app URL", async () => {
    expect(await asProduction("https://cinespace.pro", () => resolveRequestOrigin())).toBe("https://cinespace.pro");
  });

  it("gives nothing in production without it, never someone else's domain", async () => {
    expect(await asProduction("http://localhost:3000", () => resolveRequestOrigin())).toBeUndefined();
  });
});
