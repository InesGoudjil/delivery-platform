"use client";

import React, { useState } from "react";
import { Check, Info, Minus, Loader2, Vault } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  motion,
  ScrollReveal,
  StaggerContainer,
  StaggerItem,
} from "@/components/ui/motion";
import {
  SEED_PLANS,
  groupPlanTiers,
  planForInterval,
  yearlySavingsLabel,
  yearlySavingsPercent,
  type BillingInterval,
  type PlanTierGroup,
} from "@/core/entities/plan";
import { formatUsd, monthlyPriceCents as monthlyCents } from "@/lib/billing/price";
import { POPULAR_TIER, planBullets, planMatrix, planTagline, type HintIcon } from "@/lib/billing/plan-copy";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";

export interface PricingPlanItem {
  id?: string;
  name: string;
  slug: string;
  priceCents: number;
  currency?: string;
  billingInterval?: string;
  stripePriceId?: string | null;
  features?: Record<string, any>;
}

type PricingTier = PlanTierGroup<PricingPlanItem>;

/** The plans to show: the live ones, or the seed plans when the database returned none. */
export function resolvePricingPlans(plans?: PricingPlanItem[]): PricingPlanItem[] {
  const source =
    plans && plans.length > 0
      ? plans
      : Object.values(SEED_PLANS).filter((p) => p.slug !== "enterprise");

  return source.map((p: any) => ({
    id: p.id || p.slug,
    name: p.name || p.slug.toUpperCase(),
    slug: p.slug,
    priceCents: p.priceCents ?? (p.price_cents || 0),
    currency: p.currency || "USD",
    billingInterval: p.billingInterval || "month",
    stripePriceId: p.stripePriceId || p.stripe_price_id,
    features: p.features || {},
  }));
}

/** The (i), or a vault for The Silo, next to a feature: its explanation on hover and keyboard focus. */
function Hint({ label, text, icon = "info" }: { label: string; text: string; icon?: HintIcon }) {
  const Icon = icon === "vault" ? Vault : Info;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          aria-label={`${label}: ${text}`}
          className="ml-1.5 inline-flex align-middle text-[#aeaeb4] hover:text-white"
        >
          <Icon className="size-3.5" />
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

interface PricingSectionProps {
  /** Already resolved, see resolvePricingPlans. Yearly plans are paired with their monthly tier. */
  plans: PricingPlanItem[];
  /** Gets the plan for the billing interval on screen: the yearly plan when yearly is selected. */
  onSelectPlan?: (plan: PricingPlanItem) => void | Promise<void>;
  loadingPlanSlug?: string | null;
}

export function PricingSection({
  plans,
  onSelectPlan,
  loadingPlanSlug,
}: PricingSectionProps) {
  const tiers = groupPlanTiers(plans);
  const sellsYearly = tiers.some((tier) => tier.yearly);
  const savingsLabel = yearlySavingsLabel(tiers);
  const [billing, setBilling] = useState<BillingInterval>("month");
  const interval: BillingInterval = sellsYearly ? billing : "month";

  const matrixRows = [
    {
      name: "Price",
      hint: undefined,
      values: tiers.map((tier) => {
        const plan = planForInterval(tier, interval);
        return plan.priceCents === 0 ? "Free" : `${formatUsd(monthlyCents(plan))}/mo`;
      }) as (string | boolean)[],
    },
    ...planMatrix(tiers),
  ];

  return (
    <section id="pricing" className="space-y-(--section-gap) text-center">
      {/* 2. Pricing Header */}
      <ScrollReveal className="text-center">
        <div className="space-y-3 max-w-2xl mx-auto">
          <div className="flex justify-center">
            <span className="text-xs font-semibold uppercase tracking-widest text-primary ">
              PRICES THAT SUIT EVERY FILMMAKER
            </span>
          </div>
          <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight font-display uppercase">
            SIMPLE PRICING
          </h2>
          <p className="text-sm sm:text-base text-[#aeaeb4] max-w-xl mx-auto leading-relaxed">
            Priced in USD · free to start · cancel anytime.
          </p>

          {/* Billing Interval Toggle, only when some plans are sold yearly */}
          {sellsYearly && (
            <div className="pt-2 flex justify-center">
              <div className="relative inline-flex items-center rounded-full bg-[#121217] border border-white/10 p-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setBilling("month")}
                  aria-pressed={interval === "month"}
                  className={`relative z-10 rounded-full px-6 py-2 text-xs font-bold transition-colors cursor-pointer h-auto ${
                    interval === "month"
                      ? "text-white hover:text-white"
                      : "text-[#aeaeb4] hover:text-white"
                  }`}
                >
                  Monthly
                  {interval === "month" && (
                    <motion.div
                      layoutId="billingIndicator"
                      className="absolute inset-0 bg-white/10 rounded-full -z-10"
                      transition={{ type: "spring", stiffness: 450, damping: 30 }}
                    />
                  )}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setBilling("year")}
                  aria-pressed={interval === "year"}
                  className={`relative z-10 rounded-full px-6 py-2 text-xs font-bold transition-colors cursor-pointer h-auto ${
                    interval === "year"
                      ? "text-primary-foreground hover:text-primary-foreground"
                      : "text-[#aeaeb4] hover:text-white"
                  }`}
                >
                  Yearly
                  {savingsLabel && <span className="text-[10px] opacity-90  ml-1">{savingsLabel}</span>}
                  {interval === "year" && (
                    <motion.div
                      layoutId="billingIndicator"
                      className="absolute inset-0 bg-primary shadow-lg shadow-primary/30 rounded-full -z-10"
                      transition={{ type: "spring", stiffness: 450, damping: 30 }}
                    />
                  )}
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* 3. Small spacing (mt-10 sm:mt-12) to Dynamic Plan Cards Grid */}
        <div className="mt-10 sm:mt-12">
          <StaggerContainer
            className={`grid grid-cols-1 sm:grid-cols-2 ${
              tiers.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"
            } gap-6 text-left`}
            staggerDelay={0.08}
          >
        {tiers.map((tier, index) => {
          const plan = planForInterval(tier, interval);
          const isFree = plan.priceCents === 0;
          const isYearly = plan.billingInterval === "year";
          const isPopular = tier.tier === POPULAR_TIER;
          const isLoadingThisPlan = loadingPlanSlug === plan.slug;
          const bullets = planBullets(tier, tiers[index - 1]);
          const tagline = planTagline(tier.tier);
          const saving = isYearly ? yearlySavingsPercent(tier.monthly.priceCents, plan.priceCents) : 0;
          const billingNote = isFree
            ? "free forever · no credit card required"
            : isYearly
            ? `${formatUsd(plan.priceCents)} billed yearly${saving > 0 ? ` · save ${saving}%` : ""}`
            : "billed monthly";

          return (
            <StaggerItem key={tier.tier}>
              <motion.div
                className={`relative rounded-[28px] border p-8 flex flex-col justify-between h-full transition-all duration-300 ${
                  isPopular
                    ? // Not .card: its glass background and border would cover these.
                      "border-primary bg-gradient-to-b from-primary/20 via-[#121217] to-[#121217] shadow-2xl ring-1 ring-primary/40"
                    : "card border-white/10 bg-[#121217] shadow-xl hover:border-white/20"
                }`}
                whileHover={{ y: -6, transition: { duration: 0.2 } }}
              >
                {isPopular && (
                  <span className="absolute -top-3.5 left-1/2 -translate-x-1/2 rounded-full bg-primary px-4 py-1 text-[10px] font-extrabold uppercase tracking-widest text-primary-foreground shadow-md">
                    RECOMMENDED
                  </span>
                )}

                <div className="space-y-6">
                  <span className="text-sm font-bold text-white tracking-widest font-display block">
                    {plan.name}
                    {tagline && (
                      <span className="mt-1 block text-xs font-medium normal-case tracking-normal text-[#aeaeb4] font-sans">
                        {tagline}
                      </span>
                    )}
                  </span>

                  <div>
                    <div className="flex items-baseline gap-1">
                      <span className="text-4xl font-black text-white font-display">
                        {isFree ? "FREE" : formatUsd(monthlyCents(plan))}
                      </span>
                      {!isFree && (
                        <span className="text-xs text-[#aeaeb4] font-medium">/MO</span>
                      )}
                    </div>
                    {/* <span className="text-[11px] text-primary block mt-1">{billingNote}</span> */}
                  </div>

                  <ul className="space-y-3 text-xs text-[#aeaeb4] pt-2">
                    {bullets.map((feat, fIdx) => (
                      <li key={fIdx} className="flex items-start gap-2">
                        <Check className="size-3.5 text-primary shrink-0 mt-0.5" />
                        <span>
                          {feat.text}
                          {feat.hint && <Hint label={feat.text} text={feat.hint} icon={feat.hintIcon} />}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-8">
                  <Button
                    type="button"
                    disabled={Boolean(loadingPlanSlug)}
                    onClick={() => onSelectPlan?.(plan)}
                    className={`w-full rounded-full py-3.5 text-xs font-extrabold tracking-wider cursor-pointer h-auto transition-all ${
                      isPopular
                        ? "bg-primary text-primary-foreground shadow-xl shadow-primary/40 hover:bg-primary/90"
                        : "bg-white text-black hover:bg-zinc-200"
                    }`}
                  >
                    {isLoadingThisPlan ? (
                      <div className="flex items-center justify-center gap-2">
                        <Loader2 className="size-3.5 animate-spin" />
                        <span>Processing...</span>
                      </div>
                    ) : (
                      <span>
                        {isFree
                          ? "START FOR FREE"
                          : `CHOOSE ${plan.name}`}
                      </span>
                    )}
                  </Button>
                </div>
              </motion.div>
            </StaggerItem>
          );
        })}
          </StaggerContainer>
        </div>
      </ScrollReveal>

      {/* 4. Compare Packages Table Matrix */}
      <ScrollReveal className="text-center">
        <div className="space-y-3 max-w-2xl mx-auto">
          <div className="flex justify-center">
            <span className="text-xs font-semibold uppercase tracking-widest text-primary ">
              FEATURE MATRIX
            </span>
          </div>
          <h3 className="text-3xl sm:text-5xl font-black text-white tracking-tight uppercase font-display">
            COMPARE OUR PACKAGES
          </h3>
          <p className="text-sm sm:text-base text-[#aeaeb4] max-w-xl mx-auto leading-relaxed">
            Detailed breakdown of features across all membership tiers.
          </p>
        </div>

        {/* Small spacing from header block to table */}
        <div className="mt-10 sm:mt-12">
          <p className="mb-3 text-sm text-[#aeaeb4] md:hidden">Swipe sideways to see every plan.</p>
          <div
            role="region"
            aria-label="Plan comparison"
            tabIndex={0}
            className="overflow-x-auto rounded-[24px] border border-white/10 bg-[#121217]"
          >
          <table className="w-full min-w-[40rem] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-white font-bold">
                <th scope="col" className="sticky left-0 z-10 w-32 bg-[#121217] p-4 sm:w-1/3 sm:p-6">
                  <span className="sr-only">Feature</span>
                </th>
                {tiers.map((tier) => (
                  <th
                    key={tier.tier}
                    scope="col"
                    className={`p-4 sm:p-6 ${tier.tier === POPULAR_TIER ? "bg-primary/20 text-white" : ""}`}
                  >
                    {tier.monthly.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 text-[#aeaeb4]">
              {matrixRows.map((row) => (
                <tr key={row.name} className="hover:bg-white/[0.02]">
                  <th scope="row" className="sticky left-0 z-10 w-32 bg-[#121217] p-4 font-medium text-white shadow-[1px_0_0_rgba(255,255,255,0.1)] sm:w-1/3 sm:p-6 sm:shadow-none">
                    {row.name}
                    {row.hint && <Hint label={row.name} text={row.hint} icon={row.hintIcon} />}
                  </th>
                  {row.values.map((value, i) => {
                    const popular = tiers[i].tier === POPULAR_TIER;
                    return (
                      <td
                        key={tiers[i].tier}
                        className={`p-4 sm:p-6 ${popular ? "bg-primary/10 font-bold text-white" : ""}`}
                      >
                        {typeof value === "string" ? (
                          value
                        ) : value ? (
                          <Check aria-label="Included" className={`size-4 ${popular ? "text-primary" : "text-white"}`} />
                        ) : (
                          <Minus aria-label="Not included" className="size-4 text-zinc-600" />
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </div>

        <p className="mt-4 text-xs italic text-[#71717a]">
          Every plan includes hosting, transcoding, and secure client links.
        </p>
      </ScrollReveal>
    </section>
  );
}
