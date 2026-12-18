"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Play } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  TypographyH1,
  TypographyLead,
  TypographyKicker,
} from "@/components/ui/typography";
import { motion, FadeIn } from "@/components/ui/motion";

interface HeroSectionProps {
  /** The demo room (/demo) while it's on. */
  demoHref?: string;
  /** Signup for visitors, their workspace for signed-in users. */
  startHref: string;
  /** Waitlist mode: the button says "Join the waitlist" (startHref already points there). */
  waitlistMode?: boolean;
}

/** Public launch day. Until then the hero pill announces it to every visitor (signed in or not). */
const LAUNCH_DATE_LABEL = "1 January 2027";
const LAUNCH_AT = Date.UTC(2027, 0, 1);

const REEL_ID = "bcb96cb5bbb50ee8093256f33146f473";
const REEL_POSTER = `https://videodelivery.net/${REEL_ID}/thumbnails/thumbnail.jpg?time=1s&height=720`;
const REEL_PLAYER = `https://iframe.videodelivery.net/${REEL_ID}?autoplay=true&loop=true&muted=true&controls=false&preload=true&poster=${encodeURIComponent(REEL_POSTER)}`;

function useDeferredReel(): boolean {
  const [start, setStart] = useState(false);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let idle: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if ("requestIdleCallback" in window)
        idle = window.requestIdleCallback(() => setStart(true), { timeout: 1800 });
      else timer = setTimeout(() => setStart(true), 200);
    };
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      window.removeEventListener("load", schedule);
      if (idle !== undefined) window.cancelIdleCallback(idle);
      if (timer !== undefined) clearTimeout(timer);
    };
  }, []);
  return start;
}

export function HeroSection({ demoHref, startHref, waitlistMode }: HeroSectionProps) {
  const startReel = useDeferredReel();
  const [reelReady, setReelReady] = useState(false);

  return (
    <section className="relative pt-10 sm:pt-14 lg:pt-16">
      {/* Asymmetric Editorial Header */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-end">
        <div className="lg:col-span-8 space-y-5 text-left">
          <FadeIn delay={0.04} distance={10}>
            <div className="glass-pill inline-flex items-center gap-2.5 rounded-full px-3.5 py-1.5">
              <span className="size-1.5 rounded-full bg-primary" />
              <TypographyKicker
                color="default"
                className="text-[11px] tracking-widest text-slate-200"
              >
                {/* Before launch day: the launch date. After it: the old landing's partner line. */}
                {Date.now() < LAUNCH_AT ? `Launching ${LAUNCH_DATE_LABEL}` : "Partner program — applications open"}
              </TypographyKicker>
            </div>
          </FadeIn>

          <FadeIn delay={0.1} distance={16}>
            <TypographyH1
              color="white"
              className="text-5xl sm:text-7xl lg:text-[5.5rem] font-extrabold tracking-[-0.04em] leading-[0.98]"
            >
              Deliver films
              <br />
              <span className="bg-gradient-to-r from-[#ff8a45] via-primary to-[#ffb38a] bg-clip-text text-transparent">
                like a studio.
              </span>
            </TypographyH1>
          </FadeIn>
        </div>

        <div className="lg:col-span-4 space-y-5 text-left lg:pb-1">
          <FadeIn delay={0.16} distance={14}>
            <TypographyLead className="text-[15px] sm:text-base text-slate-300/85 leading-relaxed">
              Your portfolio, client feedback, and delivery — in one place, built for elite filmmakers, videographers, and production agencies.
            </TypographyLead>
          </FadeIn>

          <FadeIn delay={0.22} distance={12}>
            <div className="flex flex-wrap items-center gap-3">
              <motion.div whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}>
                <Button
                  asChild
                  className="btn-glass-layer rounded-full bg-primary text-primary-foreground hover:bg-primary/90 px-6 py-3 h-auto text-sm font-semibold tracking-tight shadow-xl shadow-primary/25"
                >
                  <Link href={startHref}>
                    {waitlistMode ? "Join the waitlist" : "Start for free"}
                    <ArrowRight className="ml-2 size-4" />
                  </Link>
                </Button>
              </motion.div>

              {demoHref && (
                <Link
                  href={demoHref}
                  className="inline-flex items-center gap-2 rounded-full px-4 py-3 text-sm font-medium text-slate-300 hover:text-white transition-colors"
                >
                  <Play className="size-3.5 fill-current text-primary" />
                  See a demo delivery
                </Link>
              )}
            </div>
          </FadeIn>
        </div>
      </div>

      {/* Clean, Edge-to-Edge Looping Reel inside Liquid-Glass Frame */}
      <motion.div
        className="mt-10 sm:mt-14 relative"
        initial={{ opacity: 0, y: 28, scale: 0.99 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.8, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
      >
        <div className="liquid-glass rounded-[24px] sm:rounded-[28px] p-1.5 sm:p-2 overflow-hidden">
          <div className="relative aspect-[16/9] w-full rounded-[18px] sm:rounded-[22px] bg-[#090B10] overflow-hidden">
            {/* eslint-disable-next-line @next/next/no-img-element -- Cloudflare Stream poster sized remotely */}
            <img
              src={REEL_POSTER}
              alt="CineSpace delivery link preview reel"
              fetchPriority="high"
              decoding="async"
              className="absolute inset-0 h-full w-full object-cover"
            />
            {startReel && (
              <iframe
                src={REEL_PLAYER}
                onLoad={() => setReelReady(true)}
                className={`absolute inset-0 h-full w-full border-none pointer-events-none transition-opacity duration-700 ${
                  reelReady ? "opacity-100" : "opacity-0"
                }`}
                allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;"
                allowFullScreen
                title="CineSpace Studio Preview Reel"
              />
            )}
            <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#0B0D12]/45 via-transparent to-transparent" />
          </div>
        </div>
      </motion.div>

      <FadeIn delay={0.3} distance={8}>
        <p className="mt-6 text-center text-sm sm:text-[15px] text-slate-400">
          Stop sending &ldquo;Boring links&rdquo; and send something worthy of your work
        </p>
      </FadeIn>

      {/* Quiet Production Fact Bar */}
      <div className="mt-8 grid grid-cols-2 lg:grid-cols-4 gap-3 text-left">
        {[
          { label: "Client access", value: "1 tap on WhatsApp · no login" },
          { label: "Review player", value: "24fps frame-step & timecodes" },
          { label: "Media formats", value: "Films, stills, 16:9 & 9:16" },
          { label: "Long-term storage", value: "The Silo cold archive · $89/TB/yr" },
        ].map((item) => (
          <div key={item.label} className="glass-card rounded-xl px-4 py-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500">
              {item.label}
            </p>
            <p className="mt-1 text-xs sm:text-[13px] font-medium text-slate-200 font-sans">
              {item.value}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}
