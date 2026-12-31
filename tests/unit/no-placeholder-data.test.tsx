import React from "react";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/studio/settings",
  useParams: () => ({ workspaceSlug: "studio" }),
  useSearchParams: () => new URLSearchParams(),
}));

import { BrandingClient } from "@/app/(workspace)/[workspaceSlug]/settings/branding-client";
import { CutReviewPlayer } from "@/components/video/cut-review-player";

const ROOT = process.cwd();
const sources = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
const code = ["app", "components", "core", "lib"].flatMap(sources);
const filesWith = (text: RegExp) => code.filter((path) => text.test(readFileSync(join(ROOT, path), "utf8")));

describe("a studio that hasn't filled in its details", () => {
  it("sees empty fields in Settings, not somebody else's details", () => {
    const html = renderToStaticMarkup(
      <BrandingClient
        workspace={{ id: "w", brandName: "", slug: "studio" } as any}
        portfolio={{ id: "p", bio: null, whatsappNumber: null } as any}
      />
    );
    expect(html).not.toMatch(/value="(\+971501234567|Pedro Concreato)"/);
    expect(html).not.toContain("Directing high-impact");
    // Still there as an example of the format.
    expect(html).toContain('placeholder="+971501234567"');
  });

  it("has no invented delivery or bio anywhere in the code", () => {
    expect(filesWith(/Boxing Event|cinematic boxing project|Directing high-impact/)).toEqual([]);
  });
});

describe("a video without a file", () => {
  const player = (props = {}) => renderToStaticMarkup(<CutReviewPlayer src="" {...props} />);

  it("says so instead of playing something else", () => {
    expect(player()).toContain("Video unavailable");
    expect(player()).not.toContain("<video");
  });

  it("says when it's still being prepared", () => {
    expect(player({ isProcessing: true })).toContain("This video is still processing");
  });

  it("only lets the test storage use the sample film", () => {
    expect(filesWith(/sprite-fight/).sort()).toEqual(["core/providers/storage/mock-storage.provider.ts", "lib/media.ts"]);
  });
});
