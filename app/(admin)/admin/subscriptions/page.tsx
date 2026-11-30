import Link from "next/link";
import { HEARTBEAT_JOBS } from "@/core/repositories/system-heartbeat.repository";
import type { StripeIssue } from "@/core/services/stripe-check.service";
import { requirePlatformAdminPage } from "@/core/admin/context";
import { AdminLoadError, AdminPageHeader } from "../../_components/page-header";
import { attempt } from "../../_lib/data";
import { formatPlanPrice } from "../../_lib/format";
import { SubscriptionsClient, type AdminPlanItem, type AdminSubscriptionListItem } from "./subscriptions-client";

export const metadata = { title: "Plans & subscriptions" };

export default async function AdminSubscriptionsPage() {
  const admin = await requirePlatformAdminPage("/admin/subscriptions");

  // Three queries on the service role, so every workspace's name is known.
  const loaded = await attempt(() =>
    Promise.all([
      admin.services.subscription.listAllPlans(),
      admin.services.subscription.listAllSubscriptions(),
      admin.services.workspace.listAllWorkspaces(),
    ])
  );
  if (!loaded.ok) {
    return (
      <div className="mx-auto max-w-7xl">
        <AdminPageHeader title="Plans & subscriptions" />
        <AdminLoadError what="plans and subscriptions" error={loaded.error} />
      </div>
    );
  }
  const [plans, subscriptions, workspaces] = loaded.value;

  const planById = new Map(plans.map((plan) => [plan.id, plan]));
  const workspaceById = new Map(workspaces.map((workspace) => [workspace.id, workspace]));

  // Subscribers: active and trialing subscriptions on the plan.
  const subscriberCounts = new Map<string, number>();
  for (const subscription of subscriptions) {
    if (subscription.status === "active" || subscription.status === "trialing") {
      subscriberCounts.set(subscription.planId, (subscriberCounts.get(subscription.planId) ?? 0) + 1);
    }
  }

  const planItems: AdminPlanItem[] = plans.map((plan) => ({
    id: plan.id,
    name: plan.name,
    slug: plan.slug,
    priceCents: plan.priceCents,
    currency: plan.currency,
    billingInterval: plan.billingInterval,
    sortOrder: plan.sortOrder,
    isActive: plan.isActive,
    activeSubscribersCount: subscriberCounts.get(plan.id) ?? 0,
    stripePriceId: plan.stripePriceId,
    features: plan.features || {},
  }));

  const subscriptionItems: AdminSubscriptionListItem[] = subscriptions.map((subscription) => {
    const workspace = workspaceById.get(subscription.workspaceId);
    const plan = planById.get(subscription.planId);
    return {
      id: subscription.id,
      workspaceId: subscription.workspaceId,
      workspaceName: workspace?.brandName ?? "Deleted workspace",
      workspaceSlug: workspace?.slug ?? "",
      planId: subscription.planId,
      planName: plan?.name ?? "Unknown plan",
      billingInterval: plan?.billingInterval ?? "month",
      priceCents: plan?.priceCents ?? 0,
      status: subscription.status,
      currency: subscription.currency,
      priceFormatted: plan ? formatPlanPrice(plan.priceCents, plan.currency, plan.billingInterval) : "—",
      createdAt: subscription.createdAt,
    };
  });

  // Last night's comparison with Stripe (core/services/stripe-check.service.ts).
  const check = await attempt(() => admin.services.heartbeat.get(HEARTBEAT_JOBS.stripeCheck));
  const heartbeat = check.ok ? check.value : null;
  const found = (heartbeat?.details ?? null) as { total: number; issues: StripeIssue[] } | null;

  return (
    <>
      <div className="mx-auto mb-6 max-w-7xl rounded-xl border border-border p-4 text-sm">
        <p className="font-semibold">Stripe check</p>
        {!heartbeat ? (
          <p className="text-muted-foreground">Not run yet. It runs once a day with the scheduled job.</p>
        ) : heartbeat.lastStatus === "failed" ? (
          <p className="text-destructive">{heartbeat.lastError ?? "The last check failed."}</p>
        ) : !found || found.total === 0 ? (
          <p className="text-muted-foreground">Our subscriptions and Stripe&apos;s agree.</p>
        ) : (
          <ul className="mt-2 space-y-1">
            {found.issues.map((issue, index) => (
              <li key={index}>
                {issue.workspaceId && workspaceById.has(issue.workspaceId) ? (
                  <Link href={`/admin/workspaces/${issue.workspaceId}`} className="font-medium underline">
                    {workspaceById.get(issue.workspaceId)!.brandName}
                  </Link>
                ) : (
                  <span className="font-medium">No workspace</span>
                )}{" "}
                · {issue.problem} <span className="text-muted-foreground">{issue.subscriptionId}</span>
              </li>
            ))}
            {found.total > found.issues.length && <li>and {found.total - found.issues.length} more</li>}
          </ul>
        )}
      </div>
      <SubscriptionsClient plans={planItems} subscriptions={subscriptionItems} />
    </>
  );
}
