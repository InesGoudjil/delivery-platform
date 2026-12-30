import { redirect } from "next/navigation";
import { getServerServices, getServerAdminServices } from "@/core/server";
import { PageContainer } from "@/components/ui/page-container";
import { SubscriptionHeader } from "./_components/subscription-header";
import { SubscriptionClient } from "./_components/subscription-client";
import { isPlanListed } from "@/core/entities/plan";
import { createScopedLogger } from "@/lib/logger";
import { isPlanSlug } from "@/lib/billing/plan-intent";
import type { MetaPurchase } from "@/lib/meta/purchase";

const log = createScopedLogger({ page: "SubscriptionPage" });

export default async function SubscriptionPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<{ billing?: string; session_id?: string; plan?: string }>;
}) {
  const { workspaceSlug } = await params;
  const { billing, session_id, plan: chosenPlanParam } = await searchParams;

  const services = await getServerServices();
  const user = await services.auth.getCurrentUser();

  if (!user) {
    redirect(`/login?redirect=/${workspaceSlug}/subscription`);
  }

  const workspace = await services.workspace.getWorkspaceBySlug(workspaceSlug);
  if (!workspace) {
    redirect("/");
  }

  // 1. If returning from a successful Stripe checkout session, synchronize immediately
  let purchase: MetaPurchase | null = null;
  if (billing === "success" && session_id) {
    try {
      const adminServices = await getServerAdminServices();
      const synced = await adminServices.stripe.syncCheckoutSession(session_id, adminServices.subscription);
      // The session id comes from the URL: only this workspace's own purchase is reported.
      if (synced.workspaceId === workspace.id) purchase = synced.purchase ?? null;
    } catch (err: any) {
      log.warn({ err, sessionId: session_id }, "Checkout session sync error");
    }
  }

  // 2. Determine member / owner permission to manage billing
  const isOwner = workspace.ownerId === user.id;
  const member = await services.member.getMember(workspace.id, user.id);
  if (!isOwner && !member) redirect("/");
  const canManageBilling = isOwner || member?.role === "owner";

  // 3. Fetch real subscription, plan, and invoice details via core services
  const [currentPlan, subscription, availablePlans, realInvoices, workspaceFeatures] = await Promise.all([
    services.subscription.getCurrentPlan(workspace.id),
    services.subscription.getSubscription(workspace.id),
    services.subscription.listAvailablePlans(),
    canManageBilling ? services.subscription.listInvoices(workspace.id) : [],
    services.subscription.getFeatures(workspace.id),
  ]);

  const currentPlanName = currentPlan?.name || "Super 8";
  const currentPlanSlug = currentPlan?.slug || "starter";
  const subStatus = subscription?.status || "active";
  const periodEnd = subscription?.currentPeriodEnd || null;

  const hasBillingHistory = Boolean(
    subscription?.paymentProviderCustId &&
    !subscription.paymentProviderCustId.startsWith("cus_test_mock") &&
    !subscription.paymentProviderCustId.startsWith("cus_mock")
  );

  // Filter out any scratch test plans from comparison grid and sort by tier order
  const displayPlans = availablePlans
    .filter(isPlanListed)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      priceCents: p.priceCents,
      currency: p.currency,
      billingInterval: p.billingInterval,
      stripePriceId: p.stripePriceId,
      features: p.features,
    }));

  // ?plan= is the plan picked on the landing page before signing up (see PlanIntentRedirect).
  const chosenPlanSlug =
    isPlanSlug(chosenPlanParam) && displayPlans.some((p) => p.slug === chosenPlanParam) ? chosenPlanParam : null;

  return (
    <PageContainer maxWidth="7xl" className="animate-in fade-in duration-200">
      <SubscriptionHeader workspaceName={workspace.brandName} />

      <SubscriptionClient
        workspaceId={workspace.id}
        workspaceSlug={workspace.slug}
        currentPlanSlug={currentPlanSlug}
        currentPlanName={currentPlanName}
        subStatus={subStatus}
        periodEnd={periodEnd}
        plans={displayPlans}
        invoices={realInvoices}
        workspaceFeatures={workspaceFeatures}
        storageUsedBytes={workspace.storageUsedBytes || 0}
        canManageBilling={canManageBilling}
        hasBillingHistory={hasBillingHistory}
        initialBillingStatus={billing === "success" ? "success" : billing === "cancel" ? "cancel" : null}
        chosenPlanSlug={chosenPlanSlug}
        purchase={purchase}
      />
    </PageContainer>
  );
}
