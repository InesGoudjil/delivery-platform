"use client";

import React, { useState } from "react";
import { Check, Info, Minus, Loader2, Vault, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  motion,
  AnimatePresence,
  ScrollReveal,
  CINEMATIC_EASE,
} from "@/components/ui/motion";
import {
  SEED_PLANS,
  groupPlanTiers,
  planForInterval,
  yearlySavingsLabel,
  yearlySavingsPercent,
  type BillingInterval,
} from "@/core/entities/plan";
import { formatUsd, monthlyPriceCents as monthlyCents } from "@/lib/billing/price";
import {
  POPULAR_TIER,
  planBullets,
  planMatrix,
  planTagline,
  type HintIcon,
} from "@/lib/billing/plan-copy";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  TypographyH2,
  TypographyH3,
  TypographyKicker,
  TypographyLead,
} from "@/components/ui/typography";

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

function Hint({
  label,
  text,
  icon = "info",
}: {
  label: string;
  text: string;
  icon?: HintIcon;
}) {
  const Icon = icon === "vault" ? Vault : Info;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger
          aria-label={`${label}: ${text}`}
          className="ml-1.5 inline-flex align-middle text-slate-500 hover:text-white transition-colors"
        >
          <Icon className="size-3.5" />
        </TooltipTrigger>
        <TooltipContent>{text}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

interface PricingSectionProps {
  plans: PricingPlanItem[];
  onSelectPlan?: (plan: PricingPlanItem) => void | Promise<void>;
  loadingPlanSlug?: string | null;
  /** Waitlist mode: prices stay, every button says "Join the waitlist". */
  waitlistMode?: boolean;
}

export function PricingSection({
  plans,
  onSelectPlan,
  loadingPlanSlug,
  waitlistMode,
}: PricingSectionProps) {
  const tiers = groupPlanTiers(plans);
  const sellsYearly = tiers.some((tier) => tier.yearly);
  const savingsLabel = yearlySavingsLabel(tiers);
  // Opens on yearly, the first tab. Plans sold monthly only show no tabs.
  const [billing, setBilling] = useState<BillingInterval>("year");
  /** The one plan phones show. Wider screens show them all. */
  const [phoneTier, setPhoneTier] = useState<string>(
    () => (tiers.find((tier) => tier.tier === POPULAR_TIER) ?? tiers[0])?.tier ?? ""
  );
  const [showMatrix, setShowMatrix] = useState(false);
  const interval: BillingInterval = sellsYearly ? billing : "month";

  const matrixRows = [
    {
      name: "Price",
      hint: undefined,
      hintIcon: undefined as HintIcon | undefined,
      values: tiers.map((tier) => {
        const plan = planForInterval(tier, interval);
        return plan.priceCents === 0 ? "Free" : `${formatUsd(monthlyCents(plan))}/mo`;
      }) as (string | boolean)[],
    },
    ...planMatrix(tiers),
  ];

  return (
    <section id="pricing" className="relative space-y-10">
      {/* Subtle warm light wash behind the highlighted 35mm smoked-glass card */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-32 left-1/2 -z-10 h-96 w-[44rem] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(245,85,29,0.12)_0%,transparent_70%)] blur-3xl"
      />

      <ScrollReveal className="space-y-6 md:space-y-10">
        {/* Header + Billing Toggle */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-2xl space-y-3 text-left">
            <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
              <span className="max-md:hidden">04 / </span>Simple pricing
            </TypographyKicker>
            <TypographyH2
              color="white"
              className="text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] leading-[1.06]"
            >
              Prices that suit{" "}
              <span className="text-slate-400">every filmmaker.</span>
            </TypographyH2>
            <TypographyLead className="text-sm sm:text-base text-slate-400">
              Priced in USD · free to start · cancel anytime.
            </TypographyLead>
          </div>

          {sellsYearly && (
            <div className="shrink-0">
              <div className="glass-pill relative inline-flex items-center rounded-full p-1">
                <button
                  type="button"
                  onClick={() => setBilling("year")}
                  aria-pressed={interval === "year"}
                  className={`relative z-10 rounded-full px-5 py-2 text-xs font-semibold transition-colors cursor-pointer max-md:h-11 max-md:text-sm ${
                    interval === "year"
                      ? "text-[#0B0D12]"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Yearly
                  {savingsLabel && (
                    <span
                      className={`ml-1.5 font-mono text-[10px] ${
                        interval === "year" ? "text-[#0B0D12]/80" : "text-primary"
                      }`}
                    >
                      {savingsLabel}
                    </span>
                  )}
                  {interval === "year" && (
                    <motion.span
                      layoutId="billingIndicator"
                      className="absolute inset-0 rounded-full bg-white -z-10"
                      transition={{ type: "spring", stiffness: 450, damping: 32 }}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setBilling("month")}
                  aria-pressed={interval === "month"}
                  className={`relative z-10 rounded-full px-5 py-2 text-xs font-semibold transition-colors cursor-pointer max-md:h-11 max-md:text-sm ${
                    interval === "month"
                      ? "text-white"
                      : "text-slate-400 hover:text-white"
                  }`}
                >
                  Monthly
                  {interval === "month" && (
                    <motion.span
                      layoutId="billingIndicator"
                      className="absolute inset-0 rounded-full bg-white/[0.12] -z-10"
                      transition={{ type: "spring", stiffness: 450, damping: 32 }}
                    />
                  )}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Phones: pick a plan, see one card */}
        <div
          role="group"
          aria-label="Plan"
          className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl border border-white/[0.1] bg-[#0B0D12]/60 p-1 md:hidden"
        >
          {tiers.map((tier) => (
            <button
              key={tier.tier}
              type="button"
              aria-pressed={tier.tier === phoneTier}
              onClick={() => setPhoneTier(tier.tier)}
              className={`h-11 rounded-xl text-sm font-semibold transition-colors duration-150 ${
                tier.tier === phoneTier ? "bg-white text-[#0B0D12]" : "text-slate-300"
              }`}
            >
              {tier.monthly.name}
            </button>
          ))}
        </div>

        {/* Plan Cards: Solid for standard tiers, Smoked Glass Accent for Recommended 35mm */}
        <div
          className={`grid grid-cols-1 md:grid-cols-2 ${
            tiers.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-4"
          } gap-5 text-left`}
        >
          {tiers.map((tier, index) => {
            const plan = planForInterval(tier, interval);
            const isFree = plan.priceCents === 0;
            const isYearly = plan.billingInterval === "year";
            const isPopular = tier.tier === POPULAR_TIER;
            const isLoadingThisPlan = loadingPlanSlug === plan.slug;
            const bullets = planBullets(tier, tiers[index - 1]);
            const tagline = planTagline(tier.tier);
            const saving = isYearly
              ? yearlySavingsPercent(tier.monthly.priceCents, plan.priceCents)
              : 0;
            const billingNote = isFree
              ? "Free forever · no card required"
              : isYearly
              ? `${formatUsd(plan.priceCents)} billed yearly${saving > 0 ? ` · save ${saving}%` : ""}`
              : "billed monthly · cancel anytime";

            return (
              <div
                key={tier.tier}
                className={`relative h-full rounded-[22px] p-6 sm:p-7 flex flex-col justify-between transition-transform duration-200 hover:-translate-y-1 max-md:animate-in max-md:fade-in-0 ${
                  tier.tier === phoneTier ? "" : "max-md:hidden"
                } ${
                  isPopular
                    ? "liquid-glass border-primary/50 ring-1 ring-primary/35 shadow-[0_0_50px_rgba(245,85,29,0.16)]"
                    : "glass-card glass-card-interactive"
                }`}
              >
                <div className="space-y-6">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <TypographyH3
                        color="white"
                        className="text-xl sm:text-2xl font-extrabold tracking-tight"
                      >
                        {plan.name}
                      </TypographyH3>
                      {isPopular && (
                        <span className="rounded-full bg-primary/20 border border-primary/45 px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-primary shrink-0">
                          RECOMMENDED
                        </span>
                      )}
                    </div>
                    {tagline && <p className="text-xs text-slate-400">{tagline}</p>}
                  </div>

                  <div className="pb-5 border-b border-white/[0.08]">
                    <div className="flex items-baseline gap-1">
                      <span className="text-4xl font-bold text-white tracking-tight font-display">
                        {isFree ? "$0" : formatUsd(monthlyCents(plan))}
                      </span>
                      {!isFree && (
                        <span className="font-mono text-xs text-slate-400">/mo</span>
                      )}
                    </div>
                    <p className="mt-1.5 font-mono text-[11px] text-slate-400">
                      {billingNote}
                    </p>
                  </div>

                  <ul className="space-y-3 text-[15px] md:text-[13px] text-slate-200">
                    {bullets.map((feat, fIdx) => (
                      <li key={fIdx} className="flex items-start gap-2.5">
                        <Check className="size-3.5 text-primary shrink-0 mt-1" />
                        <span className="leading-snug">
                          {feat.text}
                          {feat.hint && (
                            <Hint
                              label={feat.text}
                              text={feat.hint}
                              icon={feat.hintIcon}
                            />
                          )}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="pt-6 md:pt-8">
                  <Button
                    type="button"
                    disabled={Boolean(loadingPlanSlug)}
                    onClick={() => onSelectPlan?.(plan)}
                    className={`w-full rounded-full py-3 h-auto text-xs font-semibold tracking-tight cursor-pointer transition-colors max-md:h-13 max-md:text-base ${
                      isPopular
                        ? "btn-glass-layer bg-primary text-primary-foreground hover:bg-primary/90 shadow-lg shadow-primary/30"
                        : "bg-white/[0.08] text-white border border-white/[0.12] hover:bg-white hover:text-[#0B0D12]"
                    }`}
                  >
                    {isLoadingThisPlan ? (
                      <span className="flex items-center justify-center gap-2">
                        <Loader2 className="size-3.5 animate-spin" />
                        Processing...
                      </span>
                    ) : waitlistMode ? (
                      "Join the waitlist"
                    ) : isFree ? (
                      "Start for free"
                    ) : (
                      `Choose ${plan.name}`
                    )}
                  </Button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Collapsible Solid High-Contrast Feature Matrix */}
        <div className="pt-2 text-center">
          <button
            type="button"
            onClick={() => setShowMatrix((prev) => !prev)}
            aria-expanded={showMatrix}
            className="glass-pill inline-flex items-center gap-2 rounded-full px-5 py-2.5 text-xs font-semibold text-slate-200 max-md:min-h-11 max-md:text-sm hover:border-white/[0.24] hover:text-white transition-colors cursor-pointer"
          >
            <span>
              {showMatrix
                ? "Hide full feature comparison"
                : `Compare all ${matrixRows.length} features across plans`}
            </span>
            <ChevronDown
              className={`size-4 transition-transform duration-200 ${
                showMatrix ? "rotate-180" : ""
              }`}
            />
          </button>

          <AnimatePresence initial={false}>
            {showMatrix && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.3, ease: CINEMATIC_EASE }}
                className="overflow-hidden"
              >
                <div className="mt-8">
                  <p className="mb-3 text-xs text-slate-400 md:hidden">
                    Swipe sideways to see every plan.
                  </p>
                  <div
                    role="region"
                    aria-label="Plan comparison"
                    tabIndex={0}
                    className="liquid-glass rounded-[22px] overflow-x-auto"
                  >
                    <table className="w-full min-w-[40rem] text-left text-xs">
                      <thead>
                        <tr className="border-b border-white/[0.1] text-white font-semibold">
                          <th
                            scope="col"
                            className="sticky left-0 z-10 w-36 bg-[#0e0c11]/85 backdrop-blur-md p-4 sm:w-1/3 sm:p-5"
                          >
                            <span className="font-mono text-[11px] uppercase tracking-wider text-slate-400">
                              Feature
                            </span>
                          </th>
                          {tiers.map((tier) => (
                            <th
                              key={tier.tier}
                              scope="col"
                              className={`p-4 sm:p-5 font-heading text-sm font-bold tracking-tight ${
                                tier.tier === POPULAR_TIER
                                  ? "bg-primary/[0.14] text-white"
                                  : "text-slate-200"
                              }`}
                            >
                              {tier.monthly.name}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.07] text-slate-300">
                        {matrixRows.map((row) => (
                          <tr key={row.name} className="hover:bg-white/[0.03] transition-colors">
                            <th
                              scope="row"
                              className="sticky left-0 z-10 w-36 bg-[#0e0c11]/85 backdrop-blur-md p-4 font-medium text-white shadow-[1px_0_0_rgba(255,255,255,0.08)] sm:w-1/3 sm:p-5 sm:shadow-none"
                            >
                              {row.name}
                              {row.hint && (
                                <Hint
                                  label={row.name}
                                  text={row.hint}
                                  icon={row.hintIcon}
                                />
                              )}
                            </th>
                            {row.values.map((value, i) => {
                              const popular = tiers[i].tier === POPULAR_TIER;
                              return (
                                <td
                                  key={tiers[i].tier}
                                  className={`p-4 sm:p-5 ${
                                    popular
                                      ? "bg-primary/[0.06] font-semibold text-white"
                                      : ""
                                  }`}
                                >
                                  {typeof value === "string" ? (
                                    value
                                  ) : value ? (
                                    <Check
                                      aria-label="Included"
                                      className={`size-4 ${
                                        popular ? "text-primary" : "text-white"
                                      }`}
                                    />
                                  ) : (
                                    <Minus
                                      aria-label="Not included"
                                      className="size-4 text-slate-600"
                                    />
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
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </ScrollReveal>
    </section>
  );
}
