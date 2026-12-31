"use client";

import Image from "next/image";
import { ScrollReveal } from "@/components/ui/motion";
import {
  TypographyH2,
  TypographyH3,
  TypographyKicker,
  TypographyLead,
  TypographyP,
} from "@/components/ui/typography";

/**
 * "A look inside": the four product posters with their copy, taken as-is from the
 * waitlist page (Pedro asked for it on the landing page in place of the 3-step section).
 * Phones get the same posters as swipe cards in FeaturesSection (MobileFeatureCards) instead.
 * The posters live in public/images/waitlist (1080×1350).
 */
const ROWS = [
  {
    title: "Premium delivery links",
    body: "Send clients one branded link — share, manage, and deliver every cut and still inside a single cinematic page. No scattered folders, no WeTransfer clutter.",
    img: "/images/waitlist/links.webp",
    alt: "Premium delivery links",
  },
  {
    title: "Feedback & approvals",
    body: "Clients leave time-stamped comments pinned to the exact frame, and approve each asset — per cut or the whole project. Every sign-off tracked and locked.",
    img: "/images/waitlist/feedback.webp",
    alt: "Client timestamped feedback and approvals",
  },
  {
    title: "Add your brand",
    body: "Your logo, your accent colour, your name on every page. Clients experience your studio — not our software.",
    img: "/images/waitlist/brand.webp",
    alt: "Add your brand",
  },
  {
    title: "Customize portfolio & deliveries",
    body: "Control card size, layout, and aspect ratio — including a Pinterest-style mixed view. Shape both your portfolio and every delivery page exactly the way you want.",
    img: "/images/waitlist/control.webp",
    alt: "Customize portfolio and deliveries",
  },
];

export function ShowcaseSection() {
  return (
    <section id="look-inside" className="max-md:hidden">
      <ScrollReveal className="space-y-12 sm:space-y-16">
        <div className="max-w-2xl space-y-3 text-left">
          <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
            03 / A look inside
          </TypographyKicker>
          <TypographyH2
            color="white"
            className="text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] leading-[1.06]"
          >
            See how it{" "}
            <span className="text-slate-400">actually looks.</span>
          </TypographyH2>
          <TypographyLead className="text-base text-slate-300/80 leading-relaxed">
            A preview of the CineSpace experience — the real delivery pages your clients will open.
          </TypographyLead>
        </div>

        <div className="space-y-14 sm:space-y-20">
          {ROWS.map((row, i) => {
            // Alternate sides on desktop: poster right, then left. On phones the poster sits on top.
            const imageFirst = i % 2 === 1;
            return (
              <div
                key={row.title}
                className="grid grid-cols-1 md:grid-cols-2 gap-6 md:gap-12 lg:gap-16 items-center"
              >
                <div className={`space-y-3 text-left order-2 ${imageFirst ? "md:order-2" : "md:order-1"}`}>
                  <span className="font-mono text-[11px] font-semibold tracking-wider text-primary block">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <TypographyH3
                    color="white"
                    className="text-2xl sm:text-3xl font-extrabold tracking-[-0.02em]"
                  >
                    {row.title}
                  </TypographyH3>
                  <TypographyP color="muted" className="text-[15px] text-slate-300/80 leading-relaxed max-w-md">
                    {row.body}
                  </TypographyP>
                </div>

                <div className={`order-1 ${imageFirst ? "md:order-1" : "md:order-2"}`}>
                  <div className={`liquid-glass group rounded-[24px] p-1.5 sm:p-2 max-w-md mx-auto md:max-w-[440px] ${imageFirst ? "md:mr-0" : "md:ml-0"}`}>
                    <div className="relative overflow-hidden rounded-[18px] bg-[#0B0D12]">
                      <Image
                        src={row.img}
                        alt={row.alt}
                        width={1080}
                        height={1350}
                        sizes="(max-width: 768px) 100vw, 50vw"
                        className="h-auto w-full transition-transform duration-500 group-hover:scale-[1.02]"
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </ScrollReveal>
    </section>
  );
}
