/**
 * Workspace slugs no studio can get, because the site's own top-level routes use them. A studio
 * with the slug "r" would lose /r/deliveries to the short-link route (/r/<code>), and one with
 * "deliver" or "admin" would never reach its pages at all.
 *
 * Every top-level folder in app/ belongs here (tests/unit/reserved-workspace-slugs.test.ts fails
 * when one is missing), plus "ingest" (the analytics proxy in next.config.js) and "auth".
 */
export const RESERVED_WORKSPACE_SLUGS: ReadonlySet<string> = new Set([
  "accept-terms",
  "actions",
  "admin",
  "api",
  "auth",
  "blog",
  "contact",
  "cookies",
  "copyright",
  "deliver",
  "delivery-view",
  "demo",
  "email-change",
  "forgot-password",
  "ingest",
  "invite",
  "login",
  "mfa",
  "new-workspace",
  "p",
  "privacy",
  "r",
  "refunds",
  "reset-password",
  "signup",
  "terms",
  "waitlist",
  "welcome",
]);

export function isReservedWorkspaceSlug(slug: string): boolean {
  return RESERVED_WORKSPACE_SLUGS.has(slug.trim().toLowerCase());
}
