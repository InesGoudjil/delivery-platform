"use client";

import React from "react";
import Link from "next/link";
import { ArrowRight, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { motion, ScrollReveal } from "@/components/ui/motion";
import { TypographyH2, TypographyKicker, TypographyLead } from "@/components/ui/typography";

interface CtaSectionProps {
  /** Signup for visitors, their workspace for signed-in users. */
  startHref: string;
  /** Optional demo room link when enabled. */
  demoHref?: string;
  /** Waitlist mode: the button says "Join the waitlist" and no sign-up is promised. */
  waitlistMode?: boolean;
}

export function CtaSection({ startHref, demoHref, waitlistMode }: CtaSectionProps) {
  return (
    <ScrollReveal>
      <div className="relative overflow-hidden rounded-[26px]">
        {/* Controlled screening-room light leak behind smoked glass */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 left-1/2 -z-10 h-72 w-[40rem] -translate-x-1/2 rounded-full bg-[radial-gradient(ellipse_at_center,rgba(245,85,29,0.22)_0%,rgba(148,163,184,0.08)_48%,transparent_75%)] blur-3xl"
        />

        <div className="liquid-glass rounded-[26px] px-6 py-11 sm:px-14 md:py-22 text-center">
          <div className="max-w-2xl mx-auto space-y-5 md:space-y-6">
            <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
              Super 8 is free forever
            </TypographyKicker>

            <TypographyH2
              color="white"
              className="text-3xl sm:text-5xl font-extrabold tracking-[-0.035em] leading-[1.05]"
            >
              Start delivering{" "}
              <span className="text-slate-400">like a studio.</span>
            </TypographyH2>

            <TypographyLead className="mx-auto max-w-lg text-sm sm:text-base text-slate-300/80 leading-relaxed">
              {waitlistMode
                ? "CineSpace opens on 1 January 2027. Join the waitlist and we'll let you in as spots open up."
                : "Create your workspace in under a minute. No credit card required, no ads, and zero client logins."}
            </TypographyLead>

            <div className="flex flex-wrap items-center justify-center gap-3.5 pt-2 max-md:flex-col max-md:items-stretch max-md:gap-1">
              <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}>
                <Button
                  asChild
                  className="btn-glass-layer rounded-full bg-primary text-primary-foreground hover:bg-primary/90 px-7 py-3.5 h-auto text-sm font-semibold tracking-tight max-md:h-13 max-md:w-full max-md:text-base shadow-xl shadow-primary/30"
                >
                  <Link href={startHref}>
                    {waitlistMode ? "Join the waitlist" : "Get started"}
                    <ArrowRight className="ml-2 size-4" />
                  </Link>
                </Button>
              </motion.div>

              {demoHref && (
                <Link
                  href={demoHref}
                  className="inline-flex items-center justify-center gap-2 rounded-full px-5 py-3.5 text-sm font-medium text-slate-200 hover:text-white transition-colors"
                >
                  <Play className="size-3.5 fill-current text-primary" />
                  See a demo delivery
                </Link>
              )}
            </div>
          </div>
        </div>
      </div>
    </ScrollReveal>
  );
}
