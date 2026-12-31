"use client";

import { useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { Download, Lock, ShieldCheck, Users } from "lucide-react";
import { joinPlanNames } from "@/lib/billing/plan-copy";

interface MobileFeatureCardsProps {
  brandingPlanNames: string[];
  passwordPlanNames: string[];
}

const SECURITY = [
  { icon: ShieldCheck, title: "Watermarked previews", desc: "Rough cuts stay marked until sign-off." },
  { icon: Lock, title: "Passcodes and expiring links", desc: "Revoke any link in one tap." },
  { icon: Users, title: "Seats for your crew", desc: "Owner, Admin, Editor and Viewer roles." },
  { icon: Download, title: "Download alerts", desc: "Know when a client takes the master." },
];

function Poster({ src, alt }: { src: string; alt: string }) {
  return (
    <Image src={src} alt={alt} width={1080} height={1350} sizes="(max-width: 767px) 82vw, 1px" className="h-auto w-full" />
  );
}

/**
 * The phone layout of "Workflows" and "A look inside" in one: the four posters and the security
 * features, as cards to swipe. Native scrolling, so it moves like the rest of the phone.
 */
export function MobileFeatureCards({ brandingPlanNames, passwordPlanNames }: MobileFeatureCardsProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const onPlans = (names: string[]) => (names.length > 0 ? ` On ${joinPlanNames(names)}.` : "");

  const cards: { title: string; body: string; visual: ReactNode }[] = [
    {
      title: "Meet clients on WhatsApp",
      body: "One private link, opened in a tap. No account, no app, and you're told when they comment or approve.",
      visual: <Poster src="/images/waitlist/links.webp" alt="A delivery page opened from one link" />,
    },
    {
      title: "Every note in one place",
      body: "Comments are pinned to the exact frame, and each cut or still is approved on its own.",
      visual: <Poster src="/images/waitlist/feedback.webp" alt="Timestamped client comments and approvals" />,
    },
    {
      title: "Your name on the page",
      body: `Your logo and your colours. Clients see your studio, not ours.${onPlans(brandingPlanNames)}`,
      visual: <Poster src="/images/waitlist/brand.webp" alt="A delivery page with a studio's own branding" />,
    },
    {
      title: "A portfolio that sells",
      body: "Choose the card size, layout and aspect ratio, then send one clean page to any lead.",
      visual: <Poster src="/images/waitlist/control.webp" alt="Layout settings for a portfolio and deliveries" />,
    },
    {
      title: "Unreleased cuts stay locked",
      body: `You decide who can watch, comment and download.${
        passwordPlanNames.length > 0 ? ` Passcodes are on ${joinPlanNames(passwordPlanNames)}.` : ""
      }`,
      visual: (
        <ul className="flex aspect-[4/5] flex-col justify-center gap-5 bg-[#0B0D12] px-5">
          {SECURITY.map(({ icon: Icon, title, desc }) => (
            <li key={title} className="flex gap-3.5">
              <Icon className="mt-0.5 size-5 shrink-0 text-primary" />
              <div>
                <p className="text-[15px] leading-snug font-semibold text-white">{title}</p>
                <p className="mt-0.5 text-sm leading-snug text-slate-400">{desc}</p>
              </div>
            </li>
          ))}
        </ul>
      ),
    },
  ];

  const handleScroll = () => {
    const track = trackRef.current;
    if (!track) return;
    const furthest = track.scrollWidth - track.clientWidth;
    if (furthest <= 0) return;
    setActive(Math.round((track.scrollLeft / furthest) * (cards.length - 1)));
  };

  return (
    <div>
      <div
        ref={trackRef}
        onScroll={handleScroll}
        role="region"
        aria-label="Features, swipe sideways"
        tabIndex={0}
        className="no-scrollbar -mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 sm:-mx-6 sm:scroll-px-6 sm:px-6"
      >
        {cards.map((card) => (
          <article
            key={card.title}
            className="flex w-[82%] max-w-[340px] shrink-0 snap-start flex-col overflow-hidden rounded-[22px] border border-white/[0.12] bg-[#11141C] text-left"
          >
            {card.visual}
            <div className="p-5">
              <h3 className="font-heading text-xl font-bold tracking-tight text-white">{card.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-slate-300">{card.body}</p>
            </div>
          </article>
        ))}
      </div>
      <div aria-hidden="true" className="mt-5 flex justify-center gap-2">
        {cards.map((card, index) => (
          <span
            key={card.title}
            className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ${
              index === active ? "w-5 bg-primary" : "w-1.5 bg-white/25"
            }`}
          />
        ))}
      </div>
    </div>
  );
}
