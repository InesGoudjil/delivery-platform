"use client";

import React from "react";
import Image from "next/image";
import { ScrollReveal } from "@/components/ui/motion";
import {
  TypographyH2,
  TypographyH3,
  TypographyKicker,
  TypographyP,
} from "@/components/ui/typography";

const STEPS = [
  {
    code: "01 / INGEST",
    title: "Upload cuts, stills, or masters",
    description:
      "Drop in MP4 or ProRes exports. CineSpace transcodes adaptive HLS streams for instant playback while keeping your original master intact.",
    img: "/images/posts/shot-upload.webp",
  },
  {
    code: "02 / SCREEN",
    title: "Send a private /r/ link on WhatsApp",
    description:
      "Clients tap once and start watching—no account, no app. Timecoded notes, version swaps, and approvals stay attached to the cut.",
    img: "/images/posts/shot-link.webp",
  },
  {
    code: "03 / DELIVER",
    title: "Lock sign-off, hand off & archive",
    description:
      "Once approved, clients download the final package and you move the completed project into The Silo to keep active workspace storage free.",
    img: "/images/posts/shot-approve.webp",
  },
];

export function WorkflowSection() {
  return (
    <section id="pipeline">
      <ScrollReveal className="space-y-10">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 text-left">
          <div className="max-w-xl space-y-2.5">
            <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
              03 / Delivery Pipeline
            </TypographyKicker>
            <TypographyH2
              color="white"
              className="text-3xl sm:text-4xl font-extrabold tracking-[-0.03em] leading-[1.08]"
            >
              Export to signed-off master in three steps.
            </TypographyH2>
          </div>
          <p className="text-sm text-slate-400 max-w-sm">
            No scattered folders, no re-uploading to WeTransfer, no hunting for notes across chat threads.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 text-left">
          {STEPS.map((item) => (
            <div
              key={item.code}
              className="glass-card glass-card-interactive group rounded-[22px] p-5 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <span className="font-mono text-[11px] font-semibold tracking-wider text-primary block">
                  {item.code}
                </span>
                <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#0B0D12]">
                  <Image
                    src={item.img}
                    alt={item.title}
                    fill
                    sizes="(max-width: 768px) 100vw, 33vw"
                    className="object-cover opacity-85 transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <TypographyH3 color="white" className="text-base font-bold tracking-tight">
                  {item.title}
                </TypographyH3>
                <TypographyP color="muted" className="text-xs sm:text-[13px] text-slate-400 leading-relaxed">
                  {item.description}
                </TypographyP>
              </div>
            </div>
          ))}
        </div>
      </ScrollReveal>
    </section>
  );
}
