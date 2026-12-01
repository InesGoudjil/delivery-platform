"use client";

import React from "react";
import { joinPlanNames } from "@/lib/billing/plan-copy";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";

const faqs = (brandingPlanNames: string[]) => [
  {
    q: "How does delivery work?",
    a: "Upload your video export (MP4 or ProRes). CineSpace generates a private, branded screening room link. You can send it directly to your client via WhatsApp or email for instant playback and timecoded feedback.",
  },
  {
    q: "Can I cancel anytime?",
    a: "Yes. There are no long-term contracts. You can upgrade, downgrade, or cancel at any time from your subscription page.",
  },
  {
    q: "Do my clients need an account to review?",
    a: "No. Clients open a private, secure link and can immediately watch, comment with timecodes, and approve — nothing to install, register, or sign up for.",
  },
  {
    q: "Can I use my own studio branding?",
    a: `Yes${
      brandingPlanNames.length > 0 ? `, on ${joinPlanNames(brandingPlanNames)}` : ""
    }. Add your logo, studio name and brand colors, and CineSpace branding comes off your client review pages and portfolio.`,
  },
];

interface FaqSectionProps {
  /** The plans with the studio's own branding and none of ours, from their features. */
  brandingPlanNames: string[];
}

export function FaqSection({ brandingPlanNames }: FaqSectionProps) {
  return (
    <section id="faq" className="max-w-4xl mx-auto text-center">
      {/* Section Header */}
      <div className="space-y-3 max-w-2xl mx-auto">
        <div className="flex justify-center">
          <span className="text-xs font-semibold uppercase tracking-widest text-primary ">
            COMMON QUESTIONS
          </span>
        </div>
        <h2 className="text-3xl sm:text-5xl lg:text-6xl font-black text-white tracking-tight font-display uppercase">
          FREQUENTLY ASKED
        </h2>
        <p className="text-sm sm:text-base text-[#aeaeb4] max-w-xl mx-auto leading-relaxed">
          Everything you need to know about CineSpace screening rooms, delivery, and storage.
        </p>
      </div>

      {/* Small spacing from header block to accordion */}
      <div className="mt-10 sm:mt-12 text-left">
        <Accordion className="w-full">
          {faqs(brandingPlanNames).map((faq, idx) => (
            <AccordionItem key={idx} value={`faq-${idx}`}>
              <AccordionTrigger className="text-lg sm:text-xl font-bold text-white hover:text-primary transition-colors py-6 font-display">
                {faq.q}
              </AccordionTrigger>
              <AccordionContent className="text-sm sm:text-base text-[#aeaeb4] leading-relaxed pb-6">
                {faq.a}
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </div>
    </section>
  );
}
