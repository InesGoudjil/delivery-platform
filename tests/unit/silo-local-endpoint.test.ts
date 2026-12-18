import { afterEach, describe, expect, it } from "vitest";
import { isLoopbackUrl, isSiloEndpointAllowed } from "@/lib/silo/local-endpoint";

const LOCAL = { AWS_SILO_ENDPOINT: "http://localhost:4566", CLOUDFLARE_R2_ENDPOINT: "http://127.0.0.1:4566", NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321" };
const nodeEnv = process.env.NODE_ENV;
const setNodeEnv = (value: string | undefined) => ((process.env as any).NODE_ENV = value);
afterEach(() => setNodeEnv(nodeEnv));

describe("the Silo's emulator setting", () => {
  it("leaves real AWS alone when it's empty", () => {
    expect(isSiloEndpointAllowed({ ...LOCAL, AWS_SILO_ENDPOINT: "", NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" })).toBe(true);
  });
  it("is allowed when everything is on this machine", () => expect(isSiloEndpointAllowed(LOCAL)).toBe(true));
  it.each([
    ["the database is hosted", { NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" }],
    ["the originals are in real R2", { CLOUDFLARE_R2_ENDPOINT: "https://x.r2.cloudflarestorage.com" }],
    ["R2 isn't set", { CLOUDFLARE_R2_ENDPOINT: "" }],
    ["the emulator is on another machine", { AWS_SILO_ENDPOINT: "http://192.168.1.5:4566" }],
    ["the address only looks local", { AWS_SILO_ENDPOINT: "http://localhost.evil.test:4566" }],
    ["it isn't an address", { AWS_SILO_ENDPOINT: "localhost" }],
  ])("is refused when %s", (_why, change) => expect(isSiloEndpointAllowed({ ...LOCAL, ...change })).toBe(false));
  it("is refused in production, whatever else is local", () => {
    setNodeEnv("production");
    expect(isSiloEndpointAllowed(LOCAL)).toBe(false);
  });
  it.each(["file:///x", "http://localhost@evil.test", "", null])("%s isn't local", (url) => expect(isLoopbackUrl(url)).toBe(false));
});
