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
    a: "Upload your MP4 or ProRes export (plus stills if the shoot includes them). CineSpace transcodes an adaptive HLS stream for instant playback and generates a private screening room link you can send straight over WhatsApp or email.",
  },
  {
    q: "Do my clients need an account or app to review?",
    a: "No. Clients open your /r/ short link in one tap and can watch, drop timecoded notes, compare versions, and lock approval without creating an account or installing anything.",
  },
  {
    q: "Can I protect cuts with watermarks, passcodes, and link expiry?",
    a: "Yes. On 16mm and above, you can enable watermarked previews, lock rooms behind a passcode, set custom expiration dates, revoke any link immediately, and get notified when a client opens or downloads a master.",
  },
  {
    q: "Can I use my own studio branding and remove CineSpace?",
    a: `Yes${
      brandingPlanNames.length > 0 ? `, on ${joinPlanNames(brandingPlanNames)}` : ""
    }. Add your logo and brand accent color so clients see your studio across every screening room and portfolio—with CineSpace branding removed.`,
  },
  {
    q: "What is The Silo and how do restores work?",
    a: "The Silo is cold archive storage ($89/TB/year) for finished, client-approved rooms. Moving completed shoots to The Silo frees up your active workspace storage without deleting anything. Restores return online in 12–48 hours, free up to 50% of your Silo storage per year.",
  },
  {
    q: "Can my post-production team share one workspace?",
    a: "Yes. Studio plans include multiple crew seats with Owner, Admin, Editor, and Viewer roles so editors and colorists can upload new versions, mark client notes as fixed, and track sign-offs together.",
  },
  {
    q: "Can I upgrade, downgrade, or cancel anytime?",
    a: "Yes. There are no contracts. Start free on Super 8 and change or cancel your plan anytime from your workspace subscription page.",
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
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
          {/* Left Sticky Heading */}
          <div className="lg:col-span-4 space-y-4 text-left lg:sticky lg:top-28">
            <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
              05 / FAQ
            </TypographyKicker>
            <TypographyH2
              color="white"
              className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] leading-[1.08]"
            >
              Common questions.
            </TypographyH2>
            <TypographyP color="muted" className="text-sm text-slate-400 leading-relaxed">
              Clear answers on screening rooms, ProRes masters, watermarks, team seats, and The Silo.
            </TypographyP>
            <p className="text-xs text-slate-500 pt-1">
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
            <div className="glass-card rounded-[22px] px-6 sm:px-8">
              <Accordion className="w-full">
                {faqs(brandingPlanNames).map((faq, idx) => (
                  <AccordionItem
                    key={idx}
                    value={`faq-${idx}`}
                    className="border-white/[0.08]"
                  >
                    <AccordionTrigger className="text-base sm:text-lg font-semibold text-white hover:text-primary transition-colors py-5 text-left font-display">
                      {faq.q}
                    </AccordionTrigger>
                    <AccordionContent className="text-sm text-slate-300/85 leading-relaxed pb-5">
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
