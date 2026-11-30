export type SubscriptionStatus = 'trialing' | 'active' | 'past_due' | 'canceled';

export interface Subscription {
  id: string;
  workspaceId: string;
  planId: string;
  paymentProviderSubId?: string | null;
  paymentProviderCustId?: string | null;
  status: SubscriptionStatus;
  currency: string;
  trialEndsAt?: string | null;
  currentPeriodEnd?: string | null;
  /** After a failed payment: the plan applies until then. Null otherwise. */
  graceEndsAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** How long a workspace keeps its plan after a payment fails, while Stripe retries the card. */
export const PAYMENT_GRACE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** When the plan ends after a failed payment; null when there's no failure. */
export function graceEnd(sub: Subscription): Date | null {
  if (sub.status === 'active' || sub.status === 'trialing') return null;
  if (sub.graceEndsAt) return new Date(sub.graceEndsAt);
  // Before 20261203130000_payment_grace.sql, currentPeriodEnd held when the payment failed.
  if (sub.status === 'past_due' && sub.currentPeriodEnd) {
    return new Date(new Date(sub.currentPeriodEnd).getTime() + PAYMENT_GRACE_DAYS * DAY_MS);
  }
  return null;
}

/**
 * Whether the subscription gives its plan now. The database has the same rule in
 * workspace_effective_plan_id(); change both. A retired plan is no longer sold, but whoever is on
 * it keeps it.
 */
export function subscriptionGrantsPlan(sub: Subscription, now: Date = new Date()): boolean {
  switch (sub.status) {
    case 'active':
      return true;
    case 'trialing':
      return !sub.trialEndsAt || new Date(sub.trialEndsAt) >= now;
    case 'past_due':
    case 'canceled': {
      const end = graceEnd(sub);
      return end !== null && end > now;
    }
    default:
      return false;
  }
}
