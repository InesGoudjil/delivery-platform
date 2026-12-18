import type Stripe from 'stripe';
import type { Plan } from '@/core/entities/plan';
import type { Subscription } from '@/core/entities/subscription';
import type { Workspace } from '@/core/entities/workspace';
import { HEARTBEAT_JOBS, type ISystemHeartbeatRepository } from '@/core/repositories/system-heartbeat.repository';
import type { IPlanRepository } from '@/core/repositories/plan.repository';
import type { ISubscriptionRepository } from '@/core/repositories/subscription.repository';
import type { IWorkspaceRepository } from '@/core/repositories/workspace.repository';
import type { StripeService } from './stripe.service';

export interface StripeIssue {
  workspaceId: string | null;
  subscriptionId: string | null;
  problem: string;
}

/**
 * Where our records and Stripe disagree. Reports only: a person decides what to change.
 * `live` is every Stripe subscription that is active, trialing, past_due or unpaid.
 */
export function compareWithStripe(
  live: Stripe.Subscription[],
  ours: Subscription[],
  plans: Plan[],
  workspaces: Workspace[]
): StripeIssue[] {
  const issues: StripeIssue[] = [];
  const add = (workspaceId: string | null | undefined, subscriptionId: string | null | undefined, problem: string) =>
    issues.push({ workspaceId: workspaceId ?? null, subscriptionId: subscriptionId ?? null, problem });

  const workspaceById = new Map(workspaces.map((w) => [w.id, w]));
  const liveById = new Map(live.map((sub) => [sub.id, sub]));
  const plansPerCustomer = new Map<string, Stripe.Subscription[]>();

  for (const sub of live) {
    const isAddon = sub.metadata?.type === 'storage_addon' || sub.metadata?.type === 'silo_addon';
    const workspaceId = sub.metadata?.workspace_id ?? ours.find((o) => o.paymentProviderSubId === sub.id)?.workspaceId;
    const workspace = workspaceId ? workspaceById.get(workspaceId) : undefined;
    if (!workspace) {
      add(workspaceId, sub.id, 'Stripe bills a subscription that belongs to no workspace.');
    } else if (workspace.deletedAt) {
      add(workspace.id, sub.id, 'Stripe still bills a deleted workspace.');
    } else if (!isAddon && ours.find((o) => o.workspaceId === workspace.id)?.paymentProviderSubId !== sub.id) {
      add(workspace.id, sub.id, 'Stripe bills a plan subscription we don\'t follow for this workspace.');
    }
    if (!isAddon) {
      const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id;
      plansPerCustomer.set(customer, [...(plansPerCustomer.get(customer) ?? []), sub]);
    }
  }
  for (const [customer, subs] of plansPerCustomer) {
    if (subs.length > 1) add(subs[0].metadata?.workspace_id, subs[0].id, `Customer ${customer} pays for ${subs.length} plans.`);
  }

  for (const row of ours) {
    if (!row.paymentProviderSubId?.startsWith('sub_')) continue;
    const sub = liveById.get(row.paymentProviderSubId);
    if (!sub) {
      if (row.status !== 'canceled') {
        add(row.workspaceId, row.paymentProviderSubId, `We have "${row.status}", but Stripe no longer bills this subscription.`);
      }
      continue;
    }
    const expected = sub.status === 'unpaid' ? 'canceled' : sub.status;
    if (row.status !== expected) {
      add(row.workspaceId, sub.id, `We have "${row.status}", Stripe has "${sub.status}".`);
    }
    const price = sub.items.data[0]?.price?.id;
    const billed = plans.find((p) => p.stripePriceId === price);
    if (billed && billed.id !== row.planId) {
      add(row.workspaceId, sub.id, `Stripe bills ${billed.name}, the workspace has ${plans.find((p) => p.id === row.planId)?.name ?? 'another plan'}.`);
    }
  }
  return issues;
}

const MIN_GAP_MS = 20 * 60 * 60 * 1000;
const MAX_STORED = 100;

export class StripeCheckService {
  /** Service-role repositories. */
  constructor(
    private readonly stripe: Pick<StripeService, 'listLiveSubscriptions'>,
    private readonly subscriptions: ISubscriptionRepository,
    private readonly plans: IPlanRepository,
    private readonly workspaces: IWorkspaceRepository,
    private readonly heartbeats: ISystemHeartbeatRepository
  ) {}

  /** Once a day, from the scheduled route. Null when it isn't due. */
  async runIfDue(now: Date = new Date()): Promise<{ issues: number } | null> {
    const last = await this.heartbeats.get(HEARTBEAT_JOBS.stripeCheck);
    if (last?.lastStartedAt && now.getTime() - new Date(last.lastStartedAt).getTime() < MIN_GAP_MS) return null;
    await this.heartbeats.started(HEARTBEAT_JOBS.stripeCheck);
    try {
      const [live, ours, plans, workspaces] = await Promise.all([
        this.stripe.listLiveSubscriptions(),
        this.subscriptions.listAllSubscriptions(),
        this.plans.listAllPlans(),
        this.workspaces.listAllWorkspaces(),
      ]);
      const issues = compareWithStripe(live, ours, plans, workspaces);
      await this.heartbeats.finished(HEARTBEAT_JOBS.stripeCheck, 'ok', {
        total: issues.length,
        issues: issues.slice(0, MAX_STORED),
      });
      return { issues: issues.length };
    } catch (err) {
      await this.heartbeats.finished(HEARTBEAT_JOBS.stripeCheck, 'failed', null, 'The comparison with Stripe failed; see the server logs.');
      throw err;
    }
  }
}
