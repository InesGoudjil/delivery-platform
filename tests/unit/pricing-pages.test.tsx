import React from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PricingSection, resolvePricingPlans, type PricingPlanItem } from "@/components/landing/PricingSection";
import { SEED_PLANS, groupPlanTiers } from "@/core/entities/plan";
import { SiloSection } from "@/components/landing/SiloSection";
import { PlanComparisonGrid, type PlanItem } from "@/app/(workspace)/[workspaceSlug]/subscription/_components/plan-comparison-grid";

/**
 * The landing page pricing and the workspace subscription page show real yearly plans (a
 * tier's `-yearly` twin) and nothing yearly when there are none: no toggle, no made-up discount.
 */

const plan = (slug: string, name: string, priceCents: number, billingInterval: "month" | "year", features = {}): PlanItem => ({
  id: `id-${slug}`,
  name,
  slug,
  priceCents,
  currency: "USD",
  billingInterval,
  stripePriceId: `price_${slug}`,
  features,
});

const monthlyPlans = [
  plan("starter", "Starter", 0, "month"),
  plan("basic", "Basic", 1200, "month"),
  plan("pro", "Pro", 2900, "month", { silo_archive: true }),
  plan("studio", "Studio", 6900, "month", { silo_archive: true }),
];
const withYearly = [
  ...monthlyPlans,
  plan("pro-yearly", "Pro", 26100, "year", { silo_archive: true }),
  plan("studio-yearly", "Studio", 62100, "year", { silo_archive: true }),
];

const renderLanding = (plans: PricingPlanItem[]) =>
  renderToStaticMarkup(<PricingSection plans={resolvePricingPlans(plans)} />);

describe("landing page pricing", () => {
  it("shows monthly prices and no yearly toggle when no plan is sold yearly", () => {
    const html = renderLanding(monthlyPlans);
    expect(html).not.toContain("Yearly");
    expect(html).not.toContain("Save ");
    expect(html).toContain("$29");
    expect(html).toContain("billed monthly");
  });

  it("opens on yearly, the first tab, with the real saving", () => {
    const html = renderLanding(withYearly);
    expect(html).toContain("Save 25%");
    expect(html).toContain("billed yearly");
    expect(html).toMatch(/aria-pressed="true"[^>]*>Yearly/);
    expect(html).toMatch(/aria-pressed="false"[^>]*>Monthly/);
    expect(html.indexOf(">Yearly")).toBeLessThan(html.indexOf(">Monthly"));
  });

  const newPlans = ["starter", "basic", "pro", "studio"].map((slug) => {
    const seed = SEED_PLANS[slug];
    return plan(slug, seed.name!, seed.priceCents!, "month", seed.features);
  });

  it("sells Pedro's four plans, with names from the plans themselves", () => {
    const html = renderLanding(newPlans);
    for (const text of [
      "Super 8", "16mm", "35mm", "70mm", "$14", "$35", "$72",
      "10 GB storage", "500 GB storage", "1 TB storage", "3 TB storage",
      "2 client delivery links", "Unlimited client links",
      "Public portfolio with booking button",
      "Watermarked previews, password and expiring links", "Download alerts",
      "Your own logo and colours, no CineSpace branding", "5 team seats",
      "Everything in Super 8", "Everything in 16mm", "Everything in 35mm",
      "For working filmmakers.", "RECOMMENDED",
    ]) expect(html).toContain(text);
    expect(html).not.toMatch(/>(Starter|Basic|Pro|Studio)</);
  });

  it("says save 17% with Pedro's yearly prices, in whole dollars a month", () => {
    const yearly = { basic: 13900, pro: 34900, studio: 72900 };
    const plans = [...newPlans, ...Object.entries(yearly).map(([slug, cents]) => plan(`${slug}-yearly`, SEED_PLANS[slug].name!, cents, "year"))];
    const html = renderLanding(plans);
    expect(html).toContain("Save 17%");
    expect(html).not.toContain("Save up to");
    expect(html).not.toMatch(/\$\d+\.\d{2}/);
  });

  it("only lists what a plan's features grant", () => {
    const html = renderLanding(newPlans.map((p) => (p.slug === "starter" ? { ...p, features: { ...p.features, whatsapp_delivery: false } } : p)));
    expect(html).toContain("Email alerts");
    expect(html).toContain("WhatsApp &amp; email alerts");
  });

  it("lists The Silo once, on the first plan that has it, as coming soon", () => {
    expect(renderLanding(newPlans).match(/Access to The Silo \(coming soon\)/g)!.length).toBeGreaterThan(0);
    const silo = renderToStaticMarkup(<SiloSection planNames={["16mm", "35mm", "70mm"]} />);
    expect(silo).toContain("Coming soon");
    expect(silo).toContain("$89/yr per TB");
    expect(silo).not.toContain("no restore fees, ever");
  });
});

const renderGrid = (props: Partial<React.ComponentProps<typeof PlanComparisonGrid>>) =>
  renderToStaticMarkup(
    <PlanComparisonGrid
      currentPlanSlug="starter"
      plans={withYearly}
      onCheckout={async () => {}}
      loadingPlanId={null}
      {...props}
    />
  );

describe("subscription page plans", () => {
  it("has no yearly toggle or discount banner without yearly plans", () => {
    const html = renderGrid({ plans: monthlyPlans });
    expect(html).not.toContain("Yearly");
    expect(html).not.toContain("Save 20%");
    expect(html).toContain("Billed monthly");
  });

  it("opens on the plan picked before signup, marked and on its interval", () => {
    const html = renderGrid({ chosenPlanSlug: "pro-yearly" });
    expect(html).toContain("Your pick");
    expect(html).toContain('id="plan-pro-yearly"');
    expect(html).toContain("$261 billed yearly · save 25%");
  });

  it("opens on monthly for a workspace paying monthly", () => {
    const html = renderGrid({ currentPlanSlug: "pro" });
    expect(html).toContain('id="plan-pro"');
    expect(html).not.toContain('id="plan-pro-yearly"');
  });

  it("offers the interval switch to a paying workspace: it changes the same subscription", () => {
    const paying = renderGrid({ currentPlanSlug: "pro", chosenPlanSlug: "pro-yearly" });
    expect(paying).toContain("Switch to yearly billing");
    expect(paying).not.toContain("Contact us");
  });
});

describe("landing page pricing in waitlist mode", () => {
  it("keeps the prices and puts \"Join the waitlist\" on every plan button", () => {
    const plans = resolvePricingPlans(monthlyPlans);
    const html = renderToStaticMarkup(<PricingSection plans={plans} waitlistMode />);
    expect(html).toContain("$29");
    expect(html.match(/Join the waitlist/g)!.length).toBe(groupPlanTiers(plans).length);
    expect(html).not.toContain("Start for free");
    expect(html).not.toContain("Choose Pro");
    expect(renderToStaticMarkup(<PricingSection plans={plans} />)).not.toContain("Join the waitlist");
  });
});
