import type { SupabaseClient } from '@supabase/supabase-js';
import { graceEnd, PAYMENT_GRACE_DAYS, type Subscription } from '@/core/entities/subscription';
import type { Plan } from '@/core/entities/plan';
import type { IPlanRepository } from '@/core/repositories/plan.repository';
import type { ISubscriptionRepository } from '@/core/repositories/subscription.repository';
import type { IWorkspaceRepository } from '@/core/repositories/workspace.repository';
import type { EmailValues } from '@/core/notifications/render-email';
import type { LibraryEmailId } from '@/core/notifications/email-library';
import { formatStorage } from '@/lib/billing/plan-copy';
import { isUnknownTable } from '@/lib/db-errors';
import { createScopedLogger } from '@/lib/logger';
import type { MemberService } from './member.service';
import type { NotificationService } from './notification.service';
import type { StripeService, SubscriptionEventResult } from './stripe.service';

const log = createScopedLogger({ service: 'BillingLifecycleService' });
const DAY = 24 * 60 * 60 * 1000;
export const SEAT_GRACE_DAYS = 14;

const DATE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', dateStyle: 'long' });
const day = (value: Date | string) => DATE.format(new Date(value));
const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

export interface BillingRunResult {
  sent: number;
  failed: number;
  seats: number;
}

export interface BillingLifecycleDeps {
  /** Service role. */
  supabase: SupabaseClient;
  subscriptions: ISubscriptionRepository;
  plans: IPlanRepository;
  workspaces: IWorkspaceRepository;
  members: Pick<MemberService, 'listNotificationRecipients'>;
  notifications: Pick<NotificationService, 'sendFromPedro'>;
  stripe: Pick<StripeService, 'getBillingDetails'>;
}

/**
 * What happens around a subscription after it's bought: the billing emails of the library (20 to
 * 24), each sent once to the owners, and the seats of workspaces that moved to a smaller plan.
 * Runs with service-role services only.
 */
export class BillingLifecycleService {
  constructor(private readonly deps: BillingLifecycleDeps) {}

  /** The scheduled part. Every step stands alone: one failing email doesn't stop the others. */
  async run(origin: string, now: Date = new Date()): Promise<BillingRunResult> {
    const result: BillingRunResult = { sent: 0, failed: 0, seats: 0 };
    const count = async (send: Promise<boolean>) => {
      try {
        if (await send) result.sent += 1;
      } catch (err) {
        result.failed += 1;
        log.error({ err }, 'A billing email failed');
      }
    };

    const [subscriptions, plans] = await Promise.all([
      this.deps.subscriptions.listAllSubscriptions(),
      this.deps.plans.listAllPlans(),
    ]);
    for (const sub of subscriptions) {
      const plan = plans.find((p) => p.id === sub.planId);
      if (!plan || !sub.paymentProviderSubId) continue;
      const end = sub.status === 'past_due' || sub.status === 'canceled' ? graceEnd(sub) : null;
      if (end) {
        await count(this.failedPayment(sub, plan, end, origin, now));
      } else if (sub.status === 'active' && plan.billingInterval === 'year' && sub.currentPeriodEnd) {
        const left = new Date(sub.currentPeriodEnd).getTime() - now.getTime();
        if (left > 0 && left <= 7 * DAY) await count(this.yearlyRenewal(sub, plan, origin));
      }
    }

    result.seats = await this.applySeats(origin, now, count);
    return result;
  }

  private async failedPayment(sub: Subscription, plan: Plan, end: Date, origin: string, now: Date): Promise<boolean> {
    const key = `${sub.paymentProviderSubId}:${end.toISOString()}`;
    const billing_link = await this.link(sub.workspaceId, origin, 'subscription');
    const left = end.getTime() - now.getTime();

    // The end is announced for three days only: a late first run mustn't write about old failures.
    if (left <= 0) {
      if (left < -3 * DAY) return false;
      return this.once(sub.workspaceId, 'plan-cancelled', key, { plan_name: plan.name, access_end_date: day(end) });
    }
    if (left <= 3 * DAY) {
      return this.once(sub.workspaceId, 'payment-failed-final', key, { downgrade_date: day(end), billing_link });
    }
    if (left > PAYMENT_GRACE_DAYS * DAY) return false;
    return this.once(sub.workspaceId, 'payment-failed', key, async () => {
      const details = await this.deps.stripe.getBillingDetails(sub.paymentProviderSubId!).catch(() => null);
      return {
        plan_name: plan.name,
        amount: money(details?.amountCents ?? plan.priceCents, details?.currency ?? plan.currency),
        retry_date: details?.nextAttempt ? day(details.nextAttempt) : '',
        no_retry: details?.nextAttempt ? '' : 'yes',
        billing_link,
      };
    });
  }

  private async yearlyRenewal(sub: Subscription, plan: Plan, origin: string): Promise<boolean> {
    const details = await this.deps.stripe.getBillingDetails(sub.paymentProviderSubId!);
    if (!details || details.cancelAt) return false;
    return this.once(sub.workspaceId, 'yearly-renewal', `${sub.paymentProviderSubId}:${sub.currentPeriodEnd}`, {
      plan_name: plan.name,
      renewal_date: day(sub.currentPeriodEnd!),
      amount: money(details.renewalCents ?? plan.priceCents, details.currency ?? plan.currency),
      card_last4: details.cardLast4 ?? '',
      no_card: details.cardLast4 ? '' : 'yes',
      billing_link: await this.link(sub.workspaceId, origin, 'subscription'),
    });
  }

  private async applySeats(
    origin: string,
    now: Date,
    count: (send: Promise<boolean>) => Promise<void>
  ): Promise<number> {
    const { data, error } = await this.deps.supabase.rpc('apply_seat_limits', { p_now: now.toISOString() });
    if (error) {
      // Not installed yet (20261207120000_billing_lifecycle.sql).
      if (error.code === 'PGRST202' || error.code === '42883') return 0;
      throw new Error(`Couldn't apply seat limits: ${error.message}`);
    }
    const changes = (data ?? []) as { workspace_id: string; change: string; seats: number; members: number; since: string }[];
    for (const row of changes) {
      log.info({ workspaceId: row.workspace_id, change: row.change }, 'Seats changed');
      if (row.change !== 'over') continue;
      await count(
        this.once(row.workspace_id, 'seats-over', row.since, async () => ({
          studio_name: (await this.deps.workspaces.findById(row.workspace_id))?.brandName ?? 'Your studio',
          seats: row.seats,
          members: row.members,
          deadline: day(new Date(new Date(row.since).getTime() + SEAT_GRACE_DAYS * DAY)),
          members_link: await this.link(row.workspace_id, origin, 'members'),
        }))
      );
    }
    return changes.length;
  }

  /** After a subscription event: a plan change, or a cancellation the customer chose. Never throws. */
  async afterSubscriptionEvent(result: SubscriptionEventResult, origin: string | null, eventKey: string): Promise<void> {
    if (!result.applied || !result.workspaceId || !result.plan || !origin) return;
    try {
      if (result.cancelAt) {
        await this.once(result.workspaceId, 'plan-cancelled', `${result.subscriptionId}:${result.cancelAt}`, {
          plan_name: result.plan.name,
          access_end_date: day(result.cancelAt),
        });
      }
      await this.planChanged(result.workspaceId, result.previousPlanId, result.plan, origin, eventKey);
    } catch (err) {
      log.error({ err, workspaceId: result.workspaceId }, 'A billing email failed');
    }
  }

  /** Email 23, between paid plans only. `key` identifies the change. */
  async planChanged(
    workspaceId: string,
    previousPlanId: string | null | undefined,
    plan: Plan,
    origin: string,
    key: string
  ): Promise<void> {
    if (!previousPlanId || previousPlanId === plan.id) return;
    const previous = await this.deps.plans.findById(previousPlanId);
    if (!previous || previous.priceCents <= 0 || plan.priceCents <= 0) return;
    await this.once(workspaceId, 'plan-changed', key, async () => ({
      old_plan_name: previous.name,
      new_plan_name: plan.name,
      price: money(plan.priceCents, plan.currency),
      billing_period: plan.billingInterval === 'year' ? 'year' : 'month',
      plan_storage: formatStorage(Number(plan.features?.storage_gb ?? 0)),
      effective_date: day(new Date()),
      billing_link: await this.link(workspaceId, origin, 'subscription'),
    }));
  }

  private async link(workspaceId: string, origin: string, page: string): Promise<string> {
    const workspace = await this.deps.workspaces.findById(workspaceId);
    return `${origin.replace(/\/+$/, '')}/${workspace?.slug ?? ''}/${page}`;
  }

  /** Sends to the owners, once per (workspace, kind, key). A failed send may be tried again. */
  private async once(
    workspaceId: string,
    kind: LibraryEmailId,
    key: string,
    values: EmailValues | (() => Promise<EmailValues>)
  ): Promise<boolean> {
    const table = () => this.deps.supabase.from('billing_emails');
    const { error } = await table().insert({ workspace_id: workspaceId, kind, key });
    if (error) {
      // Sent already, or the table isn't there yet: without it, nothing would stop repeats.
      if (error.code === '23505' || isUnknownTable(error)) return false;
      throw new Error(`Couldn't record a billing email: ${error.message}`);
    }
    const release = async () => {
      await table().delete().eq('workspace_id', workspaceId).eq('kind', kind).eq('key', key);
    };
    let delivered = 0;
    try {
      const recipients = await this.deps.members.listNotificationRecipients(workspaceId, ['owner']);
      const filled = typeof values === 'function' ? await values() : values;
      for (const to of recipients) {
        const sent = await this.deps.notifications.sendFromPedro({
          emailId: kind,
          to: to.email,
          values: { ...filled, first_name: to.firstName || 'there' },
          workspaceId,
        });
        if (sent.success) delivered += 1;
      }
    } catch (err) {
      if (delivered === 0) await release();
      throw err;
    }
    if (delivered === 0) await release();
    return delivered > 0;
  }
}
