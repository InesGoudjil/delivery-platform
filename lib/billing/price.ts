import type { PricedPlan } from "@/core/entities/plan";

/** "$29", or "$21.75" when there are cents. Plans are priced in USD. */
export function formatUsd(cents: number): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;
}

/**
 * What the pricing pages show a plan costing per month. A yearly price is spread over twelve
 * months and rounded UP to whole dollars ($139/yr shows as $12/mo), so the page never shows
 * decimals and never shows less than the customer pays.
 */
export function monthlyPriceCents(plan: PricedPlan): number {
  return plan.billingInterval === "year" ? Math.ceil(plan.priceCents / 12 / 100) * 100 : plan.priceCents;
}
