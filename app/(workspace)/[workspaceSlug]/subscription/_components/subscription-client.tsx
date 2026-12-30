"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TypographyMuted, TypographySpan } from "@/components/ui/typography";
import { UniversalDialog } from "@/components/ui/universal-dialog";
import type { ChangePlanResult } from "@/core/services/stripe.service";
import { ActiveSubscriptionCard } from "./active-subscription-card";
import { PlanComparisonGrid, PlanItem } from "./plan-comparison-grid";
import { InvoicesHistoryCard } from "./invoices-history-card";
import { SubscriptionFaq } from "./subscription-faq";
import { Invoice } from "@/core/entities/invoice";
import { WorkspaceFeatureConfig } from "@/core/entities/workspace";
import { trackInitiateCheckout, trackPurchase } from "@/lib/meta/pixel";
import type { MetaPurchase } from "@/lib/meta/purchase";
import { withPostHog } from "@/lib/posthog/client";

interface SubscriptionClientProps {
  workspaceId: string;
  workspaceSlug: string;
  currentPlanSlug: string;
  currentPlanName: string;
  subStatus: string;
  periodEnd?: string | null;
  plans: PlanItem[];
  invoices: Invoice[];
  workspaceFeatures: WorkspaceFeatureConfig;
  storageUsedBytes?: number;
  canManageBilling?: boolean;
  hasBillingHistory?: boolean;
  initialBillingStatus?: "success" | "cancel" | null;
  /** The plan picked on the landing page before signing up. */
  chosenPlanSlug?: string | null;
  /** The checkout just paid for, to report to Meta. */
  purchase?: MetaPurchase | null;
}

export function SubscriptionClient({
  workspaceId,
  workspaceSlug,
  currentPlanSlug,
  currentPlanName,
  subStatus,
  periodEnd,
  plans,
  invoices,
  workspaceFeatures,
  storageUsedBytes = 0,
  canManageBilling = true,
  hasBillingHistory = false,
  initialBillingStatus = null,
  chosenPlanSlug = null,
  purchase = null,
}: SubscriptionClientProps) {
  const [loadingPlanId, setLoadingPlanId] = useState<string | null>(null);
  const [isLoadingPortal, setIsLoadingPortal] = useState(false);
  const [billingBanner, setBillingBanner] = useState<"success" | "cancel" | null>(initialBillingStatus);
  const router = useRouter();
  // A paying workspace confirms before its live subscription is switched (there is no Checkout page).
  const [planChange, setPlanChange] = useState<{ plan: PlanItem; intervalChange: boolean } | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isSwitchingPlan, setIsSwitchingPlan] = useState(false);

  useEffect(() => {
    if (initialBillingStatus !== "success" && initialBillingStatus !== "cancel") return;
    // Clean query params from URL without triggering a full page refresh
    window.history.replaceState({}, "", window.location.pathname);
    // A fixed id, so the effect's second run in development updates the toast instead of
    // adding another one.
    if (initialBillingStatus === "success") {
      toast.success("Payment confirmed", {
        id: "billing-status",
        description: "Your workspace subscription and feature limits have been upgraded.",
      });
    } else {
      toast.info("Checkout canceled", {
        id: "billing-status",
        description: "Your current workspace plan remains active.",
      });
    }
  }, [initialBillingStatus]);

  // Kept from the first render: the page drops it when it refreshes without the Stripe parameters.
  const [paidPurchase] = useState(purchase);
  useEffect(() => {
    if (paidPurchase) return trackPurchase(paidPurchase);
  }, [paidPurchase]);

  const handleScrollToPlans = () => {
    const el = document.getElementById("available-plans");
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleCheckout = async (plan: PlanItem) => {
    if (!canManageBilling) {
      toast.error("Only the workspace owner can change subscriptions.");
      return;
    }

    if (!plan.stripePriceId) {
      toast.error(`Plan '${plan.name}' has no Stripe Price ID configured.`);
      return;
    }

    try {
      setLoadingPlanId(plan.id);
      withPostHog((postHog) =>
        postHog.capture("initiate_checkout", {
          plan_id: plan.id,
          plan_name: plan.name,
          value: (plan.priceCents || 0) / 100,
          currency: plan.currency || "USD",
        })
      );
      const result = await requestPlanChange(plan, false);
      // Only a real Checkout: not switching a live plan, and not a Stripe test payment.
      if (result.action === "checkout" && result.url && result.livemode) {
        trackInitiateCheckout({
          planId: plan.id,
          planName: plan.name,
          value: (plan.priceCents || 0) / 100,
          currency: plan.currency || "USD",
        });
      }
      handlePlanChangeResult(plan, result);
    } catch (err: any) {
      toast.error("Couldn't start checkout", { description: err?.message || "Please try again." });
      setLoadingPlanId(null);
    }
  };

  const requestPlanChange = async (plan: PlanItem, confirmed: boolean): Promise<ChangePlanResult> => {
    const res = await fetch("/api/stripe/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        workspaceId,
        workspaceSlug,
        planId: plan.id,
        confirmed,
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || "Failed to initiate Stripe checkout");
    }
    return data;
  };

  const handlePlanChangeResult = (plan: PlanItem, result: ChangePlanResult) => {
    if (result.url) {
      // Stripe Checkout, or the invoice Stripe needs paid to finish switching the plan.
      window.location.href = result.url;
      return;
    }

    setLoadingPlanId(null);
    switch (result.action) {
      case "confirm":
        setPlanChange({ plan, intervalChange: result.intervalChange });
        setIsConfirmOpen(true);
        return;
      case "updated":
        toast.success(`Your workspace is now on ${result.planName}.`);
        router.refresh();
        return;
      case "payment_required":
        toast.error("Stripe couldn't take the payment for this change", {
          description: "Pay the open invoice from the billing portal.",
        });
        router.refresh();
        return;
      default:
        toast.error("Stripe did not return a checkout page. Please try again.");
    }
  };

  const handleConfirmPlanChange = async () => {
    if (!planChange) return;

    try {
      setIsSwitchingPlan(true);
      const result = await requestPlanChange(planChange.plan, true);
      setIsConfirmOpen(false);
      handlePlanChangeResult(planChange.plan, result);
    } catch (err) {
      setIsConfirmOpen(false);
      toast.error("Couldn't change the plan", {
        description: err instanceof Error ? err.message : "Please try again.",
      });
    } finally {
      setIsSwitchingPlan(false);
    }
  };

  const handleOpenPortal = async () => {
    if (!canManageBilling) {
      toast.error("Only the workspace owner can access the billing portal.");
      return;
    }

    try {
      setIsLoadingPortal(true);
      const res = await fetch("/api/stripe/portal", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          workspaceSlug,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to open Stripe billing portal");
      }

      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err: any) {
      toast.error("Couldn't open the billing portal", { description: err?.message || "Please try again." });
      setIsLoadingPortal(false);
    }
  };

  return (
    <TooltipProvider delay={150}>
      <div className="flex flex-col gap-10">
        {/* Confirm switching the subscription the workspace already pays for */}
        <UniversalDialog
          open={isConfirmOpen}
          onOpenChange={(open) => {
            if (!isSwitchingPlan) setIsConfirmOpen(open);
          }}
          size="sm"
          title={`Switch to ${planChange?.plan.name ?? "this plan"}?`}
          footer={
            <>
              <Button
                type="button"
                variant="ghost"
                onClick={() => setIsConfirmOpen(false)}
                disabled={isSwitchingPlan}
                className="text-xs"
              >
                Cancel
              </Button>
              <Button
                type="button"
                onClick={handleConfirmPlanChange}
                disabled={isSwitchingPlan}
                className="text-xs font-bold flex items-center gap-1.5"
              >
                {isSwitchingPlan && <Loader2 data-icon="inline-start" className="animate-spin size-3.5" />}
                {isSwitchingPlan ? "Switching..." : `Switch to ${planChange?.plan.name ?? "this plan"}`}
              </Button>
            </>
          }
        >
          <TypographyMuted className="text-sm">
            {planChange?.intervalChange
              ? `Your subscription moves to ${planChange.plan.name} now. Changing between monthly and yearly billing starts a new billing period, so Stripe invoices it today, minus the unused time on ${currentPlanName}.`
              : `Your subscription moves from ${currentPlanName} to ${planChange?.plan.name ?? "the new plan"} now. Stripe prorates the price difference on your next invoice.`}
          </TypographyMuted>
        </UniversalDialog>

        {/* Success banner if upgraded */}
        {billingBanner === "success" && (
          <div className="flex items-center justify-between p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-600 dark:text-emerald-400 text-sm">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="size-5 shrink-0 text-emerald-500" />
              <TypographySpan>
                <strong>Success!</strong> Your subscription has been successfully synchronized and upgraded.
              </TypographySpan>
            </div>
            <Button
              variant="link"
              size="sm"
              onClick={() => setBillingBanner(null)}
              className="text-xs  font-semibold underline hover:opacity-80 cursor-pointer h-auto p-0 text-emerald-600 dark:text-emerald-400"
            >
              Dismiss
            </Button>
          </div>
        )}

        {/* 1. Active Subscription Hero Card */}
        <ActiveSubscriptionCard
          workspaceId={workspaceId}
          currentPlanName={currentPlanName}
          currentPlanSlug={currentPlanSlug}
          subStatus={subStatus}
          periodEnd={periodEnd}
          features={workspaceFeatures}
          storageUsedBytes={storageUsedBytes}
          canManageBilling={canManageBilling}
          hasBillingHistory={hasBillingHistory}
          onOpenPortal={handleOpenPortal}
          isLoadingPortal={isLoadingPortal}
          onScrollToPlans={handleScrollToPlans}
        />

        {/* 2. Compare & Upgrade Plans Grid */}
        <PlanComparisonGrid
          currentPlanSlug={currentPlanSlug}
          plans={plans}
          onCheckout={handleCheckout}
          loadingPlanId={loadingPlanId}
          canManageBilling={canManageBilling}
          chosenPlanSlug={chosenPlanSlug}
        />

        {/* 3. Invoices History Card */}
        {canManageBilling && <InvoicesHistoryCard invoices={invoices} />}

        {/* 4. Trust Reassurance & Frequently Asked Questions */}
        {/*<SubscriptionFaq />*/}
      </div>
    </TooltipProvider>
  );
}
