/** The profile name the sign-up trigger falls back to: it says nothing about the person. */
const PLACEHOLDER = "Creator";

/**
 * How a studio member's comments are signed: "Ann Lee · Acme", so the client sees it's the studio
 * and the team sees who. Just the studio's name when the person has none, or the same one.
 */
export function studioAuthorName(fullName: string | null | undefined, brandName: string | null | undefined): string {
  const clean = (value: string | null | undefined, max: number) =>
    (value ?? "").replace(/\s+/g, " ").trim().slice(0, max).trim();
  const name = clean(fullName, 48);
  const brand = clean(brandName, 48);
  if (!name || name === PLACEHOLDER) return brand || "Studio";
  if (!brand || brand.toLowerCase() === name.toLowerCase()) return name;
  return `${name} · ${brand}`;
}
