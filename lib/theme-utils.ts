/**
 * Theme & Color Utilities for dynamic branding and accent color retinting.
 */

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "");
  const fullHex =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;

  const num = parseInt(fullHex, 16);
  if (isNaN(num)) {
    return [245, 85, 29]; // Default CineSpace Ember Orange (#F5551D)
  }

  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function lighten(hex: string, amount = 0.28): string {
  const [r, g, b] = hexToRgb(hex);
  const mix = (c: number) => c + (255 - c) * amount;
  return rgbToHex(mix(r), mix(g), mix(b));
}

export function darken(rgb: [number, number, number] | number[], amount = 0.28): [number, number, number] {
  return [
    Math.round(rgb[0] * (1 - amount)),
    Math.round(rgb[1] * (1 - amount)),
    Math.round(rgb[2] * (1 - amount)),
  ];
}

/**
 * Calculates perceived brightness using standard ITU-R BT.709 / W3C luminance formulas
 * to determine whether foreground text should be dark or light.
 */
export function getContrastForeground(hex: string): string {
  const [r, g, b] = hexToRgb(hex);
  // Perceived luminance formula
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? "#09090b" : "#ffffff";
}

/** WCAG relative luminance, from 0 (black) to 1 (white). */
function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colors, from 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [low, high] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

function mixHex(a: string, b: string, amount: number): string {
  const from = hexToRgb(a);
  const to = hexToRgb(b);
  const mix = (i: number) => from[i] + (to[i] - from[i]) * amount;
  return rgbToHex(mix(0), mix(1), mix(2));
}

/** What WCAG AA asks of normal-size text. */
const MIN_TEXT_CONTRAST = 4.5;

/** The color, moved toward black or white just far enough to reach AA on every surface. */
function withTextContrast(hex: string, surfaces: string[], toward: "#000000" | "#ffffff"): string {
  for (let amount = 0; amount < 1; amount += 0.02) {
    const candidate = mixHex(hex, toward, amount);
    if (surfaces.every((s) => contrastRatio(candidate, s) >= MIN_TEXT_CONTRAST)) return candidate;
  }
  return toward;
}

/** The surfaces accent text sits on: a card, or the 15% accent tint of an icon chip on that card. */
const CARD_LIGHT = "#fafafa";
const CARD_DARK = "#17171b";

/**
 * Generates the full set of CSS custom properties needed to retint:
 * - shadcn primary, ring, sidebar tokens
 * - ambient cinematic background glow variables
 * - CineSpace brand accent tokens (--orange, --orange2, --acc)
 */
export function generateAccentVariables(accentHex: string): Record<string, string> {
  const base = /^#[0-9a-fA-F]{3,6}$/.test(accentHex) ? accentHex : "#F5551D";
  const rgb = hexToRgb(base);
  const lightHex = lighten(base, 0.28);
  const lightRgb = hexToRgb(lightHex);
  const darkRgb = darken(rgb, 0.28);
  const contrastForeground = getContrastForeground(base);

  // Button fills move away from the label color until the label is readable on them.
  const away = contrastForeground === "#ffffff" ? "#000000" : "#ffffff";
  const buttonFrom = withTextContrast(base, [contrastForeground], away);
  const buttonTo = withTextContrast(rgbToHex(...darkRgb), [contrastForeground], away);

  return {
    // Accent as text: --primary itself is too light or too dark for small text in one of the themes.
    "--primary-text-light": withTextContrast(base, [CARD_LIGHT, mixHex(CARD_LIGHT, base, 0.15)], "#000000"),
    "--primary-text-dark": withTextContrast(base, [CARD_DARK, mixHex(CARD_DARK, base, 0.15)], "#ffffff"),
    // The lighter accent on a tinted badge, in dark mode.
    "--badge-text-dark": withTextContrast(lightHex, [CARD_DARK, mixHex(CARD_DARK, base, 0.15)], "#ffffff"),
    "--btn-from": buttonFrom,
    "--btn-to": buttonTo,
    "--btn-hover": mixHex(buttonFrom, away, 0.14),
    "--primary": base,
    "--primary-foreground": contrastForeground,
    "--ring": base,
    "--sidebar-primary": base,
    "--sidebar-primary-foreground": contrastForeground,
    "--sidebar-ring": base,
    "--orange": base,
    "--orange2": lightHex,
    "--acc": base,
    "--acc-rgb": rgb.join(","),
    "--acc2-rgb": lightRgb.join(","),
    "--acc-dk-rgb": darkRgb.join(","),
  };
}
