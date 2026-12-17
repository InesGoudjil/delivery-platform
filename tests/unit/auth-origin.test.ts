import { afterEach, describe, expect, it, vi } from "vitest";

const { headersMock } = vi.hoisted(() => ({
  headersMock: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: headersMock,
}));

import { requestOrigin } from "@/lib/auth/form-helpers";

describe("lib/auth/form-helpers: requestOrigin", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    headersMock.mockReset();
  });

  it("ignores X-Forwarded-Host in production and uses NEXT_PUBLIC_APP_URL", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://cinespace.pro");
    headersMock.mockResolvedValue(new Headers({ "x-forwarded-host": "evil.example", "x-forwarded-proto": "https" }));

    await expect(requestOrigin()).resolves.toBe("https://cinespace.pro");
    expect(headersMock).not.toHaveBeenCalled();
  });

  it("throws in production if NEXT_PUBLIC_APP_URL is missing or points to localhost", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://localhost:3000");

    await expect(requestOrigin()).rejects.toThrow(/NEXT_PUBLIC_APP_URL/);
  });

  it("falls back to request headers in development when NEXT_PUBLIC_APP_URL is unset", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    headersMock.mockResolvedValue(new Headers({ host: "192.168.1.50:3000" }));

    await expect(requestOrigin()).resolves.toBe("https://192.168.1.50:3000");
  });
});
