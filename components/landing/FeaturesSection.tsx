"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  Download,
  Eye,
  Film,
  Link2,
  Lock,
  Palette,
  Send,
  ShieldCheck,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { joinPlanNames } from "@/lib/billing/plan-copy";
import { formatTimecode } from "@/lib/timecode";
import { AppImage } from "@/components/ui/app-image";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  TypographyH2,
  TypographyH3,
  TypographyH4,
  TypographyLead,
  TypographyP,
  TypographyKicker,
} from "@/components/ui/typography";
import { ScrollReveal } from "@/components/ui/motion";
import { MobileFeatureCards } from "@/components/landing/mobile/MobileFeatureCards";
import { MobileReview } from "@/components/landing/mobile/MobileReview";
import { DESKTOP_QUERY, PHONE_QUERY, useDeferredVideo } from "@/components/landing/use-deferred-video";
import { LightboxVersionBar } from "@/components/workspaces/asset-lightbox/lightbox-version-bar";
import { LightboxFeedbackDrawer } from "@/components/workspaces/asset-lightbox/lightbox-feedback-drawer";
import type {
  AssetVersionItem,
  FeedbackItem,
} from "@/components/workspaces/asset-lightbox/types";

const GALA_STREAM_ID = "2dd443c13a06ccf556141d361dd4ea42";
const GALA_STREAM_HOST = "customer-e4gy5xqx2lpazu5e.cloudflarestream.com";
const GALA_POSTER = `https://${GALA_STREAM_HOST}/${GALA_STREAM_ID}/thumbnails/thumbnail.jpg?time=1s&height=720`;
const GALA_LOOP = `https://${GALA_STREAM_HOST}/${GALA_STREAM_ID}/iframe?autoplay=true&loop=true&muted=true&controls=false&preload=true&poster=${encodeURIComponent(GALA_POSTER)}`;

const IMG_CONCERT = "/images/img-concert.webp";
const IMG_FASHION = "/images/img-fashion.webp";
const IMG_CITY = "/images/img-city.webp";
const IMG_CAR = "/images/img-car.webp";

const DEMO_VERSIONS: AssetVersionItem[] = [
  {
    id: "ver-1",
    versionNumber: 1,
    rawFileUrl: GALA_LOOP,
    thumbnailUrl: IMG_CAR,
    durationSeconds: 84,
    fileSizeBytes: 64_000_000,
    transcodingStatus: "ready",
    isActiveVersion: false,
    createdAt: "2026-12-10T10:00:00.000Z",
  },
  {
    id: "ver-2",
    versionNumber: 2,
    rawFileUrl: GALA_LOOP,
    thumbnailUrl: IMG_FASHION,
    durationSeconds: 84,
    fileSizeBytes: 76_000_000,
    transcodingStatus: "ready",
    isActiveVersion: false,
    createdAt: "2026-12-12T14:30:00.000Z",
  },
  {
    id: "ver-3",
    versionNumber: 3,
    rawFileUrl: GALA_LOOP,
    thumbnailUrl: GALA_POSTER,
    durationSeconds: 84,
    fileSizeBytes: 91_674_351,
    transcodingStatus: "ready",
    isActiveVersion: true,
    createdAt: "2026-12-14T18:15:00.000Z",
  },
];

const VERSION_META: Record<string, { fileSize: string; subtitle: string }> = {
  "ver-1": { fileSize: "64 MB", subtitle: "Rough Cut" },
  "ver-2": { fileSize: "76 MB", subtitle: "Color Grade" },
  "ver-3": { fileSize: "88 MB", subtitle: "Final Cut" },
};

const INITIAL_FEEDBACK: FeedbackItem[] = [
  {
    id: "note-1",
    assetVersionId: "ver-3",
    authorName: "Tariq Al-Mansoor",
    commentText:
      "Trim 12 frames before the opening reveal so the cut hits right on the beat.",
    timestampSeconds: 8.5,
    createdAt: "2026-12-14T18:20:00.000Z",
    isResolved: true,
    canModify: true,
    replies: [
      {
        id: "reply-1",
        feedbackId: "note-1",
        authorName: "Pedro Silva",
        commentText: "Tightened by 12 frames in V3 and locked audio sync.",
        createdAt: "2026-12-14T18:35:00.000Z",
        canModify: true,
      },
    ],
  },
  {
    id: "note-2",
    assetVersionId: "ver-3",
    authorName: "Aisha Omar",
    commentText:
      "Color grade on this wide shot matches the print stills—locked for master.",
    timestampSeconds: 39.6,
    createdAt: "2026-12-14T18:45:00.000Z",
    isResolved: true,
    canModify: true,
    replies: [],
  },
  {
    id: "note-3",
    assetVersionId: "ver-3",
    authorName: "Layla Haddad",
    commentText: "Hold the end slate 1.5s longer before fade to black.",
    timestampSeconds: 70,
    createdAt: "2026-12-14T19:02:00.000Z",
    isResolved: false,
    canModify: true,
    replies: [],
  },
  {
    id: "note-4",
    assetVersionId: "ver-2",
    authorName: "Layla Haddad",
    commentText: "Warm the highlights on the silk fabric by +5% to match the print campaign.",
    timestampSeconds: 14.2,
    createdAt: "2026-12-12T15:10:00.000Z",
    isResolved: true,
    canModify: true,
    replies: [],
  },
  {
    id: "note-5",
    assetVersionId: "ver-1",
    authorName: "Tariq Al-Mansoor",
    commentText: "Swap to the wide tracking shot from Take 4 on this transition.",
    timestampSeconds: 20,
    createdAt: "2026-12-10T12:15:00.000Z",
    isResolved: true,
    canModify: true,
    replies: [],
  },
];

/** The one comment the phone layout shows: the same words as note-2 above. */
const PHONE_NOTE = {
  author: "Aisha Omar",
  text: "Color grade on this wide shot matches the print stills—locked for master.",
  timecode: formatTimecode(39.6, 24),
  position: 39.6 / 84,
};

const BRAND_THEMES = [
  { name: "Cinema Orange", hex: "#f5551d", studio: "NOIR FILMS" },
  { name: "Warm Brass", hex: "#d4a359", studio: "ATELIER LUXE" },
  { name: "Sage", hex: "#86b98f", studio: "OASIS STUDIO" },
  { name: "Steel Blue", hex: "#60a5fa", studio: "KINETIC POST" },
];

interface FeaturesSectionProps {
  demoHref?: string;
  brandingPlanNames?: string[];
  passwordPlanNames?: string[];
}

export function FeaturesSection({
  demoHref,
  brandingPlanNames = [],
  passwordPlanNames = [],
}: FeaturesSectionProps) {
  const startLoop = useDeferredVideo(DESKTOP_QUERY, 2200);
  const startPhoneLoop = useDeferredVideo(PHONE_QUERY, 2200);
  const [loopReady, setLoopReady] = useState(false);
  const [selectedVersionId, setSelectedVersionId] = useState<string>("ver-3");
  const [allFeedback, setAllFeedback] = useState<FeedbackItem[]>(INITIAL_FEEDBACK);
  const [activeCommentId, setActiveCommentId] = useState<string | null>("note-2");
  const [currentTimeSeconds, setCurrentTimeSeconds] = useState<number>(39.6);
  const [isApproved, setIsApproved] = useState<boolean>(true);
  const [watermarkOn, setWatermarkOn] = useState<boolean>(false);
  const [brandThemeIdx, setBrandThemeIdx] = useState(0);

  const currentVersion =
    DEMO_VERSIONS.find((v) => v.id === selectedVersionId) ?? DEMO_VERSIONS[2];
  const meta = VERSION_META[currentVersion.id] ?? VERSION_META["ver-3"];
  const currentVersionFeedback = allFeedback.filter(
    (f) => f.assetVersionId === currentVersion.id
  );
  const currentCutTimecode = formatTimecode(currentTimeSeconds, 24);
  const brandTheme = BRAND_THEMES[brandThemeIdx];

  const handleAddFeedback = (text: string, attachTime = true) => {
    const newNote: FeedbackItem = {
      id: `demo-note-${Date.now()}`,
      assetVersionId: currentVersion.id,
      authorName: "Guest Reviewer",
      commentText: text,
      timestampSeconds: attachTime ? currentTimeSeconds : null,
      createdAt: new Date().toISOString(),
      isResolved: false,
      canModify: true,
      replies: [],
    };
    setAllFeedback((prev) => [...prev, newNote]);
    setActiveCommentId(newNote.id);
  };

  const handleAddReply = (feedbackId: string, text: string) => {
    setAllFeedback((prev) =>
      prev.map((item) =>
        item.id === feedbackId
          ? {
              ...item,
              replies: [
                ...(item.replies ?? []),
                {
                  id: `demo-reply-${Date.now()}`,
                  feedbackId,
                  authorName: "Guest Reviewer",
                  commentText: text,
                  createdAt: new Date().toISOString(),
                  canModify: true,
                },
              ],
            }
          : item
      )
    );
  };

  const handleToggleResolve = (feedbackId: string, currentResolved: boolean) => {
    setAllFeedback((prev) =>
      prev.map((item) =>
        item.id === feedbackId ? { ...item, isResolved: !currentResolved } : item
      )
    );
  };

  const handleEditFeedback = (feedbackId: string, newText: string) => {
    setAllFeedback((prev) =>
      prev.map((item) =>
        item.id === feedbackId
          ? { ...item, commentText: newText, updatedAt: new Date().toISOString() }
          : item
      )
    );
  };

  const handleDeleteFeedback = (feedbackId: string) => {
    setAllFeedback((prev) => prev.filter((item) => item.id !== feedbackId));
  };

  return (
    <TooltipProvider delay={150}>
      <div className="space-y-20 md:space-y-32">
        {/* ================================================================= */}
        {/* SECTION A: CLIENT REVIEW & SIGN-OFF (REAL ASSET-LIGHTBOX LAYOUT)  */}
        {/* ================================================================= */}
        <section id="review" className="relative">
          <ScrollReveal className="space-y-7 md:space-y-10">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3 text-left">
                <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
                  <span className="max-md:hidden">01 / </span>Feedback &amp; approval
                </TypographyKicker>
                <TypographyH2
                  color="white"
                  className="text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] leading-[1.06]"
                >
                  Feedback{" "}
                  <span className="text-slate-400">without the chaos.</span>
                </TypographyH2>
                <TypographyLead className="text-base text-slate-300/80 leading-relaxed">
                  Clients watch each cut, leave notes, and compare versions — and every approval is timestamped and locks that version.
                </TypographyLead>
              </div>

              {demoHref && (
                <Link
                  href={demoHref}
                  className="inline-flex items-center gap-2 text-sm font-semibold text-white hover:text-primary transition-colors shrink-0 max-md:min-h-11 max-md:-my-3"
                >
                  Open the live demo
                  <ArrowRight className="size-4" />
                </Link>
              )}
            </div>

            {/* Phones: one film, one pinned comment, one button */}
            <div className="md:hidden">
              <MobileReview
                title="Gala Event, Al Habtoor Hotel Dubai"
                poster={GALA_POSTER}
                videoSrc={GALA_LOOP}
                playing={startPhoneLoop}
                note={PHONE_NOTE}
              />
            </div>

            {/* Real AssetLightbox vertical composition inside liquid-glass frame */}
            <div className="liquid-glass mx-auto max-w-5xl rounded-[24px] p-4 sm:p-6 hidden md:flex flex-col gap-4 text-left">
              {/* 1. Lightbox Header */}
              <div className="flex items-start justify-between gap-4 pb-1">
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-semibold text-primary tracking-wide flex items-center gap-1.5">
                    <span>Video · {meta.fileSize}</span>
                    <span className="text-zinc-500">·</span>
                    <span className="text-zinc-400 font-normal">Event Film</span>
                  </div>
                  <TypographyH3
                    color="white"
                    className="font-bold text-xl sm:text-2xl tracking-tight truncate mt-0.5"
                  >
                    Gala Event, Al Habtoor Hotel Dubai
                  </TypographyH3>
                </div>

                <button
                  type="button"
                  onClick={() => setWatermarkOn((w) => !w)}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer shrink-0 ${
                    watermarkOn
                      ? "border-primary/50 bg-primary/15 text-primary"
                      : "border-white/[0.12] bg-white/[0.04] text-slate-300 hover:text-white"
                  }`}
                >
                  <Eye className="size-3.5" />
                  <span>Watermark {watermarkOn ? "On" : "Off"}</span>
                </button>
              </div>

              {/* 2. Looping Media Player Stage (matches LightboxPlayerStage) */}
              <div className="relative aspect-[16/9] w-full rounded-2xl overflow-hidden bg-black/80 border border-white/10 shadow-xl">
                {/* eslint-disable-next-line @next/next/no-img-element -- Cloudflare Stream poster sized remotely */}
                <img
                  src={GALA_POSTER}
                  loading="lazy"
                  alt="Gala Event, Al Habtoor Hotel Dubai"
                  className="absolute inset-0 h-full w-full object-cover"
                />
                {startLoop && (
                  <iframe
                    src={GALA_LOOP}
                    onLoad={() => setLoopReady(true)}
                    className={`absolute inset-0 h-full w-full border-none pointer-events-none transition-opacity duration-700 ${
                      loopReady ? "opacity-100" : "opacity-0"
                    }`}
                    allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;"
                    allowFullScreen
                    title="Gala Event, Al Habtoor Hotel Dubai"
                  />
                )}

                {watermarkOn && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#0B0D12]/25">
                    <div className="-rotate-12 select-none text-center opacity-60">
                      <p className="font-mono text-base sm:text-2xl font-bold tracking-[0.35em] text-white uppercase">
                        CLIENT PREVIEW · DO NOT DISTRIBUTE
                      </p>
                      <p className="font-mono text-[11px] tracking-[0.25em] text-slate-200 mt-1">
                        {currentCutTimecode}
                      </p>
                    </div>
                  </div>
                )}

                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/75 to-transparent" />
                <div className="pointer-events-none absolute bottom-3 right-3 rounded-md bg-black/75 border border-white/15 px-2.5 py-1 font-mono text-[11px] text-primary">
                  TC {currentCutTimecode}
                </div>
              </div>

              {/* 3. Real LightboxVersionBar */}
              <LightboxVersionBar
                versions={DEMO_VERSIONS}
                selectedVersionId={currentVersion.id}
                onSelectVersion={(verId) => {
                  setSelectedVersionId(verId);
                  const first = allFeedback.find((f) => f.assetVersionId === verId);
                  setActiveCommentId(first?.id ?? null);
                  if (typeof first?.timestampSeconds === "number") {
                    setCurrentTimeSeconds(first.timestampSeconds);
                  }
                }}
                allFeedback={allFeedback}
                canMakeActive
              />

              {/* 4. Exact AssetLightboxModal Action Buttons Row (Download & Approve) */}
              <div className="flex items-center gap-2.5 sm:gap-3 pt-1 flex-wrap w-full">
                <Button
                  type="button"
                  onClick={() =>
                    toast.info("On a live delivery link, this downloads the full 4.8 GB ProRes master.")
                  }
                  className="flex-1 sm:flex-none relative overflow-hidden inline-flex items-center justify-center gap-2 font-bold text-xs sm:text-sm tracking-wider uppercase rounded-xl sm:rounded-2xl px-5 sm:px-6 py-3 text-white transition-all duration-200 cursor-pointer shadow-lg hover:scale-[1.02] active:scale-[0.98] border border-[rgba(var(--acc2-rgb,255,138,69),0.55)] bg-gradient-to-b from-[rgba(var(--acc2-rgb,255,138,69),0.55)] via-[rgba(var(--acc-rgb,245,85,29),0.48)] to-[rgba(var(--acc-dk-rgb,175,50,15),0.6)] backdrop-blur-md shadow-[inset_0_1px_1px_rgba(255,255,255,0.4),0_8px_20px_-6px_rgba(var(--acc-rgb,245,85,29),0.55)] min-h-[44px] h-auto"
                >
                  <Download className="size-4 shrink-0" />
                  <span>DOWNLOAD</span>
                </Button>

                <Button
                  type="button"
                  onClick={() => setIsApproved((prev) => !prev)}
                  className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 font-bold text-xs sm:text-sm tracking-wider uppercase rounded-xl sm:rounded-2xl px-5 sm:px-6 py-3 transition-all duration-200 cursor-pointer backdrop-blur-md shadow-md hover:scale-[1.02] active:scale-[0.98] min-h-[44px] h-auto ${
                    isApproved
                      ? "bg-emerald-500/15 border border-emerald-500/40 text-emerald-400 hover:bg-amber-500/15 hover:border-amber-500/40 hover:text-amber-300"
                      : "bg-white/[0.07] hover:bg-white/[0.12] border border-white/20 hover:border-white/30 text-white"
                  }`}
                >
                  <Check className="size-4 stroke-[2.5] shrink-0" />
                  <span>
                    {isApproved ? "Approved · tap to undo" : "Approve this asset"}
                  </span>
                </Button>
              </div>

              {/* 5. Real LightboxFeedbackDrawer */}
              <div className="w-full pt-1">
                <LightboxFeedbackDrawer
                  key={currentVersion.id}
                  assetTitle="Gala Event, Al Habtoor Hotel Dubai"
                  isStill={false}
                  activeVersionNumber={currentVersion.versionNumber}
                  feedbackList={currentVersionFeedback}
                  activeCommentId={activeCommentId}
                  currentCutTimecode={currentCutTimecode}
                  onSelectComment={(commentId, timestamp) => {
                    setActiveCommentId(commentId);
                    if (typeof timestamp === "number") {
                      setCurrentTimeSeconds(timestamp);
                    }
                  }}
                  onAddFeedback={handleAddFeedback}
                  onAddReply={handleAddReply}
                  onToggleResolve={handleToggleResolve}
                  onEditFeedback={handleEditFeedback}
                  onDeleteFeedback={handleDeleteFeedback}
                />
              </div>
            </div>
          </ScrollReveal>
        </section>

        {/* ================================================================= */}
        {/* SECTION B: ASYMMETRIC BENTO FOR REAL PLATFORM WORKFLOWS           */}
        {/* ================================================================= */}
        <section id="workflows" className="relative">
          <ScrollReveal className="space-y-7 md:space-y-10">
            <div className="max-w-2xl space-y-3 text-left">
              <TypographyKicker className="font-mono text-[11px] tracking-[0.2em] block">
                <span className="max-md:hidden">02 / </span>Everything you send clients
              </TypographyKicker>
              <TypographyH2
                color="white"
                className="text-3xl sm:text-5xl font-extrabold tracking-[-0.03em] leading-[1.06]"
              >
                Built for studio workflows.
              </TypographyH2>
              <TypographyLead className="text-base text-slate-300/80 leading-relaxed">
                From private client reviews to branded delivery links and high-speed delivery — every tool you need in one place.
              </TypographyLead>
            </div>

            {/* Phones: these tiles and "A look inside" merged into cards to swipe */}
            <div className="md:hidden">
              <MobileFeatureCards
                brandingPlanNames={brandingPlanNames}
                passwordPlanNames={passwordPlanNames}
              />
            </div>

            <div className="hidden md:grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Tile 1 (7 cols): Multi-Link WhatsApp Delivery & Telemetry */}
              <div className="lg:col-span-7 glass-card glass-card-interactive rounded-[24px] p-6 sm:p-8 flex flex-col justify-between gap-7">
                <div className="space-y-2 text-left max-w-xl">
                  <TypographyKicker className="font-mono text-[11px] tracking-[0.16em] inline-flex items-center gap-1.5">
                    <Send className="size-3.5" />
                    Deliver on WhatsApp
                  </TypographyKicker>
                  <TypographyH3 color="white" className="text-2xl font-bold tracking-tight">
                    Meet clients where they already are.
                  </TypographyH3>
                  <TypographyP color="muted" className="text-sm text-slate-300/80 leading-relaxed">
                    Send a private link over WhatsApp — they open it in one tap, no account, no app. You&apos;re notified the moment they comment or approve.
                  </TypographyP>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D12]/70 p-4 space-y-3 text-left">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-white">
                        <Link2 className="size-3.5 text-primary" />
                        /r/k9mP4xQ2nR
                      </span>
                      <span className="rounded-full bg-[#86b98f]/15 border border-[#86b98f]/30 px-2 py-0.5 font-mono text-[10px] text-[#86b98f]">
                        Active
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      Recipient: <span className="text-slate-200">Aisha Omar (Client)</span>
                    </p>
                    <div className="grid grid-cols-2 gap-2 pt-1 font-mono text-[10px]">
                      {[
                        "Passcode: On",
                        "Comments: On",
                        "Approve: On",
                        "Download: Locked",
                      ].map((rule) => (
                        <span
                          key={rule}
                          className="rounded-lg bg-white/[0.04] border border-white/[0.07] px-2.5 py-1.5 text-slate-300"
                        >
                          {rule}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2.5 text-left">
                    {[
                      {
                        icon: Bell,
                        title: "Link opened via WhatsApp",
                        meta: "open_count: 4 · 2m ago",
                        color: "text-primary",
                      },
                      {
                        icon: CheckCircle2,
                        title: "V3 Final Cut approved",
                        meta: "Locked by Aisha Omar · 1m ago",
                        color: "text-[#86b98f]",
                      },
                      {
                        icon: Download,
                        title: "Master package downloaded",
                        meta: "ProRes 422 HQ · 4.8 GB",
                        color: "text-sky-400",
                      },
                    ].map((item) => {
                      const Icon = item.icon;
                      return (
                        <div
                          key={item.title}
                          className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#0B0D12]/70 px-3.5 py-2.5"
                        >
                          <Icon className={`size-4 shrink-0 ${item.color}`} />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-medium text-white">
                              {item.title}
                            </p>
                            <p className="truncate font-mono text-[10px] text-slate-400">
                              {item.meta}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Tile 2 (5 cols): White-label branded delivery link */}
              <div className="lg:col-span-5 liquid-glass rounded-[24px] p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div className="space-y-2 text-left">
                  <TypographyKicker className="font-mono text-[11px] tracking-[0.16em] inline-flex items-center gap-1.5">
                    <Palette className="size-3.5" />
                    The client experience
                  </TypographyKicker>
                  <TypographyH3 color="white" className="text-2xl font-bold tracking-tight">
                    A delivery link with your name on it.
                  </TypographyH3>
                  <TypographyP color="muted" className="text-sm text-slate-300/80 leading-relaxed">
                    Clients get a clean, branded page — every version, comments in one place, and a single tap to approve. No clutter, no confusion. Your logo, your colours: clients see your studio, not ours
                    {brandingPlanNames.length > 0
                      ? ` on ${joinPlanNames(brandingPlanNames)}`
                      : ""}
                    . Ad-free on every tier.
                  </TypographyP>
                </div>

                <div className="space-y-3.5">
                  <div className="rounded-2xl bg-[#11141C] border border-white/[0.1] p-4 space-y-3 text-left">
                    <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="flex size-6 items-center justify-center rounded-md text-[10px] font-black text-[#0B0D12]"
                          style={{ backgroundColor: brandTheme.hex }}
                        >
                          {brandTheme.studio.slice(0, 2)}
                        </span>
                        <span className="text-xs font-bold tracking-wider text-white font-heading">
                          {brandTheme.studio}
                        </span>
                      </div>
                      <span
                        className="rounded-full px-2.5 py-0.5 text-[10px] font-bold text-[#0B0D12]"
                        style={{ backgroundColor: brandTheme.hex }}
                      >
                        Approve Cut
                      </span>
                    </div>
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                      <span>EN / AR DELIVERY LINK</span>
                      <span>NO CINESPACE BADGE</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[11px] text-slate-400">
                      Test studio accent
                    </span>
                    <div className="flex items-center gap-2">
                      {BRAND_THEMES.map((theme, idx) => (
                        <button
                          key={theme.name}
                          type="button"
                          onClick={() => setBrandThemeIdx(idx)}
                          aria-label={`Preview ${theme.name}`}
                          className={`size-6 rounded-full transition-transform cursor-pointer ${
                            idx === brandThemeIdx
                              ? "scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#0B0D12]"
                              : "opacity-65 hover:opacity-100"
                          }`}
                          style={{ backgroundColor: theme.hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {/* Tile 3 (5 cols): Public Studio Portfolio (/p/[handle]) */}
              <div className="lg:col-span-5 glass-card glass-card-interactive rounded-[24px] p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div className="space-y-2 text-left">
                  <TypographyKicker className="font-mono text-[11px] tracking-[0.16em] inline-flex items-center gap-1.5">
                    <Film className="size-3.5" />
                    Public Portfolio · /p/your-studio
                  </TypographyKicker>
                  <TypographyH3 color="white" className="text-2xl font-bold tracking-tight">
                    A portfolio that sells.
                  </TypographyH3>
                  <TypographyP color="muted" className="text-sm text-slate-300/80 leading-relaxed">
                    Your best work, always ready to share. A clean, branded page you can send to any lead in a tap — no PDFs, no WeTransfer links, no clutter.
                  </TypographyP>
                </div>

                <div className="rounded-2xl border border-white/[0.08] bg-[#0B0D12]/70 p-3.5 space-y-3">
                  <div className="flex items-center justify-between px-1">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      /p/noir-films · Masonry
                    </span>
                    <span className="rounded-full bg-white text-[#0B0D12] px-2.5 py-0.5 text-[10px] font-bold">
                      Book via WhatsApp
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {[
                      { img: IMG_CONCERT, title: "Live Concert Film" },
                      { img: IMG_CITY, title: "Dubai Skyline" },
                      { img: IMG_CAR, title: "Supercar Commercial" },
                      { img: IMG_FASHION, title: "Fashion Campaign" },
                    ].map((item) => (
                      <div
                        key={item.title}
                        className="group relative rounded-lg overflow-hidden bg-[#090B10] border border-white/[0.08]"
                      >
                        <AspectRatio ratio={16 / 9} className="w-full">
                          <AppImage
                            src={item.img}
                            alt={item.title}
                            unoptimized={false}
                            sizes="(max-width: 1024px) 50vw, 20vw"
                            fallbackIcon="film"
                            containerClassName="size-full"
                            className="size-full object-cover transition-transform duration-500 group-hover:scale-105"
                          />
                        </AspectRatio>
                        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-[#0B0D12]/90 to-transparent px-2.5 pt-5 pb-1.5 text-[11px] font-medium text-white text-left">
                          {item.title}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Tile 4 (7 cols): Security + Team Roles */}
              <div className="lg:col-span-7 glass-card glass-card-interactive rounded-[24px] p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div className="space-y-2 text-left max-w-xl">
                  <TypographyKicker className="font-mono text-[11px] tracking-[0.16em] inline-flex items-center gap-1.5">
                    <Users className="size-3.5" />
                    Crew Seats &amp; Delivery Security
                  </TypographyKicker>
                  <TypographyH3 color="white" className="text-2xl font-bold tracking-tight">
                    Keep editors shipping and unreleased cuts locked.
                  </TypographyH3>
                  <TypographyP color="muted" className="text-sm text-slate-300/80 leading-relaxed">
                    Invite editors, colorists, and producers with clear workspace roles, while protecting client delivery links with watermarks, passcodes, and instant link revocation.
                  </TypographyP>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
                  {[
                    {
                      icon: ShieldCheck,
                      title: "Watermarked previews",
                      desc: "Keep rough cuts and unbilled edits watermarked until final sign-off.",
                      tag: "16mm+",
                    },
                    {
                      icon: Lock,
                      title: "Passcodes & expiring links",
                      desc: `Lock any delivery behind a password — only the people you choose can open it. Revoke or expire any link in one click.${passwordPlanNames.length > 0 ? ` On ${joinPlanNames(passwordPlanNames)}.` : ""}`,
                      tag: "16mm+",
                    },
                    {
                      icon: Users,
                      title: "Owner, Admin, Editor & Viewer",
                      desc: "Up to 5 crew seats on 70mm so editors upload cuts and clear client notes together.",
                      tag: "70mm",
                    },
                    {
                      icon: Download,
                      title: "Download package & alerts",
                      desc: "Deliver full-resolution ProRes/MP4 packages and log every client download.",
                      tag: "16mm+",
                    },
                  ].map((card) => {
                    const Icon = card.icon;
                    return (
                      <div
                        key={card.title}
                        className="rounded-xl border border-white/[0.08] bg-[#0B0D12]/70 p-4 space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <Icon className="size-4 text-primary" />
                          <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400 bg-white/[0.04] border border-white/[0.08] rounded-full px-2 py-0.5">
                            {card.tag}
                          </span>
                        </div>
                        <TypographyH4 color="white" className="text-sm font-semibold">
                          {card.title}
                        </TypographyH4>
                        <p className="text-xs text-slate-400 leading-relaxed">{card.desc}</p>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </ScrollReveal>
        </section>
      </div>
    </TooltipProvider>
  );
}
