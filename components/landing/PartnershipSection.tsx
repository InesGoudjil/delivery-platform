"use client";

import React, { useRef, useState } from "react";
import { Star, Film, Share2, ArrowRight, Loader2, Gift, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { ScrollReveal } from "@/components/ui/motion";
import { TypographyH2, TypographyH3, TypographyP } from "@/components/ui/typography";
import { toast } from "sonner";
import { submitPartnershipAction } from "@/app/actions/inquiries";
import {
  TurnstileWidget,
  isCaptchaEnabled,
  type TurnstileHandle,
} from "@/components/security/turnstile-widget";

const PERKS = [
  {
    icon: Film,
    title: "12 months of 70mm",
    desc: "Get the 70mm plan free for 12 months. Build your own client galleries, add your own branding, and use it across your workflow and tutorials.",
  },
  {
    icon: Share2,
    title: "Referral commission",
    desc: "Feature CineSpace in your videos, editing tutorials, or behind-the-scenes — and earn a commission for every creator you bring in.",
  },
  {
    icon: Gift,
    title: "Audience promo code",
    desc: "Give your followers an exclusive discount — a free month of any plan with your own promo code.",
  },
  {
    icon: RotateCcw,
    title: "Renews free",
    desc: "Keep inspiring your community and driving sign-ups. If the review near the end of your 12 months goes well, your 70mm plan renews free.",
  },
];

export function PartnershipSection() {
  const [open, setOpen] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const captchaRef = useRef<TurnstileHandle>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [platform, setPlatform] = useState("");
  const [socialHandle, setSocialHandle] = useState("");
  const [portfolioUrl, setPortfolioUrl] = useState("");
  const [otherLinks, setOtherLinks] = useState("");
  const [whyPartner, setWhyPartner] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const [{ safeValidate }, { submitPartnershipSchema }] = await Promise.all([
      import("@/lib/validations/common"),
      import("@/lib/validations/inquiries"),
    ]);
    const validated = safeValidate(submitPartnershipSchema, {
      fullName,
      email,
      platform,
      socialHandle,
      portfolioUrl,
      otherLinks: otherLinks || undefined,
      whyPartner: whyPartner || undefined,
    });

    if (!validated.success) {
      toast.error(validated.error);
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await submitPartnershipAction(validated.data, captchaToken);
      captchaRef.current?.reset();

      if (!res.success) {
        toast.error(res.error || "Failed to submit application.");
        return;
      }

      setSubmitted(true);
      toast.success("Partnership application submitted successfully!");
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Something went wrong.";
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <section id="partnership">
      <ScrollReveal>
        <div className="liquid-glass rounded-[24px] p-6 sm:p-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5 space-y-4 text-left">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/12 px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                <Star className="size-3 fill-current" />
                The CineSpace partnership
              </span>
              <TypographyH2
                color="white"
                className="text-2xl sm:text-4xl font-extrabold tracking-[-0.03em] leading-[1.08]"
              >
                Partner with us.
              </TypographyH2>
              <TypographyP color="muted" className="text-sm text-slate-300/80 leading-relaxed">
                Help your audience deliver like a studio. Partner with CineSpace to give your community a premium client-delivery workflow — and earn for your influence.
              </TypographyP>
              <ul className="space-y-2 text-[15px] text-slate-200 md:hidden">
                {PERKS.slice(0, 3).map(({ icon: Icon, title }) => (
                  <li key={title} className="flex items-center gap-2.5">
                    <Icon className="size-4 shrink-0 text-primary" />
                    {title}
                  </li>
                ))}
              </ul>
              <div className="pt-1">
                <Button
                  type="button"
                  onClick={() => setOpen(true)}
                  className="rounded-full bg-white text-[#0B0D12] hover:bg-slate-200 px-6 py-3 h-auto text-xs font-semibold tracking-tight cursor-pointer max-md:h-12 max-md:w-full max-md:text-base"
                >
                  Apply as a partner
                  <ArrowRight className="ml-2 size-3.5" />
                </Button>
              </div>
            </div>

            <div className="lg:col-span-7 hidden md:grid grid-cols-2 gap-3.5 text-left">
              {PERKS.map((perk) => {
                const Icon = perk.icon;
                return (
                  <div
                    key={perk.title}
                    className="rounded-xl border border-white/[0.08] bg-[#0B0D12]/65 p-4 space-y-2.5"
                  >
                    <div className="flex size-8 items-center justify-center rounded-lg bg-primary/12 border border-primary/25 text-primary">
                      <Icon className="size-4" />
                    </div>
                    <TypographyH3 color="white" className="text-sm font-semibold">
                      {perk.title}
                    </TypographyH3>
                    <p className="text-xs text-slate-400 leading-relaxed">{perk.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </ScrollReveal>

      {/* Solid high-contrast application modal for crisp form readability */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          size="2xl"
          className="bg-[#11141C] border border-white/[0.12] text-white p-6 sm:p-8 max-h-[90dvh] overflow-y-auto"
        >
          <DialogHeader className="text-left">
            <DialogTitle className="text-xl font-bold text-white font-display">
              Partner Program Application
            </DialogTitle>
            <DialogDescription className="text-slate-400 text-xs sm:text-sm">
              12 months of free 70mm access, referral commissions, and a free-month promo code for your audience.
            </DialogDescription>
          </DialogHeader>

          {submitted ? (
            <div className="rounded-xl bg-[#86b98f]/12 border border-[#86b98f]/35 p-6 text-center space-y-2 my-4">
              <h4 className="text-base font-bold text-[#86b98f]">
                Application Received
              </h4>
              <p className="text-sm text-slate-200">
                Thank you for applying to the CineSpace Partner Program. Our team will review your application and reach out within 24–48 hours.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4 text-xs text-slate-300 mt-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                    Full Name *
                  </label>
                  <input
                    required
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your name"
                    className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white placeholder-slate-500 focus:border-primary focus:outline-none transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                    Email Address *
                  </label>
                  <input
                    required
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@email.com"
                    className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white placeholder-slate-500 focus:border-primary focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                    Primary Platform *
                  </label>
                  <select
                    required
                    value={platform}
                    onChange={(e) => setPlatform(e.target.value)}
                    className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white focus:border-primary focus:outline-none transition-colors"
                  >
                    <option value="">Select platform</option>
                    <option value="youtube">YouTube</option>
                    <option value="instagram">Instagram</option>
                    <option value="tiktok">TikTok</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                    Social Handle *
                  </label>
                  <input
                    required
                    type="text"
                    value={socialHandle}
                    onChange={(e) => setSocialHandle(e.target.value)}
                    placeholder="@yourhandle"
                    className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white placeholder-slate-500 focus:border-primary focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                    Portfolio / Work Examples *
                  </label>
                  <input
                    required
                    type="text"
                    value={portfolioUrl}
                    onChange={(e) => setPortfolioUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white placeholder-slate-500 focus:border-primary focus:outline-none transition-colors"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                    Other Relevant Links
                  </label>
                  <input
                    type="text"
                    value={otherLinks}
                    onChange={(e) => setOtherLinks(e.target.value)}
                    placeholder="Optional"
                    className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white placeholder-slate-500 focus:border-primary focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block font-mono uppercase tracking-wider text-slate-300 text-[11px]">
                  Why do you want to partner with us?
                </label>
                <textarea
                  rows={3}
                  value={whyPartner}
                  onChange={(e) => setWhyPartner(e.target.value)}
                  placeholder="Tell us about your audience..."
                  className="w-full rounded-xl border border-white/[0.12] bg-[#0B0D12] px-3.5 py-2.5 text-base md:text-sm text-white placeholder-slate-500 focus:border-primary focus:outline-none transition-colors resize-none"
                />
              </div>

              <div className="flex items-start gap-2.5 pt-1">
                <input
                  required
                  type="checkbox"
                  id="partner-agree"
                  className="mt-0.5 size-4 accent-primary rounded border-white/10"
                />
                <label
                  htmlFor="partner-agree"
                  className="text-[11px] leading-relaxed text-slate-400"
                >
                  I understand the partnership includes 12 months of 70mm access, with a review near the end of the term based on content engagement and referrals.
                </label>
              </div>

              <div className="pt-2 space-y-3">
                <TurnstileWidget
                  ref={captchaRef}
                  action="partnership"
                  onToken={setCaptchaToken}
                />
                <Button
                  type="submit"
                  disabled={isSubmitting || (isCaptchaEnabled() && !captchaToken)}
                  className="w-full rounded-full bg-white text-[#0B0D12] hover:bg-slate-200 py-3.5 text-xs font-semibold tracking-tight cursor-pointer h-auto flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : null}
                  {isSubmitting ? "Submitting application..." : "Submit application"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
