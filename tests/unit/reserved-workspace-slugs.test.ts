import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isReservedWorkspaceSlug, RESERVED_WORKSPACE_SLUGS } from "@/lib/workspaces/reserved-slugs";

/** Workspace slugs the site's own routes use can't be given to a studio. */

/** The first URL segment of every route folder in app/ (route groups opened, private folders left out). */
function topLevelSegments(): string[] {
  const app = join(process.cwd(), "app");
  const segments: string[] = [];
  for (const entry of readdirSync(app, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (/^\(.+\)$/.test(entry.name)) {
      for (const child of readdirSync(join(app, entry.name), { withFileTypes: true })) {
        if (child.isDirectory()) segments.push(child.name);
      }
    } else {
      segments.push(entry.name);
    }
  }
  return segments.filter((name) => !name.startsWith("_") && !name.startsWith("["));
}

describe("reserved workspace slugs", () => {
  it("cover every top-level route in app/ (add new ones to lib/workspaces/reserved-slugs.ts)", () => {
    const segments = topLevelSegments();
    expect(segments).toContain("r");
    expect(segments.filter((segment) => !RESERVED_WORKSPACE_SLUGS.has(segment))).toEqual([]);
  });

  it("match whatever the case, and leave studio names alone", () => {
    for (const slug of ["r", "R", "ingest", "deliver", "admin"]) expect(isReservedWorkspaceSlug(slug), slug).toBe(true);
    for (const slug of ["studio-a", "r-1", "rabbit", "deliveries"]) expect(isReservedWorkspaceSlug(slug), slug).toBe(false);
  });
});
