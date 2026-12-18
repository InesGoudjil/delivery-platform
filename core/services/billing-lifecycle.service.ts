import type { SupabaseClient } from '@supabase/supabase-js';
import { graceEnd, PAYMENT_GRACE_DAYS, type Subscription } from '@/core/entities/subscription';
import type { Plan } from '@/core/entities/plan';
import type { IPlanRepository } from '@/core/repositories/plan.repository';
import type { ISubscriptionRepository } from '@/core/repositories/subscription.repository';
import type { IWorkspaceRepository } from '@/core/repositories/workspace.repository';
import type { EmailValues } from '@/core/notifications/render-email';
import type { LibraryEmailId } from '@/core/notifications/email-library';
import { formatStorage, SILO_PRICE_CENTS } from '@/lib/billing/plan-copy';
import { formatBytes } from '@/lib/silo/copy';
import { env } from '@/lib/env';
import { isUnknownTable } from '@/lib/db-errors';
import { createScopedLogger } from '@/lib/logger';
import { HEARTBEAT_JOBS, type ISystemHeartbeatRepository } from '@/core/repositories/system-heartbeat.repository';
import type { SiloCheckStatus } from '@/core/repositories/silo.repository';
import type { MemberService } from './member.service';
import type { NotificationService } from './notification.service';
import type { StripeService, SubscriptionEventResult } from './stripe.service';

const log = createScopedLogger({ service: 'BillingLifecycleService' });
const DAY = 24 * 60 * 60 * 1000;
export const SEAT_GRACE_DAYS = 14;
/** After Silo storage ends, its projects can still be restored this long (silo_usage in SQL). */
export const SILO_GRACE_DAYS = 90;
/** The Silo's worker runs every minute. Longer than this without one, it has stopped. */
export const SILO_WORKER_QUIET_MS = 30 * 60 * 1000;

const DATE = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', dateStyle: 'long' });
const day = (value: Date | string) => DATE.format(new Date(value));
const money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

export interface BillingRunResult {
  sent: number;
  failed: number;
  seats: number;
}

interface SiloAddonRow {
  stripe_subscription_id: string;
  workspace_id: string;
  silo_tb: number;
  status: string;
  current_period_end: string | null;
  cancel_at: string | null;
  past_due_at: string | null;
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

    for (const row of await this.siloAddons(now)) await count(this.siloAddon(row, origin, now));
    for (const row of await this.siloLapsed()) await count(this.siloLapse(row, origin, now));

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

  /** Paid Silo add-ons with something to say: a failed payment, a cancellation or a renewal close by. */
  private async siloAddons(now: Date): Promise<SiloAddonRow[]> {
    const { data, error } = await this.deps.supabase
      .from('workspace_addons')
      .select('stripe_subscription_id, workspace_id, silo_tb, status, current_period_end, cancel_at, past_due_at')
      .eq('kind', 'silo')
      .in('status', ['active', 'trialing', 'past_due'])
      .or(`past_due_at.not.is.null,cancel_at.not.is.null,current_period_end.lte.${new Date(now.getTime() + 7 * DAY).toISOString()}`);
    if (error) {
      // Not installed yet (20261212120000_silo_billing.sql). It mustn't hold back the other emails.
      if (!isUnknownTable(error) && error.code !== '42703') log.error({ err: error }, "Couldn't list Silo add-ons");
      return [];
    }
    return (data ?? []) as SiloAddonRow[];
  }

  private async siloAddon(row: SiloAddonRow, origin: string, now: Date): Promise<boolean> {
    const id = row.stripe_subscription_id;
    const silo_link = await this.link(row.workspace_id, origin, 'storage/silo');
    const until = (value: string) => new Date(value).getTime() - now.getTime();

    if (row.past_due_at) {
      return this.once(row.workspace_id, 'silo-payment-failed', `${id}:${row.past_due_at}`, async () => {
        const details = await this.deps.stripe.getBillingDetails(id).catch(() => null);
        return { silo_tb: row.silo_tb, retry_date: details?.nextAttempt ? day(details.nextAttempt) : '', silo_link };
      });
    }
    if (row.cancel_at) {
      if (until(row.cancel_at) <= 0) return false;
      return this.once(row.workspace_id, 'silo-cancelled', `${id}:${row.cancel_at}`, {
        end_date: day(row.cancel_at),
        lock_date: day(new Date(new Date(row.cancel_at).getTime() + SILO_GRACE_DAYS * DAY)),
        silo_link,
      });
    }
    if (!row.current_period_end || row.silo_tb < 1) return false;
    const left = until(row.current_period_end);
    if (left <= 0 || left > 7 * DAY) return false;
    const details = await this.deps.stripe.getBillingDetails(id);
    // Stripe has the last word: our record may be behind.
    if (!details || details.cancelAt) return false;
    return this.once(row.workspace_id, 'silo-renewal', `${id}:${row.current_period_end}`, {
      silo_tb: row.silo_tb,
      renewal_date: day(row.current_period_end),
      amount: money((details.renewalCents ?? SILO_PRICE_CENTS) * row.silo_tb, details.currency ?? 'USD'),
      card_last4: details.cardLast4 ?? '',
      silo_link,
    });
  }

  private async siloLapsed(): Promise<{ workspace_id: string; lapsed_at: string; used_bytes: number }[]> {
    const { data, error } = await this.deps.supabase.rpc('silo_overview', {});
    if (error) {
      // Not installed yet (20261210120000_silo.sql). It mustn't hold back the other emails.
      if (error.code !== 'PGRST202' && error.code !== '42883') log.error({ err: error }, "Couldn't list Silo workspaces");
      return [];
    }
    return (data ?? []).filter((row: any) => row.lapsed_at && Number(row.used_bytes) > 0);
  }

  /** Silo storage that ended: told at once, 30 and 7 days before it locks, and when it does. */
  private async siloLapse(
    row: { workspace_id: string; lapsed_at: string; used_bytes: number },
    origin: string,
    now: Date
  ): Promise<boolean> {
    const end = new Date(new Date(row.lapsed_at).getTime() + SILO_GRACE_DAYS * DAY);
    const left = Math.ceil((end.getTime() - now.getTime()) / DAY);
    // The last word is said for a week only: a late first run mustn't write about old ones.
    if (left < -7) return false;
    const step = left <= 0 ? 'locked' : left <= 7 ? '7' : left <= 30 ? '30' : 'ended';
    return this.once(row.workspace_id, left <= 0 ? 'silo-locked' : 'silo-ended', `${row.lapsed_at}:${step}`, async () => ({
      silo_size: formatBytes(Number(row.used_bytes)),
      end_date: day(end),
      silo_link: await this.link(row.workspace_id, origin, 'storage/silo'),
    }));
  }

  /** Tells our own inbox (EMAIL_REPLY_TO) about a Silo job that needs a person, once per job and problem. */
  async siloAlert(problem: { job_id: string; workspace_id: string; brand_name: string; title: string; kind: string; problem: string; last_error: string | null }): Promise<boolean> {
    const to = env.EMAIL_REPLY_TO;
    log.error({ ...problem }, 'A Silo job needs a person');
    if (!to) return false;
    return this.once(
      problem.workspace_id,
      'silo-alert',
      `${problem.job_id}:${problem.problem}`,
      { studio_name: problem.brand_name, project_title: problem.title, job_kind: problem.kind, problem: problem.problem, details: problem.last_error ?? '-' },
      [{ email: to, firstName: 'there' }]
    );
  }

  /** To our own inbox (EMAIL_REPLY_TO). False when it couldn't be sent. */
  private async siloOps(problem: string, details: string): Promise<boolean> {
    log.error({ details }, `The Silo: ${problem}`);
    if (!env.EMAIL_REPLY_TO) return false;
    const result = await this.deps.notifications.sendFromPedro({
      emailId: 'silo-ops',
      workspaceId: null,
      to: env.EMAIL_REPLY_TO,
      values: { first_name: 'there', problem, details },
    });
    return result.success;
  }

  /** What the comparison with AWS found and hasn't been told yet. */
  siloCheckAlert(check: SiloCheckStatus): Promise<boolean> {
    const lines = check.sample.slice(0, 10).map((f) => `${f.problem}: ${f.archive_key} (${f.detail ?? '-'})`);
    return this.siloOps(`${check.open} file(s) differ between AWS and the database`, lines.join('\n'));
  }

  /** The Silo's worker can't report that it has stopped. Told once a day, by the other scheduled job. */
  async watchSiloWorker(heartbeat: ISystemHeartbeatRepository, now: Date = new Date()): Promise<boolean> {
    if (!env.isSiloEnabled) return false;
    const ago = (value: string | null | undefined) => (value ? now.getTime() - new Date(value).getTime() : Infinity);
    const last = (await heartbeat.get(HEARTBEAT_JOBS.silo))?.lastFinishedAt;
    if (ago(last) < SILO_WORKER_QUIET_MS) return false;
    if (ago((await heartbeat.get(HEARTBEAT_JOBS.siloWatch))?.lastFinishedAt) < DAY) return false;
    const sent = await this.siloOps('its worker has stopped', `It last finished a run: ${last ?? 'never'}. Nothing moves in or out until it runs again.`);
    if (sent) await heartbeat.finished(HEARTBEAT_JOBS.siloWatch, 'ok');
    return sent;
  }

  /** Emails about a project's way in and out of The Silo, to owners and admins. */
  async siloEvent(
    event: 'archived' | 'ready' | 'failed',
    job: { id: string; kind: string; workspace_id: string; delivery_id: string },
    origin: string | null,
    detail?: string
  ): Promise<void> {
    if (!origin) return;
    const { data } = await this.deps.supabase.from('deliveries').select('title').eq('id', job.delivery_id).maybeSingle();
    const project_link =
      event === 'archived'
        ? await this.link(job.workspace_id, origin, 'storage/silo')
        : await this.link(job.workspace_id, origin, `deliveries/${job.delivery_id}`);
    await this.once(
      job.workspace_id,
      `silo-${event}`,
      job.id,
      { project_title: data?.title ?? 'Your project', project_link, ...(event === 'failed' ? { reason: detail ?? '' } : {}) },
      ['owner', 'admin']
    );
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
    values: EmailValues | (() => Promise<EmailValues>),
    to: readonly string[] | { email: string; firstName: string | null }[] = ['owner']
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
      const recipients =
        typeof to[0] === 'object'
          ? (to as { email: string; firstName: string | null }[])
          : await this.deps.members.listNotificationRecipients(workspaceId, to as readonly string[]);
      const filled = typeof values === 'function' ? await values() : values;
      for (const person of recipients) {
        const sent = await this.deps.notifications.sendFromPedro({
          emailId: kind,
          to: person.email,
          values: { ...filled, first_name: person.firstName || 'there' },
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
