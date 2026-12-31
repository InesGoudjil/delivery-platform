import { metaPurchaseFor, type MetaPurchase } from '@/lib/meta/purchase';
import { SILO_MAX_TB, SILO_PRICE_CENTS } from '@/lib/billing/plan-copy';
import Stripe from 'stripe';
import {
  getStripeClient,
  createStripeProductAndPrice,
  archiveStripeProductAndPrice,
  renameStripeProduct,
  replaceStripePrice,
} from '@/lib/stripe/client';
import { ISubscriptionRepository } from '@/core/repositories/subscription.repository';
import { IPlanRepository } from '@/core/repositories/plan.repository';
import { IWorkspaceMemberRepository } from '@/core/repositories/workspace-member.repository';
import { IWorkspaceRepository } from '@/core/repositories/workspace.repository';
import { IProcessedBillingEventRepository } from '@/core/repositories/billing-event.repository';
import { Plan, isPlanOnSale } from '@/core/entities/plan';
import { Subscription } from '@/core/entities/subscription';
import { SubscriptionService, type ProviderSubscriptionState } from './subscription.service';
import type { IWorkspaceAddonRepository } from '@/core/repositories/workspace-addon.repository';
import { BillingError } from '@/core/errors/billing-error';
import { createScopedLogger } from '@/lib/logger';

const log = createScopedLogger({ service: 'StripeService' });

/** Stripe subscription statuses that bill the customer and grant the plan. */
export function isLiveSubscriptionStatus(status: string | null | undefined): boolean {
  return status === 'active' || status === 'trialing';
}

/**
 * True for ids Stripe could have issued (`sub_…`, `cus_…`). Old test data left ids such as
 * `cus_mock_…` and `cus_test_mock_…` that no Stripe account knows.
 */
function isRealStripeId(id: string | null | undefined, prefix: 'cus' | 'sub'): id is string {
  return typeof id === 'string' && id.startsWith(`${prefix}_`) && !/^[a-z]+_(test_)?mock/.test(id);
}

/** Add-ons are subscriptions of their own; they never move the plan. */
export function isAddon(metadata: Stripe.Metadata | null | undefined): boolean {
  return metadata?.type === 'storage_addon' || metadata?.type === SILO_ADDON;
}
const SILO_ADDON = 'silo_addon';

/** What an add-on is called on invoices and in analytics; null for a plan. */
export function addonName(metadata: Stripe.Metadata | null | undefined): string | null {
  if (metadata?.type === SILO_ADDON) return 'The Silo';
  return metadata?.type === 'storage_addon' ? '+1 TB Storage' : null;
}

function isResourceMissing(err: unknown): boolean {
  return (err as { code?: unknown } | null)?.code === 'resource_missing';
}

function customerIdOf(stripeSub: Stripe.Subscription): string | undefined {
  return typeof stripeSub.customer === 'string' ? stripeSub.customer : stripeSub.customer?.id;
}

const isoDate = (seconds: unknown): string | null =>
  typeof seconds === 'number' ? new Date(seconds * 1000).toISOString() : null;

/** Newer API versions keep the period on the items, older ones on the subscription. */
function providerState(stripeSub: Stripe.Subscription): ProviderSubscriptionState {
  const item = stripeSub.items?.data?.[0] as { current_period_end?: number } | undefined;
  return {
    status: stripeSub.status === 'trialing' ? 'trialing' : 'active',
    currentPeriodEnd: isoDate(
      item?.current_period_end ?? (stripeSub as { current_period_end?: number }).current_period_end
    ),
    trialEndsAt: isoDate(stripeSub.trial_end),
  };
}

/** When the subscription ends because the customer cancelled it; null when it goes on. */
function scheduledCancellation(stripeSub: Stripe.Subscription): string | null {
  if (stripeSub.cancel_at) return isoDate(stripeSub.cancel_at);
  return stripeSub.cancel_at_period_end ? providerState(stripeSub).currentPeriodEnd : null;
}

/** Takes a scheduled cancellation back. Stripe refuses both fields at once. */
function keepSubscription(stripeSub: Stripe.Subscription): Stripe.SubscriptionUpdateParams {
  return stripeSub.cancel_at_period_end ? { cancel_at_period_end: false } : { cancel_at: '' };
}

/** What the billing emails say about a subscription. */
export interface BillingDetails {
  amountCents: number | null;
  currency: string | null;
  nextAttempt: string | null;
  renewalCents: number | null;
  cardLast4: string | null;
  cancelAt: string | null;
}

export interface ChangePlanInput {
  workspaceId: string;
  workspaceSlug?: string;
  userId: string;
  userEmail?: string | null;
  planId: string;
  origin: string;
  /**
   * The user confirmed switching the subscription the workspace already pays for. Without it, a
   * paying workspace gets `{ action: 'confirm' }` back and nothing changes.
   */
  confirmed?: boolean;
}

export type ChangePlanResult =
  /** No live subscription: the workspace buys the plan through Stripe Checkout at `url`. */
  | { action: 'checkout'; url: string | null; livemode: boolean }
  /**
   * The workspace already pays: ask the user, then call again with `confirmed`. Nothing changed.
   * `intervalChange` is true between monthly and yearly, which Stripe invoices right away.
   */
  | { action: 'confirm'; url: null; planName: string; intervalChange: boolean }
  /** The live subscription now bills the plan, and the workspace has it. */
  | { action: 'updated'; url: null; planName: string; previousPlanId?: string | null }
  /**
   * Stripe switched the subscription but could not take the payment the switch needed right away
   * (3-D Secure, declined card). `url` is the invoice to pay; the webhook grants the plan once paid.
   */
  | { action: 'payment_required'; url: string | null; planName: string };

/** Result of applying a `customer.subscription.*` webhook event. */
export interface SubscriptionEventResult {
  applied: boolean;
  workspaceId?: string;
  /** Why the plan was left alone, when `applied` is false. */
  reason?: 'storage_addon' | 'unknown_workspace' | 'not_current' | 'inactive' | 'unknown_plan' | 'duplicate';
  plan?: Plan;
  subscriptionId?: string;
  /** The plan the workspace had before. */
  previousPlanId?: string | null;
  /** The customer cancelled: the plan ends then. */
  cancelAt?: string | null;
}

export interface CreateStorageCheckoutSessionInput {
  workspaceId: string;
  workspaceSlug?: string;
  userId: string;
  userEmail?: string | null;
  origin: string;
}

export interface CreatePortalSessionInput {
  workspaceId: string;
  workspaceSlug?: string;
  userId: string;
  origin: string;
}

export class StripeService {
  constructor(
    private readonly subscriptionRepo: ISubscriptionRepository,
    private readonly planRepo: IPlanRepository,
    private readonly memberRepo: IWorkspaceMemberRepository,
    private readonly workspaceRepo?: IWorkspaceRepository,
    private readonly billingEventRepo?: IProcessedBillingEventRepository,
    private readonly addonRepo?: IWorkspaceAddonRepository
  ) {}

  private getStripe(): Stripe {
    const stripe = getStripeClient();
    if (!stripe) {
      throw new BillingError('Stripe is not configured. Please set STRIPE_SECRET_KEY in environment variables.', 503, 'stripe_unconfigured');
    }
    return stripe;
  }

  /**
   * Resolves or creates a valid Stripe Customer ID for the workspace.
   * If existing ID is mock (e.g. cus_test_mock_123), deleted, or invalid in Stripe,
   * it creates a new real Stripe customer and updates the database.
   */
  private async getOrCreateValidCustomer(
    stripe: Stripe,
    workspaceId: string,
    userId: string,
    userEmail?: string | null
  ): Promise<string> {
    const subscription = await this.subscriptionRepo.findByWorkspaceId(workspaceId);
    let customerId = subscription?.paymentProviderCustId;

    let isValid = false;
    if (customerId && !customerId.startsWith('cus_test_mock') && !customerId.startsWith('cus_mock')) {
      try {
        const existing = await stripe.customers.retrieve(customerId);
        if (!existing.deleted) {
          isValid = true;
        }
      } catch (err: any) {
        // Only a customer Stripe doesn't know is replaced: a network error must not orphan it.
        if (!isResourceMissing(err)) throw err;
        log.warn({ err, customerId }, 'Customer ID not found in Stripe');
      }
    }

    if (!isValid) {
      const customer = await stripe.customers.create({
        email: userEmail || undefined,
        metadata: {
          workspace_id: workspaceId,
          user_id: userId,
        },
      });
      customerId = customer.id;

      if (subscription) {
        await this.subscriptionRepo.update(subscription.id, {
          paymentProviderCustId: customerId,
        });
      }
    }

    return customerId!;
  }

  /**
   * Throws unless the user is an owner of the workspace.
   * Every billing entry point (checkout, add-ons, portal) must call this first.
   */
  private async assertCanManageBilling(
    workspaceId: string,
    userId: string,
    deniedMessage = 'Permission denied for this workspace. Only the owner can manage billing.'
  ): Promise<void> {
    if (!workspaceId || !userId) {
      throw new BillingError(deniedMessage, 403, 'forbidden');
    }

    const member = await this.memberRepo.findByWorkspaceAndUserId(workspaceId, userId);
    if (member?.role === 'owner' && !member.readOnlyAt) {
      return;
    }

    if (this.workspaceRepo) {
      const workspace = await this.workspaceRepo.findById(workspaceId);
      if (workspace && workspace.ownerId === userId) {
        return;
      }
    }

    throw new BillingError(deniedMessage, 403, 'forbidden');
  }

  /**
   * Moves a workspace to a paid plan.
   *
   * A workspace that already pays through a live Stripe subscription has that subscription
   * switched to the plan's price, once the user has confirmed; Stripe prorates the difference.
   * A Checkout would add a second subscription and bill the customer twice. Workspaces without
   * a live subscription buy the plan through Checkout.
   */
  async changePlan(input: ChangePlanInput, subscriptionService: SubscriptionService): Promise<ChangePlanResult> {
    const stripe = this.getStripe();

    await this.assertCanManageBilling(
      input.workspaceId,
      input.userId,
      'Permission denied for this workspace. Only the owner can change subscriptions.'
    );

    const plan = await this.planRepo.findById(input.planId);
    if (!plan) {
      throw new BillingError('Plan not found.', 404, 'plan_not_found');
    }
    if (!isPlanOnSale(plan)) {
      throw new BillingError('This plan is not available.', 400, 'plan_unavailable');
    }
    const priceId = plan.stripePriceId;
    if (!priceId) {
      throw new BillingError(`Plan "${plan.name}" does not have a stripePriceId set.`, 400, 'plan_unconfigured');
    }

    const current = await this.subscriptionRepo.findByWorkspaceId(input.workspaceId);
    const liveSub = await this.findLiveSubscription(stripe, current);
    if (!liveSub) {
      return { action: 'checkout', ...(await this.createPlanCheckoutSession(stripe, input, plan, priceId)) };
    }

    // Checkout creates plan subscriptions with one item; anything else was set up by hand.
    if (liveSub.items.data.length !== 1) {
      throw new BillingError('This subscription has more than one item. Contact support to change your plan.', 409, 'multi_item_subscription');
    }
    const item = liveSub.items.data[0];
    const customerId = customerIdOf(liveSub);

    if (item.price?.id === priceId) {
      // Stripe already bills this plan; only our record can be behind.
      await subscriptionService.upgradePlan(input.workspaceId, plan.id, liveSub.id, customerId, providerState(liveSub));
      return { action: 'updated', url: null, planName: plan.name };
    }

    if (!input.confirmed) {
      return {
        action: 'confirm',
        url: null,
        planName: plan.name,
        intervalChange: item.price?.recurring?.interval !== plan.billingInterval,
      };
    }

    const updated = await stripe.subscriptions.update(liveSub.id, {
      items: [{ id: item.id, price: priceId }],
      // Stripe's default, spelled out: credit the unused time on the old price and charge the new
      // one for the rest of the period. Changing between monthly and yearly starts a new period,
      // which Stripe invoices right away.
      proration_behavior: 'create_prorations',
      metadata: { workspace_id: input.workspaceId, plan_id: plan.id },
      expand: ['latest_invoice'],
    });

    if (!isLiveSubscriptionStatus(updated.status)) {
      // The webhook grants the plan once the invoice is paid and the subscription is active again.
      log.warn(
        { workspaceId: input.workspaceId, subscriptionId: updated.id, status: updated.status },
        'Plan change is waiting for payment'
      );
      const invoice = typeof updated.latest_invoice === 'object' ? updated.latest_invoice : null;
      return { action: 'payment_required', url: invoice?.hosted_invoice_url ?? null, planName: plan.name };
    }

    await subscriptionService.upgradePlan(input.workspaceId, plan.id, updated.id, customerId, providerState(updated));
    log.info(
      { workspaceId: input.workspaceId, subscriptionId: updated.id, planId: plan.id },
      'Switched subscription to a new plan'
    );
    return { action: 'updated', url: null, planName: plan.name, previousPlanId: current?.planId ?? null };
  }

  /**
   * The Stripe subscription the workspace pays through, while it still bills (active or trialing).
   * Null when there is none: the plan is then bought through Checkout.
   */
  private async findLiveSubscription(
    stripe: Stripe,
    current: Subscription | null
  ): Promise<Stripe.Subscription | null> {
    const subscriptionId = current?.paymentProviderSubId;
    let stripeSub = isRealStripeId(subscriptionId, 'sub')
      ? await this.retrieveSubscriptionIfExists(stripe, subscriptionId)
      : null;
    if (!stripeSub || stripeSub.status === 'canceled' || stripeSub.status === 'incomplete_expired') {
      // Our record can be behind (a checkout whose webhook hasn't arrived): ask Stripe too.
      stripeSub = await this.findBillingSubscription(stripe, current?.paymentProviderCustId);
    }
    if (!stripeSub) {
      return null;
    }
    if (isLiveSubscriptionStatus(stripeSub.status)) {
      return stripeSub;
    }

    // past_due, unpaid, incomplete or paused: it can still charge the customer, so a second
    // subscription would bill them twice.
    throw new BillingError(
      'Your current subscription has a payment issue. Update your payment method in the billing portal, then change your plan.',
      409,
      'payment_issue'
    );
  }

  /** The customer's plan subscription that still bills, if any. Add-ons aren't plans. */
  private async findBillingSubscription(
    stripe: Stripe,
    customerId: string | null | undefined
  ): Promise<Stripe.Subscription | null> {
    if (!isRealStripeId(customerId, 'cus')) return null;
    try {
      const { data } = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 });
      return (
        data.find(
          (sub) =>
            !isAddon(sub.metadata) &&
            ['active', 'trialing', 'past_due', 'unpaid', 'paused'].includes(sub.status)
        ) ?? null
      );
    } catch (err) {
      if (isResourceMissing(err)) return null;
      throw err;
    }
  }

  /** Null when Stripe has no such subscription (deleted, or from another account or mode). */
  private async retrieveSubscriptionIfExists(
    stripe: Stripe,
    subscriptionId: string
  ): Promise<Stripe.Subscription | null> {
    try {
      return await stripe.subscriptions.retrieve(subscriptionId);
    } catch (err) {
      if (isResourceMissing(err)) {
        return null;
      }
      throw err;
    }
  }

  /**
   * One plan checkout at a time: a second page left open could be paid too, and bill the customer
   * twice. Add-on checkouts stay open. Throws when a plan is being, or has just been, paid for.
   */
  private async closeOpenPlanCheckouts(stripe: Stripe, customerId: string): Promise<void> {
    const paymentUnderWay = () =>
      new BillingError(
        'A payment is already going through. Refresh this page in a minute.',
        409,
        'payment_in_progress'
      );

    const open = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 100 });
    for (const session of open.data) {
      if (isAddon(session.metadata)) continue;
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (err) {
        // Stripe only closes an open checkout: this one was paid, or ran out, since it was listed.
        const { status } = await stripe.checkout.sessions.retrieve(session.id);
        if (status === 'complete') throw paymentUnderWay();
        if (status !== 'expired') throw err;
      }
    }
    // Paid between the check for a live subscription and the list above.
    if (await this.findBillingSubscription(stripe, customerId)) throw paymentUnderWay();
  }

  /** Stripe Checkout for a workspace without a live subscription. Returns the page to send the user to. */
  private async createPlanCheckoutSession(
    stripe: Stripe,
    input: ChangePlanInput,
    plan: Plan,
    priceId: string
  ): Promise<{ url: string | null; livemode: boolean }> {
    // Resolve or create customer in Stripe (with self-healing for mock/invalid IDs)
    const customerId = await this.getOrCreateValidCustomer(
      stripe,
      input.workspaceId,
      input.userId,
      input.userEmail
    );

    // Resolve slug for clean redirect URLs
    let slug = input.workspaceSlug;
    if (!slug && this.workspaceRepo) {
      const ws = await this.workspaceRepo.findById(input.workspaceId);
      slug = ws?.slug;
    }
    const pathSlug = slug || input.workspaceId;

    await this.closeOpenPlanCheckouts(stripe, customerId);

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      // Shows Stripe's "Add promotion code" box: the waitlist email promises FOUNDER50.
      allow_promotion_codes: true,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [
        {
          price: priceId,
          quantity: 1,
        },
      ],
      client_reference_id: input.workspaceId,
      metadata: {
        workspace_id: input.workspaceId,
        workspace_slug: pathSlug,
        plan_id: plan.id,
        user_id: input.userId,
        email: input.userEmail || '',
      },
      subscription_data: {
        metadata: {
          workspace_id: input.workspaceId,
          workspace_slug: pathSlug,
          plan_id: plan.id,
          email: input.userEmail || '',
        },
      },
      success_url: `${input.origin}/${pathSlug}/subscription?billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${input.origin}/${pathSlug}/subscription?billing=cancel`,
    });

    return { url: session.url, livemode: session.livemode };
  }

  /**
   * Creates a Stripe Checkout Session specifically for upgrading Cloudflare R2 storage (+1 TB at $15/mo).
   */
  async createStorageAddonCheckoutSession(
    input: CreateStorageCheckoutSessionInput
  ): Promise<{ url: string | null }> {
    // 1. Verify workspace permission (owner)
    await this.assertCanManageBilling(
      input.workspaceId,
      input.userId,
      'Permission denied for this workspace. Only the owner can upgrade storage.'
    );

    let slug = input.workspaceSlug;
    if (!slug && this.workspaceRepo) {
      const ws = await this.workspaceRepo.findById(input.workspaceId);
      slug = ws?.slug;
    }
    const pathSlug = slug || input.workspaceId;

    const stripe = getStripeClient();
    if (!stripe) {
      throw new BillingError("Stripe is not configured in this environment.", 503, 'stripe_unconfigured');
    }

    const customerId = await this.getOrCreateValidCustomer(
      stripe,
      input.workspaceId,
      input.userId,
      input.userEmail
    );

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: '+1 TB High-Speed Storage Add-on',
              description: '1 TB additional high-speed Cloudflare R2 edge capacity for your CineSpace workspace',
            },
            unit_amount: 1500, // $15.00
            recurring: {
              interval: 'month',
            },
          },
          quantity: 1,
        },
      ],
      client_reference_id: input.workspaceId,
      metadata: {
        workspace_id: input.workspaceId,
        workspace_slug: pathSlug,
        type: 'storage_addon',
        storage_gb_delta: '1024',
        user_id: input.userId,
        email: input.userEmail || '',
      },
      subscription_data: {
        metadata: {
          workspace_id: input.workspaceId,
          workspace_slug: pathSlug,
          type: 'storage_addon',
          storage_gb_delta: '1024',
          email: input.userEmail || '',
        },
      },
      success_url: `${input.origin}/${pathSlug}/storage?billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${input.origin}/${pathSlug}/storage?billing=cancel`,
    });

    return { url: session.url };
  }

  /**
   * Buys Silo storage, or changes how much: `tb` is the new total, billed yearly. The first time
   * goes through Checkout; after that the subscription is changed in place, once confirmed.
   * `minimumTb`: what's archived now, which can't be sold away.
   */
  async setSiloStorage(
    input: CreateStorageCheckoutSessionInput & {
      tb: number;
      /** What the archived projects need. */
      minimumTb: number;
      /** What has been restored this year needs: half of the storage, so it can't be handed back after. */
      restoredTb?: number;
      /** Why nothing more can be bought; lowering and renewing stay possible. */
      refuseMore?: string;
      confirmed?: boolean;
    }
  ): Promise<{ action: 'checkout'; url: string | null } | { action: 'confirm' | 'updated'; url: null; tb: number }> {
    await this.assertCanManageBilling(
      input.workspaceId, input.userId, 'Permission denied for this workspace. Only the owner can change Silo storage.'
    );
    if (!Number.isInteger(input.tb) || input.tb < 1 || input.tb > SILO_MAX_TB) {
      throw new BillingError(`Choose between 1 and ${SILO_MAX_TB} TB.`, 400, 'invalid_silo_tb');
    }
    if (input.tb < input.minimumTb) {
      throw new BillingError(`You have more than ${input.tb} TB in The Silo. Restore or delete projects first.`, 400, 'silo_below_usage');
    }
    const stripe = this.getStripe();
    if (input.refuseMore && !(await this.subscriptionRepo.findByWorkspaceId(input.workspaceId))?.paymentProviderCustId) {
      throw new BillingError(input.refuseMore, 400, 'silo_refused');
    }
    const customer = await this.getOrCreateValidCustomer(stripe, input.workspaceId, input.userId, input.userEmail);
    const existing = (await this.listCustomerSubscriptions(customer)).filter(
      (sub) =>
        sub.metadata?.type === SILO_ADDON &&
        sub.metadata.workspace_id === input.workspaceId &&
        !['canceled', 'incomplete_expired', 'incomplete'].includes(sub.status)
    );
    if (existing.length > 1) throw new BillingError('There is more than one Silo subscription. Contact support to change it.', 409, 'multiple_silo_subscriptions');
    const current = existing[0];
    const currentTb = current?.items.data[0]?.quantity ?? 0;
    if (input.refuseMore && input.tb > currentTb) throw new BillingError(input.refuseMore, 400, 'silo_refused');
    if (current && input.tb < currentTb && input.tb < (input.restoredTb ?? 0)) {
      throw new BillingError(
        `You have used the free restores of ${input.restoredTb} TB this year, so you can't go below ${Math.min(currentTb, input.restoredTb!)} TB yet. You can still cancel.`,
        400,
        'silo_restore_floor'
      );
    }
    if (current) {
      if (!isLiveSubscriptionStatus(current.status)) {
        throw new BillingError('Your Silo storage has a payment issue. Update your payment method in the billing portal first.', 409, 'silo_payment_issue');
      }
      const item = current.items.data[0];
      const ending = Boolean(scheduledCancellation(current));
      if (item.quantity === input.tb && !ending) return { action: 'updated', url: null, tb: input.tb };
      if (!input.confirmed) return { action: 'confirm', url: null, tb: input.tb };
      await stripe.subscriptions.update(current.id, {
        items: [{ id: item.id, quantity: input.tb }],
        proration_behavior: input.tb > (item.quantity ?? 1) ? 'always_invoice' : 'create_prorations',
        // More storage is given once it's paid for.
        ...(input.tb > (item.quantity ?? 1) ? { payment_behavior: 'error_if_incomplete' as const } : {}),
        // Buying again means keeping it. Lowering doesn't: it may still end as asked.
        ...(ending && input.tb >= currentTb ? keepSubscription(current) : {}),
      });
      await this.applyAddon(current.id);
      return { action: 'updated', url: null, tb: input.tb };
    }

    // One checkout at a time: a second page left open could be paid too.
    const open = await stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 });
    for (const session of open.data) {
      if (session.metadata?.type === SILO_ADDON) await stripe.checkout.sessions.expire(session.id);
    }
    const slug = input.workspaceSlug || (await this.workspaceRepo?.findById(input.workspaceId))?.slug || input.workspaceId;
    const metadata = { workspace_id: input.workspaceId, workspace_slug: slug, type: SILO_ADDON, email: input.userEmail || '' };
    const session = await stripe.checkout.sessions.create({
      customer,
      mode: 'subscription',
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: { name: 'The Silo (1 TB)', description: 'Long-term archive storage for finished projects' },
            unit_amount: SILO_PRICE_CENTS,
            recurring: { interval: 'year' },
          },
          quantity: input.tb,
        },
      ],
      client_reference_id: input.workspaceId,
      metadata: { ...metadata, user_id: input.userId },
      subscription_data: { metadata },
      success_url: `${input.origin}/${slug}/storage/silo?billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${input.origin}/${slug}/storage/silo`,
    });
    return { action: 'checkout', url: session.url };
  }

  /**
   * Ends the Silo add-on with its paid year, or takes that back. Owners only, on any plan. While a
   * payment is failing, the year isn't paid: cancelling ends it now, and Stripe stops collecting it.
   */
  async setSiloCancellation(input: {
    workspaceId: string;
    userId: string;
    subscriptionId: string;
    cancel: boolean;
  }): Promise<{ endsAt: string | null }> {
    await this.assertCanManageBilling(
      input.workspaceId, input.userId, 'Permission denied for this workspace. Only the owner can change Silo storage.'
    );
    const stripe = this.getStripe();
    const current = await this.retrieveSubscriptionIfExists(stripe, input.subscriptionId);
    if (!current || current.metadata?.type !== SILO_ADDON || current.metadata.workspace_id !== input.workspaceId) {
      throw new BillingError("We couldn't find your Silo subscription.", 404, 'silo_not_found');
    }
    if (['canceled', 'incomplete_expired'].includes(current.status)) {
      // Our record was behind.
      await this.applyAddon(current.id);
      throw new BillingError('Your Silo storage has already ended.', 409, 'silo_ended');
    }
    let endsAt: string | null = null;
    if (!isLiveSubscriptionStatus(current.status)) {
      if (!input.cancel) throw new BillingError('Your Silo storage has a payment issue. Update your payment method first.', 409, 'silo_payment_issue');
      await stripe.subscriptions.cancel(current.id);
      endsAt = new Date().toISOString();
    } else if (input.cancel) {
      endsAt = scheduledCancellation(current);
      if (!endsAt) {
        await stripe.subscriptions.update(current.id, { cancel_at_period_end: true });
        endsAt = providerState(current).currentPeriodEnd;
      }
    } else if (scheduledCancellation(current)) {
      await stripe.subscriptions.update(current.id, keepSubscription(current));
    }
    await this.applyAddon(current.id);
    return { endsAt };
  }

  /**
   * Synchronizes a completed Stripe Checkout Session back into Supabase when the
   * user lands on the success URL (before or instead of the webhook).
   *
   * The success URL can be reloaded or replayed at any time, so each session is
   * applied at most once (recorded in `processed_billing_events`) and only while
   * its Stripe subscription is still active or trialing.
   */
  async syncCheckoutSession(
    sessionId: string,
    subscriptionService: SubscriptionService
  ): Promise<{ success: boolean; planName?: string; workspaceId?: string; purchase?: MetaPurchase | null }> {
    const stripe = this.getStripe();

    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId, {
        expand: ['subscription', 'line_items'],
      });

      if (session.status !== 'complete' && session.payment_status !== 'paid') {
        return { success: false };
      }

      const workspaceId = session.client_reference_id || session.metadata?.workspace_id;
      const stripeSubId =
        typeof session.subscription === 'string'
          ? session.subscription
          : session.subscription?.id;
      const customerId =
        typeof session.customer === 'string' ? session.customer : session.customer?.id;

      if (!workspaceId || !stripeSubId) {
        return { success: false };
      }

      // Never grant anything for a subscription that has since been cancelled or lapsed.
      const subscriptionStatus =
        typeof session.subscription === 'object' && session.subscription
          ? session.subscription.status
          : (await stripe.subscriptions.retrieve(stripeSubId)).status;
      if (!['active', 'trialing'].includes(subscriptionStatus)) {
        log.warn({ sessionId, workspaceId, subscriptionStatus }, 'Skipping checkout sync for inactive subscription');
        return { success: false };
      }

      if (!this.billingEventRepo) {
        log.error({ sessionId }, 'Billing event ledger unavailable; refusing to apply checkout session');
        return { success: false };
      }

      // Check if session is for +1 TB Storage Add-on
      if (isAddon(session.metadata)) {
        // The webhook does the same: this only makes it visible sooner.
        const result = await this.applyAddon(stripeSubId);
        return result.applied ? { success: true, planName: addonName(session.metadata)! } : { success: false };
      }

      const planSub = await this.retrieveSubscription(stripeSubId);
      const targetPlan = await this.resolvePlanForSubscription(planSub, null, session.metadata?.plan_id);
      if (!targetPlan) {
        return { success: false };
      }

      const applied = {
        success: true,
        planName: targetPlan.name,
        workspaceId,
        purchase: metaPurchaseFor(session, targetPlan),
      };
      const isFirstApplication = await this.billingEventRepo.claim(
        session.id,
        workspaceId,
        'checkout.subscription'
      );
      if (!isFirstApplication) {
        return applied;
      }

      // Replayed much later, this URL must not replace the subscription the workspace pays through
      // now. Invoices are recorded by the webhook, from Stripe's invoice.
      try {
        const current = await this.subscriptionRepo.findByWorkspaceId(workspaceId);
        if (this.paysThroughAnother(current, stripeSubId)) {
          return { success: false };
        }
        await subscriptionService.upgradePlan(
          workspaceId,
          targetPlan.id,
          stripeSubId,
          customerId || undefined,
          providerState(planSub)
        );
      } catch (applyErr) {
        await this.billingEventRepo.release(session.id).catch(() => undefined);
        throw applyErr;
      }

      log.info({ sessionId, workspaceId, planName: targetPlan.name }, 'Successfully synchronized session for workspace');
      return applied;
    } catch (err: any) {
      log.warn({ err, sessionId }, 'Failed to sync checkout session');
      return { success: false };
    }
  }

  /**
   * Creates a Stripe Customer Billing Portal Session.
   */
  async createBillingPortalSession(input: CreatePortalSessionInput): Promise<{ url: string }> {
    const stripe = this.getStripe();

    // The portal can cancel plans and change cards, so only owners of this
    // workspace may open it. The subscription lookup below bypasses RLS.
    await this.assertCanManageBilling(input.workspaceId, input.userId);

    const subscription = await this.subscriptionRepo.findByWorkspaceId(input.workspaceId);
    let customerId = subscription?.paymentProviderCustId;

    if (!customerId || customerId.startsWith('cus_test_mock') || customerId.startsWith('cus_mock')) {
      throw new BillingError('No active Stripe billing history found for this workspace. Please upgrade to a paid plan first.', 400, 'no_billing_history');
    }

    try {
      const existingCustomer = await stripe.customers.retrieve(customerId);
      if (existingCustomer.deleted) {
        throw new BillingError('Stripe billing customer was removed. Please subscribe to a plan to start billing history.', 400, 'customer_deleted');
      }
    } catch (err: any) {
      if (err instanceof BillingError) throw err;
      throw new BillingError('Stripe billing profile could not be verified. Please subscribe to a plan to start your billing history.', 400, 'customer_unverified');
    }

    let slug = input.workspaceSlug;
    if (!slug && this.workspaceRepo) {
      const ws = await this.workspaceRepo.findById(input.workspaceId);
      slug = ws?.slug;
    }
    const pathSlug = slug || input.workspaceId;

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: `${input.origin}/${pathSlug}/subscription`,
    });

    return { url: portalSession.url };
  }

  /**
   * Creates a counterpart Stripe Product and Price in the Stripe Dashboard.
   */
  async createStripeProductAndPrice(params: {
    name: string;
    priceCents: number;
    currency?: string;
    billingInterval?: 'month' | 'year';
  }): Promise<{ stripePriceId: string | null; stripeProductId: string | null }> {
    return createStripeProductAndPrice(
      params.name,
      params.priceCents,
      params.currency || 'USD',
      params.billingInterval || 'month'
    );
  }

  /**
   * A new Stripe price on the old price's product, for a plan whose price changed. The old price
   * is deactivated; its subscribers keep paying it.
   */
  async replaceStripePrice(params: {
    oldStripePriceId: string;
    priceCents: number;
    currency?: string;
    billingInterval?: 'month' | 'year';
  }): Promise<string> {
    return replaceStripePrice(
      params.oldStripePriceId,
      params.priceCents,
      params.currency || 'USD',
      params.billingInterval || 'month'
    );
  }

  /** Renames a price's Stripe product; false when Stripe couldn't be updated. */
  async renameStripeProduct(stripePriceId: string, name: string): Promise<boolean> {
    return renameStripeProduct(stripePriceId, name);
  }

  /**
   * Archives a Stripe Price and Product.
   */
  async archiveStripeProductAndPrice(stripePriceId?: string | null): Promise<void> {
    return archiveStripeProductAndPrice(stripePriceId);
  }

  /**
   * Verifies and constructs a Stripe webhook event from raw payload and headers.
   */
  constructWebhookEvent(body: string, signature: string, webhookSecret: string): Stripe.Event {
    const stripe = this.getStripe();
    return stripe.webhooks.constructEvent(body, signature, webhookSecret);
  }

  /**
   * Retrieves a Stripe subscription object by ID.
   */
  async retrieveSubscription(subscriptionId: string): Promise<Stripe.Subscription> {
    const stripe = this.getStripe();
    return stripe.subscriptions.retrieve(subscriptionId);
  }

  /** Every subscription of a customer, whatever its status. */
  private async listCustomerSubscriptions(customerId: string): Promise<Stripe.Subscription[]> {
    const all: Stripe.Subscription[] = [];
    let starting_after: string | undefined;
    do {
      const page = await this.getStripe().subscriptions.list({
        customer: customerId,
        status: 'all',
        limit: 100,
        ...(starting_after ? { starting_after } : {}),
      });
      all.push(...page.data);
      starting_after = page.has_more ? page.data.at(-1)?.id : undefined;
    } while (starting_after);
    return all;
  }

  /**
   * Ends everything the workspace pays for, add-ons included, and closes checkouts still open.
   * Throws when Stripe can't confirm it: the caller must not go on deleting.
   */
  async cancelAllForWorkspace(workspaceId: string): Promise<{ cancelled: number }> {
    const customerId = (await this.subscriptionRepo.findByWorkspaceId(workspaceId))?.paymentProviderCustId;
    if (!isRealStripeId(customerId, 'cus')) return { cancelled: 0 };
    const stripe = this.getStripe();
    let cancelled = 0;
    try {
      const open = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 100 });
      for (const session of open.data) await stripe.checkout.sessions.expire(session.id);
      for (const sub of await this.listCustomerSubscriptions(customerId)) {
        if (sub.status === 'canceled' || sub.status === 'incomplete_expired') continue;
        await stripe.subscriptions.cancel(sub.id);
        cancelled += 1;
      }
    } catch (err) {
      // A customer Stripe doesn't know can't be billed.
      if (!isResourceMissing(err)) throw err;
    }
    return { cancelled };
  }

  /** Subscriptions as Stripe has them, for the nightly comparison. */
  async listLiveSubscriptions(): Promise<Stripe.Subscription[]> {
    const all: Stripe.Subscription[] = [];
    for (const status of ['active', 'trialing', 'past_due', 'unpaid'] as const) {
      let starting_after: string | undefined;
      do {
        const page = await this.getStripe().subscriptions.list({
          status,
          limit: 100,
          ...(starting_after ? { starting_after } : {}),
        });
        all.push(...page.data);
        starting_after = page.has_more ? page.data.at(-1)?.id : undefined;
      } while (starting_after);
    }
    return all;
  }

  async getBillingDetails(subscriptionId: string): Promise<BillingDetails | null> {
    if (!isRealStripeId(subscriptionId, 'sub')) return null;
    const sub = await this.getStripe().subscriptions.retrieve(subscriptionId, {
      expand: ['latest_invoice', 'default_payment_method', 'customer.invoice_settings.default_payment_method'],
    });
    const invoice = typeof sub.latest_invoice === 'object' ? sub.latest_invoice : null;
    const customer = typeof sub.customer === 'object' && !sub.customer.deleted ? (sub.customer as Stripe.Customer) : null;
    const method = [sub.default_payment_method, customer?.invoice_settings?.default_payment_method].find(
      (m): m is Stripe.PaymentMethod => typeof m === 'object' && m !== null
    );
    const price = sub.items.data[0]?.price;
    return {
      amountCents: invoice?.amount_due ?? null,
      currency: (invoice?.currency ?? price?.currency ?? null)?.toUpperCase() ?? null,
      nextAttempt: isoDate(invoice?.next_payment_attempt),
      renewalCents: price?.unit_amount ?? null,
      cardLast4: method?.card?.last4 ?? null,
      cancelAt: scheduledCancellation(sub),
    };
  }

  /**
   * Applies `customer.subscription.created` and `.updated` to the workspace's plan.
   *
   * Stripe delivers events late, retried and out of order, so this reads the subscription as it is
   * now instead of trusting the event's copy. It only follows the subscription the workspace pays
   * through: one that a later checkout replaced, or the storage add-on, must not move the plan.
   */
  async applySubscriptionUpdate(
    eventSub: Stripe.Subscription,
    subscriptionService: SubscriptionService
  ): Promise<SubscriptionEventResult> {
    if (isAddon(eventSub.metadata)) {
      return this.applyAddon(eventSub.id);
    }

    const { workspaceId, current } = await this.findWorkspaceForSubscription(eventSub);
    if (!workspaceId) {
      return { applied: false, reason: 'unknown_workspace' };
    }
    if (this.paysThroughAnother(current, eventSub.id)) {
      return { applied: false, workspaceId, reason: 'not_current' };
    }

    const stripeSub = await this.retrieveSubscriptionIfExists(this.getStripe(), eventSub.id);
    if (stripeSub && isLiveSubscriptionStatus(stripeSub.status)) {
      const plan = await this.resolvePlanForSubscription(stripeSub, current);
      if (!plan) {
        return { applied: false, workspaceId, reason: 'unknown_plan' };
      }
      await subscriptionService.upgradePlan(
        workspaceId, plan.id, stripeSub.id, customerIdOf(stripeSub), providerState(stripeSub)
      );
      return {
        applied: true,
        workspaceId,
        plan,
        subscriptionId: stripeSub.id,
        previousPlanId: current?.planId ?? null,
        cancelAt: scheduledCancellation(stripeSub),
      };
    }

    // Not live: it never grants anything, and only takes something away when it's the subscription
    // the workspace pays through.
    if (stripeSub && current?.paymentProviderSubId === stripeSub.id) {
      if (stripeSub.status === 'past_due') {
        // A lapsed plan doesn't come back through an event about a failed payment.
        if (current.status !== 'canceled') await subscriptionService.markPastDue(workspaceId);
      } else if (stripeSub.status !== 'incomplete') {
        // unpaid, canceled, incomplete_expired, paused
        await subscriptionService.cancelSubscription(workspaceId);
      }
    }
    return { applied: false, workspaceId, reason: 'inactive' };
  }

  /**
   * Records an add-on subscription as Stripe has it now. Reading Stripe each time makes repeated and
   * late events harmless. The workspace comes from metadata only our server writes.
   */
  private async applyAddon(subscriptionId: string): Promise<SubscriptionEventResult> {
    const stripeSub = await this.retrieveSubscriptionIfExists(this.getStripe(), subscriptionId);
    const workspaceId = stripeSub?.metadata?.workspace_id;
    if (!stripeSub || !workspaceId || !isAddon(stripeSub.metadata)) {
      return { applied: false, reason: 'unknown_workspace' };
    }
    const isSilo = stripeSub.metadata.type === SILO_ADDON;
    const unitGb = Math.max(0, parseInt(stripeSub.metadata.storage_gb_delta ?? '', 10) || 0);
    const quantity = stripeSub.items.data[0]?.quantity ?? 1;
    const saved = await this.addonRepo?.save({
      stripeSubscriptionId: stripeSub.id,
      workspaceId,
      kind: isSilo ? 'silo' : 'storage',
      storageGb: isSilo ? 0 : unitGb * quantity,
      siloTb: isSilo ? quantity : 0,
      status: stripeSub.status,
      currentPeriodEnd: providerState(stripeSub).currentPeriodEnd,
      cancelAt: scheduledCancellation(stripeSub),
    });
    if (!saved) log.error({ workspaceId, subscriptionId }, 'An add-on could not be recorded: workspace_addons is missing');
    return { applied: Boolean(saved), workspaceId, reason: saved ? undefined : 'storage_addon' };
  }

  /** The workspace already pays (or is being retried) through a different Stripe subscription. */
  private paysThroughAnother(current: Subscription | null, subscriptionId: string): boolean {
    return Boolean(
      current &&
        (isLiveSubscriptionStatus(current.status) || current.status === 'past_due') &&
        isRealStripeId(current.paymentProviderSubId, 'sub') &&
        current.paymentProviderSubId !== subscriptionId
    );
  }

  /**
   * Applies `checkout.session.completed` for a plan: the one event that may replace the
   * subscription the workspace pays through. Applied once per session, so a redelivery can't move
   * the workspace back.
   */
  async applyCompletedCheckout(
    session: Stripe.Checkout.Session,
    subscriptionService: SubscriptionService
  ): Promise<SubscriptionEventResult> {
    const workspaceId = session.client_reference_id || session.metadata?.workspace_id;
    const subscriptionId = typeof session.subscription === 'string' ? session.subscription : session.subscription?.id;
    if (!workspaceId || !subscriptionId) return { applied: false, reason: 'unknown_workspace' };
    if (isAddon(session.metadata)) return this.applyAddon(subscriptionId);

    const stripeSub = await this.retrieveSubscriptionIfExists(this.getStripe(), subscriptionId);
    if (!stripeSub || !isLiveSubscriptionStatus(stripeSub.status)) {
      return { applied: false, workspaceId, reason: 'inactive' };
    }
    const plan = await this.resolvePlanForSubscription(stripeSub, null, session.metadata?.plan_id);
    if (!plan) return { applied: false, workspaceId, reason: 'unknown_plan' };

    if (!this.billingEventRepo) throw new Error('Billing event ledger unavailable');
    const claimId = `webhook:${session.id}`;
    if (!(await this.billingEventRepo.claim(claimId, workspaceId, 'checkout.webhook'))) {
      return { applied: false, workspaceId, reason: 'duplicate' };
    }
    try {
      const current = await this.subscriptionRepo.findByWorkspaceId(workspaceId);
      if (this.paysThroughAnother(current, subscriptionId)) {
        log.error(
          { workspaceId, replaced: current?.paymentProviderSubId, subscriptionId },
          'A second plan subscription was bought; the first one may still be billing'
        );
      }
      await subscriptionService.upgradePlan(
        workspaceId, plan.id, stripeSub.id, customerIdOf(stripeSub), providerState(stripeSub)
      );
    } catch (err) {
      await this.billingEventRepo.release(claimId).catch(() => undefined);
      throw err;
    }
    return { applied: true, workspaceId, plan };
  }

  /** Runs `record` once per paid Stripe invoice, however often Stripe delivers it. */
  async oncePerInvoice(invoiceId: string, workspaceId: string, record: () => Promise<void>): Promise<boolean> {
    if (!this.billingEventRepo) throw new Error('Billing event ledger unavailable');
    const claimId = `invoice:${invoiceId}`;
    if (!(await this.billingEventRepo.claim(claimId, workspaceId, 'invoice.paid'))) return false;
    try {
      await record();
      return true;
    } catch (err) {
      await this.billingEventRepo.release(claimId).catch(() => undefined);
      throw err;
    }
  }

  /**
   * Applies `customer.subscription.deleted`. The workspace loses its plan only when the deleted
   * subscription is the one it pays through, not a replaced one or the storage add-on.
   */
  async applySubscriptionDeleted(
    eventSub: Stripe.Subscription,
    subscriptionService: SubscriptionService
  ): Promise<SubscriptionEventResult> {
    if (isAddon(eventSub.metadata)) {
      return this.applyAddon(eventSub.id);
    }

    const { workspaceId, current } = await this.findWorkspaceForSubscription(eventSub);
    if (!workspaceId || !current) {
      return { applied: false, reason: 'unknown_workspace' };
    }
    if (current.paymentProviderSubId !== eventSub.id) {
      return { applied: false, workspaceId, reason: 'not_current' };
    }

    await subscriptionService.cancelSubscription(workspaceId);
    return { applied: true, workspaceId };
  }

  /**
   * The workspace a Stripe subscription belongs to, and that workspace's subscription record.
   * Our server sets `metadata.workspace_id` on every subscription it creates; others are matched
   * by subscription id. A customer id can match an old subscription, so it is not used.
   */
  private async findWorkspaceForSubscription(
    stripeSub: Stripe.Subscription
  ): Promise<{ workspaceId?: string; current: Subscription | null }> {
    const workspaceId = stripeSub.metadata?.workspace_id;
    if (workspaceId) {
      return { workspaceId, current: await this.subscriptionRepo.findByWorkspaceId(workspaceId) };
    }

    if (typeof this.subscriptionRepo.findByProviderSubId === 'function') {
      const current = await this.subscriptionRepo.findByProviderSubId(stripeSub.id);
      return { workspaceId: current?.workspaceId, current };
    }

    const all = await this.subscriptionRepo.listAllSubscriptions();
    const current = all.find((s) => s.paymentProviderSubId === stripeSub.id) ?? null;
    return { workspaceId: current?.workspaceId, current };
  }

  /**
   * The plan a subscription bills. The price decides, because `metadata.plan_id` goes stale when
   * the price is changed in Stripe. The metadata only picks between plans that share a price, or
   * names the plan when the plan's price has since been replaced.
   */
  private async resolvePlanForSubscription(
    stripeSub: Stripe.Subscription,
    current: Subscription | null,
    fallbackPlanId?: string
  ): Promise<Plan | null> {
    const priceIds = stripeSub.items.data.map((item) => item.price?.id).filter(Boolean);
    const metadataPlanId = stripeSub.metadata?.plan_id || fallbackPlanId;
    const metadataPlan = metadataPlanId ? await this.planRepo.findById(metadataPlanId) : null;
    if (metadataPlan?.stripePriceId && priceIds.includes(metadataPlan.stripePriceId)) {
      return metadataPlan;
    }

    const plans = await this.planRepo.listAllPlans();
    const byPrice = plans.find((p) => p.stripePriceId && priceIds.includes(p.stripePriceId));
    if (byPrice) return byPrice;

    // A replaced price. What we last recorded for this subscription is newer than its metadata.
    const recorded = current?.paymentProviderSubId === stripeSub.id ? plans.find((p) => p.id === current.planId) : null;
    return recorded ?? metadataPlan;
  }
}
