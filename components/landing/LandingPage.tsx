"use client";

import React, { useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { AmbientBackground } from "@/components/ui/ambient-background";
import { HeaderSection } from "@/components/landing/HeaderSection";
import { HeroSection } from "@/components/landing/HeroSection";
import { TestimonialSection } from "@/components/landing/TestimonialSection";
import { FeaturesSection } from "@/components/landing/FeaturesSection";
import { ShowcaseSection } from "@/components/landing/ShowcaseSection";
import { SiloSection } from "@/components/landing/SiloSection";
import {
  PricingSection,
  resolvePricingPlans,
  type PricingPlanItem,
} from "@/components/landing/PricingSection";
import { PartnershipSection } from "@/components/landing/PartnershipSection";
import { FaqSection } from "@/components/landing/FaqSection";
import { CtaSection } from "@/components/landing/CtaSection";
import { FooterSection } from "@/components/landing/FooterSection";
import type { UserNavMenuProps } from "@/components/landing/UserNavMenu";
import { toast } from "sonner";
import { groupPlanTiers } from "@/core/entities/plan";
import { forgetPlanIntent, rememberPlanIntent } from "@/lib/billing/plan-intent";
import { trackInitiateCheckout } from "@/lib/meta/pixel";

/** Only referral visits (?ref=) open the waitlist modal, so everyone else never loads it. */
const WaitlistModal = dynamic(
  () => import("@/components/waitlist/WaitlistModal").then((m) => m.WaitlistModal),
  { ssr: false }
);

interface LandingPageProps {
  user?: UserNavMenuProps["user"] | null;
  workspace?: UserNavMenuProps["workspace"] | null;
  referralCode?: string;
  plans?: PricingPlanItem[];
  /** "/demo" while the demo room is on (Admin -> Site settings). Without it, no demo links show. */
  demoHref?: string;
  /** Waitlist mode is on: every sign-up button leads to /waitlist and pricing doesn't sell. */
  waitlistMode?: boolean;
}

export default function LandingPage({
  user,
  workspace,
  referralCode,
  plans,
  demoHref,
  waitlistMode = false,
}: LandingPageProps) {
  const router = useRouter();
  const [showWaitlistModal, setShowWaitlistModal] = useState(Boolean(referralCode));
  const [loadingPlanSlug, setLoadingPlanSlug] = useState<string | null>(null);
  const pricingPlans = resolvePricingPlans(plans);
  const planNamesWith = (...flags: string[]) =>
    groupPlanTiers(pricingPlans)
      .filter((tier) => flags.every((flag) => tier.monthly.features?.[flag]))
      .map((tier) => tier.monthly.name);
  const brandingPlanNames = planNamesWith("branding", "white_label");

  // A signed-in user (the team) keeps the normal buttons.
  const waitlistOn = waitlistMode && !user;
  const waitlistHref = referralCode ? `/waitlist?ref=${encodeURIComponent(referralCode)}` : "/waitlist";

  const startHref = user
    ? workspace
      ? `/${workspace.slug}/deliveries`
      : "/new-workspace"
    : waitlistOn
      ? waitlistHref
      : "/signup";

  const handleSelectPlan = async (plan: PricingPlanItem) => {
    const isFree = plan.priceCents === 0;

    if (waitlistOn) {
      router.push(waitlistHref);
      return;
    }

    if (!user) {
      if (isFree) {
        forgetPlanIntent();
        router.push("/signup");
      } else {
        rememberPlanIntent(plan.slug);
        router.push(`/signup?plan=${encodeURIComponent(plan.slug)}`);
      }
      return;
    }

    if (workspace) {
      if (isFree) {
        router.push(`/${workspace.slug}/deliveries`);
        return;
      }

      if (plan.stripePriceId && plan.id) {
        try {
          setLoadingPlanSlug(plan.slug);
          const res = await fetch("/api/stripe/checkout", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              workspaceId: workspace.id,
              workspaceSlug: workspace.slug,
              planId: plan.id,
            }),
          });

          const data = await res.json();
          if (res.ok && data.url) {
            // Not for the unpaid invoice of a plan switch, nor a Stripe test payment.
            if (data.action === "checkout" && data.livemode) {
              trackInitiateCheckout({
                planId: plan.id,
                planName: plan.name,
                value: plan.priceCents / 100,
                currency: plan.currency || "USD",
              });
            }
            window.location.href = data.url;
            return;
          }

          if (res.ok && data.action === "confirm") {
            toast.info(`Confirm the switch to ${plan.name} on your subscription page.`);
          } else if (res.ok && data.action === "updated") {
            toast.success(`Your workspace is on ${data.planName}.`);
          }

          if (data.error) {
            toast.error(data.error);
          }
        } catch (err: unknown) {
          console.warn("[LandingPage] Checkout error:", err);
          toast.error("Failed to initiate checkout. Navigating to subscription page.");
        } finally {
          setLoadingPlanSlug(null);
        }
      }

      router.push(`/${workspace.slug}/subscription?plan=${encodeURIComponent(plan.slug)}`);
      return;
    }

    if (!isFree) rememberPlanIntent(plan.slug);
    router.push("/new-workspace");
  };

  return (
    <div className="root min-h-screen bg-[#0B0D12] text-[#f6f3ec] font-sans antialiased selection:bg-primary selection:text-primary-foreground relative overflow-x-clip">
      <AmbientBackground variant="subtle" showNoise={false} />

      {/* 1. Floating Liquid-Glass Navbar */}
      <HeaderSection user={user} workspace={workspace} demoHref={demoHref} waitlistHref={waitlistOn ? waitlistHref : undefined} />

      {/* Main Content Container */}
      <main className="mx-auto w-full max-w-[78rem] px-4 sm:px-6 lg:px-8 relative z-10 space-y-24 sm:space-y-32 pb-24 sm:pb-32">
        {/* 2. Asymmetric Hero + Full-Bleed Smoked-Glass Reel Stage */}
        <HeroSection demoHref={demoHref} startHref={startHref} waitlistMode={waitlistOn} />

        {/* 3. Production Disciplines Strip */}
        {/* <TestimonialSection /> */}

        {/* 4. Interactive 24fps Cut Review Player + Real-Workflow Bento Grid */}
        <FeaturesSection
          demoHref={demoHref}
          brandingPlanNames={brandingPlanNames}
          passwordPlanNames={planNamesWith("password_protected")}
        />

        {/* 5. 3-Step Delivery Pipeline */}
        <ShowcaseSection />

        {/* 6. The Silo Cold Archive */}
        <SiloSection planNames={planNamesWith("silo_archive")} />

        {/* 7. Film-Gauge Pricing & Solid Collapsible Matrix */}
        <PricingSection
          plans={pricingPlans}
          onSelectPlan={handleSelectPlan}
          loadingPlanSlug={loadingPlanSlug}
          waitlistMode={waitlistOn}
        />

        {/* 8. Creator Partner Banner + Solid Application Modal */}
        <PartnershipSection />

        {/* 9. Solid 2-Column FAQ */}
        <FaqSection brandingPlanNames={brandingPlanNames} />

        {/* 10. Smoked-Glass Closing CTA */}
        <CtaSection startHref={startHref} demoHref={demoHref} waitlistMode={waitlistOn} />
      </main>

      {/* 11. Studio Footer */}
      <FooterSection />

      {referralCode && (
        <WaitlistModal
          isOpen={showWaitlistModal}
          onClose={() => setShowWaitlistModal(false)}
          initialReferralCode={referralCode}
        />
      )}
    </div>
  );
}
