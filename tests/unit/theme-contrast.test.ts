import { describe, expect, it } from "vitest";
import { contrastRatio, generateAccentVariables } from "@/lib/theme-utils";

const ACCENTS = ["#F5551D", "#000000", "#ffffff", "#ffe600", "#1e3a8a", "#22c55e", "#7f7f7f", "#ec4899", "#00ffff", "#3b82f6"];

describe("accent contrast", () => {
  it("matches known WCAG ratios", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
    expect(contrastRatio("#f5551d", "#ffffff")).toBeCloseTo(3.39, 1);
  });

  it.each(ACCENTS)("%s: accent text is readable in both themes", (accent) => {
    const vars = generateAccentVariables(accent);
    expect(contrastRatio(vars["--primary-text-light"], "#fafafa")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars["--badge-text-dark"], "#17171b")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(vars["--primary-text-dark"], "#17171b")).toBeGreaterThanOrEqual(4.5);
  });

  it.each(ACCENTS)("%s: button labels are readable at rest and on hover", (accent) => {
    const vars = generateAccentVariables(accent);
    for (const fill of ["--btn-from", "--btn-to", "--btn-hover"]) {
      expect(contrastRatio(vars[fill], vars["--primary-foreground"])).toBeGreaterThanOrEqual(4.5);
    }
  });
});
