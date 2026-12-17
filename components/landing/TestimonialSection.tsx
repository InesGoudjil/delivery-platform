import { ScrollReveal } from "@/components/ui/motion";

const DISCIPLINES = [
  "Commercial Directors",
  "Post-Production Houses",
  "Colorists & Editors",
  "Fashion & Brand Studios",
  "Agency Producers",
  "Luxury Wedding Filmmakers",
];

export function TestimonialSection() {
  return (
    <section aria-label="Built for production teams">
      <ScrollReveal>
        <div className="border-y border-white/[0.08] py-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-left">
          <span className="font-mono text-[11px] uppercase tracking-[0.2em] text-slate-500 shrink-0">
            Used across production
          </span>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs sm:text-[13px] font-medium text-slate-300">
            {DISCIPLINES.map((discipline) => (
              <span key={discipline} className="inline-flex items-center gap-2">
                <span className="size-1 rounded-full bg-primary" />
                {discipline}
              </span>
            ))}
          </div>
        </div>
      </ScrollReveal>
    </section>
  );
}
