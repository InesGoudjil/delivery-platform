"use client";

import React from "react";
import { SILO_ON_SALE, joinPlanNames } from "@/lib/billing/plan-copy";
import { Lock, HardDrive, RotateCcw, Clock, ShieldCheck, Archive } from "lucide-react";
import { ScrollReveal } from "@/components/ui/motion";
import { TypographyH2, TypographyLead } from "@/components/ui/typography";

interface SiloSectionProps {
  /** The plans that include The Silo, from their features. */
  planNames: string[];
}

const VAULT_PROJECTS = [
  {
    name: "Dubai_Auto_Launch_2026",
    size: "184 GB",
    spec: "ProRes 422 HQ + Stems",
    state: "archived",
  },
  {
    name: "Atelier_SS26_Campaign",
    size: "112 GB",
    spec: "4K Master + Selects",
    state: "archived",
  },
  {
    name: "Desert_Session_Docu",
    size: "248 GB",
    spec: "RAW + Locked Cut",
    state: "restoring · 14h left",
  },
];

export function SiloSection({ planNames }: SiloSectionProps) {
  return (
    <section id="silo" className="relative">
      {/* Controlled tungsten ambient wash behind The Silo */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -right-16 top-1/2 -z-10 h-96 w-96 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(245,85,29,0.14)_0%,transparent_70%)] blur-3xl"
      />

      <ScrollReveal>
        <div className="liquid-glass rounded-[26px] p-6 sm:p-10 lg:p-12">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            {/* Left: Long-form copy on solid high-contrast surface */}
            <div className="lg:col-span-6 space-y-4 md:space-y-6 text-left">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/12 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                  <Lock className="size-3" />
                  Secure archive
                </span>
                {!SILO_ON_SALE && (
                  <span className="rounded-full border border-white/[0.12] bg-white/[0.04] px-3 py-1 font-mono text-[11px] uppercase tracking-wider text-slate-400">
                    Coming soon
                  </span>
                )}
              </div>

              <div className="space-y-3">
                <TypographyH2
                  color="white"
                  className="text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] leading-[1.06]"
                >
                  The Silo
                </TypographyH2>
                <TypographyLead className="text-base text-slate-300/80 leading-relaxed">
                  Delivered a project? Move it to The Silo: secure cold storage that frees up your active space and brings your work back in 12–48 hours when a client returns.
                </TypographyLead>
              </div>

              <div className="flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-bold text-white font-display tracking-tight">
                  $89
                </span>
                <span className="font-mono text-xs text-slate-400 uppercase">
                  / TB / Year
                </span>
              </div>

              <div className="hidden md:grid grid-cols-3 gap-3 pt-1">
                {[
                  {
                    icon: Archive,
                    title: "Free up your space",
                    desc: "Archive finished, client-approved work so your active storage stays clear for new projects.",
                  },
                  {
                    icon: ShieldCheck,
                    title: "Safe for the long haul",
                    desc: "Your deliverables sit in secure long-term storage. Nothing lost, nothing expiring.",
                  },
                  {
                    icon: Clock,
                    title: "Restore anytime",
                    desc: "Need it back? Pull a project out of The Silo in 12–48 hours, free within fair use.",
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <div
                      key={item.title}
                      className="rounded-xl border border-white/[0.08] bg-[#0B0D12]/65 p-3.5 space-y-1.5"
                    >
                      <Icon className="size-4 text-primary" />
                      <p className="text-xs font-semibold text-white">{item.title}</p>
                      <p className="text-[11px] text-slate-400 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  );
                })}
              </div>

              <p className="font-mono text-[11px] text-slate-500 max-md:font-sans max-md:text-xs max-md:text-slate-400 leading-relaxed">
                {planNames.length > 0 ? `Available on ${joinPlanNames(planNames)} · ` : ""}
                $89/yr per TB · Free restores up to 50% of your Silo storage per year; $15 per 100 GB beyond fair use.
              </p>
            </div>

            {/* Right: Smoked-glass vault telemetry card */}
            <div className="hidden md:block lg:col-span-6">
              <div className="glass-card rounded-2xl p-5 sm:p-6 space-y-5 text-left">
                <div className="flex items-center justify-between border-b border-white/[0.1] pb-4">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-8 items-center justify-center rounded-lg bg-primary/15 border border-primary/30 text-primary">
                      <HardDrive className="size-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-white">Studio Vault · 1.0 TB</p>
                      <p className="font-mono text-[10px] text-slate-400">
                        544 GB archived · 480 GB available
                      </p>
                    </div>
                  </div>
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-[#86b98f]/15 border border-[#86b98f]/30 px-2.5 py-0.5 font-mono text-[10px] text-[#86b98f]">
                    <span className="size-1.5 rounded-full bg-[#86b98f]" />
                    LOCKED
                  </span>
                </div>

                {/* Meter */}
                <div className="space-y-2">
                  <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div className="h-full w-[53%] rounded-full bg-primary" />
                  </div>
                  <div className="flex justify-between font-mono text-[10px] text-slate-400">
                    <span>ACTIVE WORKSPACE: 82 GB FREE</span>
                    <span>SILO: 53% USED</span>
                  </div>
                </div>

                {/* Vaulted rooms */}
                <div className="space-y-2.5">
                  {VAULT_PROJECTS.map((project) => (
                    <div
                      key={project.name}
                      className="flex items-center justify-between gap-3 rounded-xl bg-[#0B0D12]/80 border border-white/[0.08] px-3.5 py-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-mono text-xs font-medium text-white">
                          {project.name}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400 mt-0.5">
                          {project.size} · {project.spec}
                        </p>
                      </div>
                      <span className="shrink-0 inline-flex items-center gap-1.5 rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 font-mono text-[10px] text-slate-200">
                        <RotateCcw className="size-3 text-primary" />
                        {project.state}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </ScrollReveal>
    </section>
  );
}
