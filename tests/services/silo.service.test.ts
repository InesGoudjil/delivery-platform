import { describe, expect, it } from "vitest";
import { isSiloKeyInWorkspace, parseSiloArchiveKey } from "@/core/services/silo.service";
import { blockerText, formatBytes, restoreErrorText } from "@/lib/silo/copy";

/** The engine itself is tested on the real database functions, in tests/rls/silo.test.ts. */
const WS = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const D = "33333333-3333-4333-8333-333333333333";
const KEY = `silo/workspaces/${WS}/deliveries/${D}/assets/a/v1/f.mov`;

describe("Silo keys", () => {
  it("belong to the workspace in their prefix", () => {
    expect(parseSiloArchiveKey(`silo://${KEY}`)).toEqual({ key: KEY, workspaceId: WS, deliveryId: D });
    expect(isSiloKeyInWorkspace(KEY, WS)).toBe(true);
    expect(isSiloKeyInWorkspace(KEY, OTHER)).toBe(false);
    expect(isSiloKeyInWorkspace(KEY, null)).toBe(false);
  });

  it.each(["", "silo/x", `silo/workspaces/${WS}/x`, `silo/workspaces/${WS}/deliveries/${D}/../x`, `silo/workspaces/${WS}//deliveries/${D}/f`,
    `private/workspaces/${WS}/deliveries/${D}/f`, `silo/workspaces/${WS}/deliveries/${D}/a\\b`])("refuses %s", (key) => {
    expect(parseSiloArchiveKey(key)).toBeNull();
  });
});

describe("Silo wording", () => {
  it("has a sentence for every blocker and refusal", () => {
    for (const code of ["not_found", "busy", "recovery", "empty", "uploading", "no_master", "shared", "portfolio", "no_capacity", "capacity"] as const) {
      expect(blockerText({ code, count: 1, free: 1 })).toMatch(/\.$/);
    }
    for (const error of ["not_found", "busy", "missing", "locked", "allowance", "storage"] as const) {
      expect(restoreErrorText({ error, bytes: 1, left: 1, needed: 1 })).toMatch(/\.$/);
    }
  });
  it("writes sizes", () => {
    expect([0, 10, 1024 ** 2, 1.5 * 1024 ** 3, 2 * 1024 ** 4].map(formatBytes)).toEqual(["0 MB", "less than 1 MB", "1 MB", "1.5 GB", "2 TB"]);
  });
});
