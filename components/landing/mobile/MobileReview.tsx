"use client";

import { useState } from "react";
import { Check, MessageCircle } from "lucide-react";

interface MobileReviewProps {
  title: string;
  poster: string;
  /** The looping player's address. Only mounted when `playing`. */
  videoSrc: string;
  playing: boolean;
  note: { author: string; text: string; timecode: string; /** 0 to 1 along the film. */ position: number };
}

/** The phone layout of the review demo: the film, one pinned comment and the approval. */
export function MobileReview({ title, poster, videoSrc, playing, note }: MobileReviewProps) {
  const [videoReady, setVideoReady] = useState(false);
  const [approved, setApproved] = useState(false);

  return (
    <div className="liquid-glass rounded-[24px] p-3 text-left">
      <div className="relative aspect-video w-full overflow-hidden rounded-[16px] bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element -- Cloudflare Stream poster sized remotely */}
        <img src={poster} alt={title} loading="lazy" className="absolute inset-0 size-full object-cover" />
        {playing && (
          <iframe
            src={videoSrc}
            title={title}
            loading="lazy"
            onLoad={() => setVideoReady(true)}
            allow="autoplay; encrypted-media"
            className={`pointer-events-none absolute inset-0 size-full border-none transition-opacity duration-700 ${
              videoReady ? "opacity-100" : "opacity-0"
            }`}
          />
        )}
      </div>

      <div className="px-2 pt-4 pb-2">
        <p className="text-lg leading-snug font-bold text-white">{title}</p>
        <p className="mt-0.5 text-sm text-slate-400">Version 3 · Final cut</p>

        {/* Where on the film the comment sits */}
        <div aria-hidden="true" className="relative mt-5 h-1 rounded-full bg-white/[0.14]">
          <div className="h-full rounded-full bg-primary" style={{ width: `${note.position * 100}%` }} />
          <span
            className="absolute top-1/2 size-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[#0B0D12] bg-primary ring-2 ring-primary"
            style={{ left: `${note.position * 100}%` }}
          />
        </div>

        <div className="mt-4 rounded-2xl border border-white/[0.1] bg-[#0B0D12]/70 p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-white">
              <MessageCircle className="size-4 text-primary" />
              {note.author}
            </p>
            <span className="font-mono text-xs text-primary">{note.timecode}</span>
          </div>
          <p className="mt-2 text-[15px] leading-relaxed text-slate-200">{note.text}</p>
        </div>

        <button
          type="button"
          aria-pressed={approved}
          onClick={() => setApproved((value) => !value)}
          className={`mt-4 flex h-13 w-full items-center justify-center gap-2 rounded-full text-base font-semibold transition-[background-color,color,transform] duration-200 active:scale-[0.98] ${
            approved ? "bg-[#86b98f] text-[#0B0D12]" : "bg-primary text-primary-foreground"
          }`}
        >
          <Check className="size-5 stroke-[2.5]" />
          {approved ? "Version 3 approved" : "Approve this cut"}
        </button>
        <p className="mt-2.5 text-center text-sm text-slate-400" aria-live="polite">
          {approved ? "Timestamped and locked. Tap again to undo." : "Try it. This is your client's button."}
        </p>
      </div>
    </div>
  );
}
