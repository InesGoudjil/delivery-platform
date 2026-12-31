"use client";

import React from "react";
import Link from "next/link";
import { joinPlanNames } from "@/lib/billing/plan-copy";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { ScrollReveal } from "@/components/ui/motion";
import { TypographyH2, TypographyKicker, TypographyP } from "@/components/ui/typography";

const faqs = (brandingPlanNames: string[]) => [
  {
    q: "How does delivery work?",
    a: "Upload your video export (MP4 or ProRes). CineSpace generates a private, branded delivery link. You can send it directly to your client via WhatsApp or email for instant playback and timecoded feedback.",
  },
  {
    q: "Do my clients need an account to review?",
    a: "No. Clients open a private, secure link and can immediately watch, comment with timecodes, and approve — nothing to install, register, or sign up for.",
  },
  {
    q: "Can I protect cuts with watermarks, passcodes, and link expiry?",
    a: "Yes. On 16mm and above, you can enable watermarked previews, lock delivery links behind a passcode, set custom expiration dates, revoke any link immediately, and get notified when a client opens or downloads a master.",
  },
  {
    q: "Can I use my own studio branding?",
    a: `Yes${
      brandingPlanNames.length > 0 ? `, on ${joinPlanNames(brandingPlanNames)}` : ""
    }. Add your logo, studio name and brand colors, and CineSpace branding comes off your client review pages and portfolio.`,
  },
  {
    q: "What is The Silo and how do restores work?",
    a: "The Silo is cold archive storage ($89/TB/year) for finished, client-approved deliveries. Moving completed shoots to The Silo frees up your active workspace storage without deleting anything. Restores return online in 12–48 hours, free up to 50% of your Silo storage per year.",
  },
  {
    q: "Can my post-production team share one workspace?",
    a: "Yes. Studio plans include multiple crew seats with Owner, Admin, Editor, and Viewer roles so editors and colorists can upload new versions, mark client notes as fixed, and track sign-offs together.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Yes. There are no long-term contracts. You can upgrade, downgrade, or cancel at any time from your subscription page.",
  },
];

interface FaqSectionProps {
  /** The plans with the studio's own branding and none of ours, from their features. */
  brandingPlanNames: string[];
}

export function FaqSection({ brandingPlanNames }: FaqSectionProps) {
  return (
    <section id="faq">
      <ScrollReveal>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 md:gap-10 lg:gap-12 items-start">
          {/* Left Sticky Heading */}
          <div className="lg:col-span-4 space-y-3 md:space-y-4 text-left lg:sticky lg:top-28">
            <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
              <span className="max-md:hidden">05 / </span>Common questions
            </TypographyKicker>
            <TypographyH2
              color="white"
              className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] leading-[1.08]"
            >
              Frequently asked.
            </TypographyH2>
            <TypographyP color="muted" className="text-sm text-slate-400 leading-relaxed">
              Everything you need to know about CineSpace delivery links and storage.
            </TypographyP>
            <p className="text-sm md:text-xs text-slate-400 md:text-slate-500 md:pt-1">
              Need something specific?{" "}
              <Link
                href="/contact"
                className="text-slate-200 underline underline-offset-4 hover:text-primary transition-colors"
              >
                Contact our team
              </Link>
              .
            </p>
          </div>

          {/* Right Solid High-Contrast Accordion */}
          <div className="lg:col-span-8 text-left">
            <div className="glass-card rounded-[22px] px-5 sm:px-8">
              <Accordion className="w-full">
                {faqs(brandingPlanNames).map((faq, idx) => (
                  <AccordionItem
                    key={idx}
                    value={`faq-${idx}`}
                    className="border-white/[0.08]"
                  >
                    <AccordionTrigger className="text-base sm:text-lg font-semibold text-white hover:text-primary transition-colors py-4 md:py-5 text-left font-display">
                      {faq.q}
                    </AccordionTrigger>
                    <AccordionContent className="text-[15px] md:text-sm text-slate-300/85 leading-relaxed pb-5">
                      {faq.a}
                    </AccordionContent>
                  </AccordionItem>
                ))}
              </Accordion>
            </div>
          </div>
        </div>
      </ScrollReveal>
    </section>
  );
}
