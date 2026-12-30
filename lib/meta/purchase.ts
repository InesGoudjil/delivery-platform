import type Stripe from "stripe";

/** A paid plan checkout, as Meta is told about it. */
export interface MetaPurchase {
  /** The browser and the server send the same one, so Meta counts the purchase once. */
  eventId: string;
  planId: string;
  planName: string;
  value: number;
  currency: string;
}

type PaidSession = Pick<
  Stripe.Checkout.Session,
  "id" | "livemode" | "payment_status" | "amount_total" | "currency" | "metadata"
>;

/**
 * The Purchase to report for a plan checkout. Null when there is none: a Stripe test payment
 * (the pixel is live), nothing paid, or an add-on.
 */
export function metaPurchaseFor(
  session: PaidSession,
  plan: { id: string; name: string }
): MetaPurchase | null {
  if (!session.livemode || session.payment_status !== "paid" || session.metadata?.type) return null;
  if (!session.amount_total || !session.currency) return null;
  return {
    eventId: `pur_${session.id}`,
    planId: plan.id,
    planName: plan.name,
    value: session.amount_total / 100,
    currency: session.currency.toUpperCase(),
  };
}
