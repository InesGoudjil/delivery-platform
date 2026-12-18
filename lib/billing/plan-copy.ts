import { planTier, type PlanTierGroup, type PricedPlan } from "@/core/entities/plan";
import { shareLinksPerDelivery } from "@/lib/share-links/limits";

/**
 * The words the pricing pages put around a plan. Names, prices and limits come from the plan
 * itself (Admin -> Subscriptions); bullets are read from its features, so a card never lists
 * something the plan doesn't grant. Keyed by tier slug, which outlives renames:
 * starter = Super 8, basic = 16mm, pro = 35mm, studio = 70mm.
 */
const TAGLINES: Record<string, string> = {
  starter: "Free. Start delivering.",
  basic: "For filmmakers starting out.",
  pro: "For working filmmakers.",
  studio: "For studios and teams.",
};

export const POPULAR_TIER = "pro";

/**
 * Whether The Silo can be bought. Exactly "true" removes every "coming soon" and opens the purchase
 * (which also needs SILO_ENABLED). Read at build time: change it, then build again.
 */
export const SILO_ON_SALE: boolean = process.env.NEXT_PUBLIC_SILO_ON_SALE === "true";

/** $89 per TB a year. The Founding discount doesn't apply: restores would cost more than it brings in. */
export const SILO_PRICE_CENTS = 8900;
export const SILO_MAX_TB = 50;

/**
 * The +1 TB storage add-on ($15/mo). It follows its Stripe subscription now, but it isn't in the
 * pricing of 23 Nov: off until that's decided. Needs 20261208120000_workspace_addons.sql.
 */
export const STORAGE_ADDON_ON_SALE: boolean = false;

export const SILO_HINT =
  "Archive finished projects for $89 per TB a year. Restores in 12–48 hours, free within fair use." +
  (SILO_ON_SALE ? "" : " Coming soon.");

/** "35mm", "35mm & 70mm", "16mm, 35mm & 70mm". */
export function joinPlanNames(names: string[]): string {
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}

type Features = Record<string, any>;
type CopyPlan = PricedPlan & { name: string; features?: Features };

export interface PlanBullet {
  text: string;
  /** Shown on hover and focus. */
  hint?: string;
  /** The hint's icon: an (i) by default, a vault for The Silo. */
  hintIcon?: HintIcon;
}

export type HintIcon = "info" | "vault";

export function planTagline(tier: string): string | null {
  return TAGLINES[planTier(tier)] ?? null;
}

export function formatStorage(storageGb: number): string {
  return storageGb >= 1024 ? `${Number((storageGb / 1024).toFixed(1))} TB` : `${storageGb} GB`;
}

/** Client links across a plan: rooms and links per room are separate limits. */
export function clientLinksLabel(features: Features, tier: string): string {
  const rooms = Number(features.client_links ?? 1);
  const perRoom = shareLinksPerDelivery(features, tier);
  if (rooms === -1 && perRoom === -1) return "Unlimited client links";
  if (perRoom === 1 && rooms !== -1) return `${rooms} client delivery link${rooms === 1 ? "" : "s"}`;
  const roomsText = rooms === -1 ? "Unlimited delivery rooms" : `${rooms} delivery room${rooms === 1 ? "" : "s"}`;
  return perRoom === -1
    ? `${roomsText}, unlimited links in each`
    : `${roomsText}, ${perRoom} link${perRoom === 1 ? "" : "s"} in each`;
}

/** "Watermarked previews, password and expiring links", with only the parts that apply. */
function protectionLabel(has: (flag: string) => boolean): string | null {
  const links = [has("password_protected") && "password", has("extended_link_expiry") && "expiring"].filter(Boolean);
  const parts = [has("watermark") && "watermarked previews", links.length > 0 && `${links.join(" and ")} links`].filter(
    Boolean
  ) as string[];
  if (parts.length === 0) return null;
  const text = parts.join(", ");
  return text[0].toUpperCase() + text.slice(1);
}

/** A card's bullets: what the tier adds to the one before it, then "Everything in …". */
export function planBullets<P extends CopyPlan>(tier: PlanTierGroup<P>, previous?: PlanTierGroup<P>): PlanBullet[] {
  const f = withDefaults(tier.monthly.features);
  const before = withDefaults(previous?.monthly.features);
  const adds = (flag: string) => Boolean(f[flag]) && !before[flag];
  const bullets: PlanBullet[] = [{ text: `${formatStorage(Number(f.storage_gb ?? 0))} storage` }];
  const add = (text: string | null | false, hint?: string, hintIcon?: HintIcon) => {
    if (text) bullets.push({ text, hint, hintIcon });
  };

  const links = clientLinksLabel(f, tier.tier);
  if (!previous || links !== clientLinksLabel(before, previous.tier)) add(links);
  if (!previous) {
    const films = Number(f.portfolio_videos ?? -1);
    add(`Public portfolio with booking button${films === -1 ? "" : ` (up to ${films} films)`}`);
    add("Timecoded comments, mark as fixed, versions, approve and lock");
    add(f.whatsapp_delivery ? "WhatsApp & email alerts" : "Email alerts");
  } else {
    add(Number(f.portfolio_videos ?? -1) === -1 && Number(before.portfolio_videos ?? -1) !== -1 && "Unlimited portfolio films");
    add(adds("whatsapp_delivery") && "WhatsApp & email alerts");
  }
  add(protectionLabel(adds));
  add(adds("download_notifications") && "Download alerts");
  add(adds("silo_archive") && `Access to The Silo${SILO_ON_SALE ? "" : " (coming soon)"}`, SILO_HINT, "vault");
  if (adds("branding") && adds("white_label")) add("Your own logo and colours, no CineSpace branding");
  else {
    add(adds("branding") && "Your own logo and colours");
    add(adds("white_label") && "No CineSpace branding");
  }
  add(adds("priority_support") && "Priority support");
  const seats = Number(f.team_seats ?? 1);
  add(seats > Number(before.team_seats ?? 1) && `${seats} team seats`);
  add(tier.tier === "studio" && "Custom domain (coming soon)");
  if (previous) add(`Everything in ${previous.monthly.name}`);
  else add(!f.white_label && "CineSpace branding shown");
  return bullets;
}

/** Long link expiry follows password protection when a plan doesn't set it (lib/security/link-expiry). */
function withDefaults(features: Features | undefined): Features {
  const f = features ?? {};
  return { ...f, extended_link_expiry: f.extended_link_expiry ?? f.password_protected };
}

/** The comparison table's rows: one value per tier, in the tiers' order. */
export function planMatrix<P extends CopyPlan>(
  tiers: PlanTierGroup<P>[]
): { name: string; hint?: string; hintIcon?: HintIcon; values: (string | boolean)[] }[] {
  const row = (
    name: string,
    value: (f: Features, tier: string) => string | boolean,
    hint?: string,
    hintIcon?: HintIcon
  ) => ({
    name,
    hint,
    hintIcon,
    values: tiers.map((tier) => value(withDefaults(tier.monthly.features), tier.tier)),
  });
  const flag = (name: string, key: string, hint?: string, hintIcon?: HintIcon) =>
    row(name, (f) => Boolean(f[key]), hint, hintIcon);
  const films = (f: Features) => Number(f.portfolio_videos ?? -1);

  return [
    row("Storage", (f) => formatStorage(Number(f.storage_gb ?? 0))),
    row("Client links", (f, tier) => clientLinksLabel(f, tier).replace(/ client (delivery )?links?$/, "")),
    row("Portfolio films", (f) => (films(f) === -1 ? "Unlimited" : String(films(f)))),
    row("Comments, versions and approvals", () => true),
    row("WhatsApp & email alerts", (f) => (f.whatsapp_delivery ? true : "Email only")),
    flag("Watermarked previews", "watermark"),
    flag("Password-protected links", "password_protected"),
    flag("Long-lived links (over 30 days)", "extended_link_expiry"),
    flag("Download alerts", "download_notifications"),
    flag(`The Silo${SILO_ON_SALE ? "" : " (coming soon)"}`, "silo_archive", SILO_HINT, "vault"),
    flag("Your own logo and colours", "branding"),
    flag("No CineSpace branding", "white_label"),
    flag("Priority support", "priority_support"),
    row("Team seats", (f) => String(f.team_seats ?? 1)),
  ];
}
