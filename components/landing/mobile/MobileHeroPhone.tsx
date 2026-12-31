"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useInView, useReducedMotion } from "framer-motion";
import { BellRing, Check, Link2, Play } from "lucide-react";

const STEPS = [
  { label: "Send", caption: "Send one private link on WhatsApp." },
  { label: "Watch", caption: "It opens in one tap. No app, no login." },
  { label: "Approve", caption: "They sign off, and you hear about it right away." },
] as const;

/** How long the chat, then the delivery page, stay up before the story moves on. */
const STEP_MS = [2600, 2800];

/**
 * The phone layout's hero picture: what a client sees, from the WhatsApp message to the approval.
 * It plays once when it scrolls into view, then stays on the approval. Any tap takes over.
 */
export function MobileHeroPhone() {
  const ref = useRef<HTMLDivElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.7 });
  const reducedMotion = useReducedMotion();
  const [step, setStep] = useState(0);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!inView || touched || reducedMotion || step >= STEPS.length - 1) return;
    const timer = setTimeout(() => setStep(step + 1), STEP_MS[step]);
    return () => clearTimeout(timer);
  }, [inView, touched, reducedMotion, step]);

  const goTo = (next: number) => {
    setTouched(true);
    setStep(next);
  };

  const approved = step === 2;
  const screenClass = (shown: boolean, offset: string) =>
    `absolute inset-0 flex flex-col transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none ${
      shown ? "opacity-100" : `pointer-events-none opacity-0 ${offset}`
    }`;

  return (
    <div ref={ref} className="mx-auto w-full max-w-sm">
      <div className="relative mx-auto w-[268px]">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-10 -z-10 bg-[radial-gradient(ellipse_at_center,rgba(245,85,29,0.28)_0%,transparent_68%)]"
        />
        <div className="rounded-[42px] border border-white/[0.16] bg-[#1a1c22] p-2 shadow-2xl shadow-black/60">
          <div className="relative h-[500px] overflow-hidden rounded-[34px] bg-[#0b141a] text-left">
            {/* 1. The message, on the client's phone */}
            <div inert={step !== 0} className={screenClass(step === 0, "-translate-x-6")}>
              <div className="flex items-center gap-2.5 bg-[#1f2c34] px-4 pt-6 pb-3">
                <span className="flex size-9 items-center justify-center rounded-full bg-primary text-xs font-black text-[#0B0D12]">
                  NF
                </span>
                <div>
                  <p className="text-sm font-semibold text-white">Noir Films</p>
                  <p className="text-xs text-slate-400">online</p>
                </div>
              </div>
              <div className="flex flex-1 flex-col gap-3 px-3 pt-3">
                <span className="mx-auto rounded-lg bg-[#1f2c34] px-2.5 py-1 text-xs text-slate-400">Today</span>
                <button
                  type="button"
                  onClick={() => goTo(1)}
                  className="w-full rounded-2xl rounded-tl-sm bg-[#1f2c34] p-1.5 text-left transition-transform duration-150 active:scale-[0.98]"
                >
                  <span className="block overflow-hidden rounded-xl bg-[#16212a]">
                    <span className="relative block aspect-[4/3]">
                      <Image src="/images/img-concert.webp" alt="" fill sizes="240px" className="object-cover" />
                    </span>
                    <span className="block px-3 py-2.5">
                      <span className="block text-sm font-semibold text-white">Live Concert Film</span>
                      <span className="mt-0.5 flex items-center gap-1 text-xs text-slate-400">
                        <Link2 className="size-3 shrink-0" />
                        cinespace.pro
                      </span>
                    </span>
                  </span>
                  <span className="block px-2 pt-2.5 text-sm leading-snug text-slate-100">
                    Hi Aisha, your film is ready. Tap to watch and approve.
                  </span>
                  <span className="block px-2 pb-1 text-right text-xs text-slate-400">18:45</span>
                </button>
              </div>
            </div>

            {/* 2 and 3. The delivery page, before and after the approval */}
            <div inert={step === 0} className={`${screenClass(step > 0, "translate-x-6")} bg-[#0B0D12]`}>
              <div className="relative h-[290px] shrink-0">
                <Image src="/images/img-concert.webp" alt="" fill sizes="260px" className="object-cover" />
                <div className="absolute inset-0 bg-gradient-to-t from-[#0B0D12] via-[#0B0D12]/10 to-[#0B0D12]/55" />
                <p className="absolute top-6 left-4 text-xs font-bold tracking-[0.14em] text-white">NOIR FILMS</p>
                <span className="absolute top-1/2 left-1/2 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/25 bg-black/45">
                  <Play className="ml-0.5 size-5 fill-white text-white" />
                </span>
                <div className="absolute inset-x-4 bottom-2">
                  <p className="font-heading text-xl font-extrabold tracking-tight text-white">Live Concert Film</p>
                  <p className="mt-0.5 text-xs text-slate-300">Final cut · Version 3</p>
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between px-4 pt-3 pb-5">
                <div className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-2.5">
                  <p className="text-xs font-semibold text-white">
                    Aisha <span className="ml-1 font-mono font-normal text-primary">00:39</span>
                  </p>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-300">Love this shot. Keep it exactly like this.</p>
                </div>
                <button
                  type="button"
                  onClick={() => goTo(2)}
                  className={`flex h-12 w-full items-center justify-center gap-2 rounded-full text-sm font-semibold transition-[background-color,color,transform] duration-200 active:scale-[0.97] ${
                    approved ? "bg-[#86b98f] text-[#0B0D12]" : "bg-primary text-primary-foreground"
                  }`}
                >
                  <Check className="size-4 stroke-[2.5]" />
                  {approved ? "Approved" : "Approve"}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* What the studio gets once the client approves */}
        <div
          aria-hidden={!approved}
          className={`absolute inset-x-[-14px] top-14 flex items-center gap-3 rounded-2xl border border-white/[0.16] bg-[#1b1f29] px-3.5 py-3 text-left shadow-xl shadow-black/50 transition-[opacity,transform] delay-150 duration-300 ease-out motion-reduce:transition-none ${
            approved ? "opacity-100" : "pointer-events-none -translate-y-3 opacity-0"
          }`}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#86b98f]/20 text-[#86b98f]">
            <BellRing className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white">Aisha approved Version 3</p>
            <p className="text-xs text-slate-400">Your phone, a second later</p>
          </div>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-3 gap-2" role="group" aria-label="How a delivery works">
        {STEPS.map((item, index) => (
          <button
            key={item.label}
            type="button"
            aria-pressed={index === step}
            onClick={() => goTo(index)}
            className={`min-h-11 border-t-2 pt-2 text-sm font-semibold transition-colors duration-200 ${
              index <= step ? "border-primary" : "border-white/[0.14]"
            } ${index === step ? "text-white" : "text-slate-400"}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      <p className="mt-1.5 text-center text-sm text-slate-300">{STEPS[step].caption}</p>
    </div>
  );
}
