"use client";

import React, { useState, useEffect } from "react";
import { CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TypographySpan } from "@/components/ui/typography";
import { ActiveSubscriptionCard } from "./active-subscription-card";
import { PlanComparisonGrid, PlanItem } from "./plan-comparison-grid";
import { InvoicesHistoryCard } from "./invoices-history-card";
import { SubscriptionFaq } from "./subscription-faq";
import { Invoice } from "@/core/entities/invoice";
import { WorkspaceFeatureConfig } from "@/core/entities/workspace";
import { trackInitiateCheckout } from "@/lib/meta/pixel";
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
}: SubscriptionClientProps) {
  const [loadingPlanId, setLoadingPlanId] = useState<string | null>(null);
  const [isLoadingPortal, setIsLoadingPortal] = useState(false);
  const [billingBanner, setBillingBanner] = useState<"success" | "cancel" | null>(initialBillingStatus);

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

  const handleScrollToPlans = () => {
    const el = document.getElementById("available-plans");
    if (el) {
      el.scrollIntoView({ behavior: "smooth" });
    }
  };

  const handleCheckout = async (plan: PlanItem) => {
    if (!canManageBilling) {
      toast.error("Only workspace owners or administrators can change subscriptions.");
      return;
    }

    if (!plan.stripePriceId) {
      toast.error(`Plan '${plan.name}' has no Stripe Price ID configured.`);
      return;
    }

    try {
      setLoadingPlanId(plan.id);
      trackInitiateCheckout({
        planId: plan.id,
        planName: plan.name,
        value: (plan.priceCents || 0) / 100,
        currency: plan.currency || "USD",
      });
      withPostHog((postHog) =>
        postHog.capture("initiate_checkout", {
          plan_id: plan.id,
          plan_name: plan.name,
          value: (plan.priceCents || 0) / 100,
          currency: plan.currency || "USD",
        })
      );
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          workspaceSlug,
          planId: plan.id,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to initiate Stripe checkout");
      }

      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err: any) {
      toast.error("Couldn't start checkout", { description: err?.message || "Please try again." });
      setLoadingPlanId(null);
    }
  };

  const handleOpenPortal = async () => {
    if (!canManageBilling) {
      toast.error("Only workspace owners or administrators can access the billing portal.");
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
          hasBillingHistory={hasBillingHistory}
        />

        {/* 3. Invoices History Card */}
        <InvoicesHistoryCard invoices={invoices} />

        {/* 4. Trust Reassurance & Frequently Asked Questions */}
        {/*<SubscriptionFaq />*/}
      </div>
    </TooltipProvider>
  );
}
