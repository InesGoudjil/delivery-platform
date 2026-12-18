import { describe, it, expect } from "vitest";
import { parseViewMode, readViewPreferences, viewCookieName } from "@/lib/view-preferences";

function jar(cookies: Record<string, string>) {
  return { get: (name: string) => (name in cookies ? { value: cookies[name] } : undefined) };
}

describe("view preferences", () => {
  it("accepts only grid or list", () => {
    expect(parseViewMode("list")).toBe("list");
    expect(parseViewMode("grid")).toBe("grid");
    expect(parseViewMode("tiles")).toBeNull();
    expect(parseViewMode(undefined)).toBeNull();
  });

  it("names a cookie per screen", () => {
    expect(viewCookieName("deliveries")).toBe("cs_view_deliveries");
  });

  it("reads each screen's saved view, and skips anything else", () => {
    expect(readViewPreferences(jar({ cs_view_deliveries: "list", other: "grid" }))).toEqual({ deliveries: "list" });
    expect(readViewPreferences(jar({ cs_view_deliveries: "tiles" }))).toEqual({});
    expect(readViewPreferences(jar({}))).toEqual({});
  });
});
