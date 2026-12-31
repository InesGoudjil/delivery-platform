"use client";

import React from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import type { CutReviewPlayerRef } from "@/components/video/cut-review-player";
import { MediaReviewStage } from "@/components/media";
import { parseAspectRatio } from "@/lib/media-ratios";
import { FeedbackItem } from "./types";

export interface LightboxPlayerStageProps {
  keyId: string;
  isStill: boolean;
  mediaSrc: string;
  isProcessing?: boolean;
  posterUrl?: string;
  title: string;
  resolvedAspectRatio: string;
  watermarkMedia?: boolean;
  watermarkText?: string;
  feedbackList: FeedbackItem[];
  activeCommentId: string | null;
  onCommentSelect: (commentId: string, timestamp?: number | null) => void;
  onTimeChange: (time: number, tc: string) => void;
  onPrev?: () => void;
  onNext?: () => void;
  playerRef: React.RefObject<CutReviewPlayerRef | null>;
}

export function LightboxPlayerStage({
  keyId,
  isStill,
  mediaSrc,
  isProcessing,
  posterUrl,
  title,
  resolvedAspectRatio,
  watermarkMedia = false,
  watermarkText = "PREVIEW WATERMARK",
  feedbackList,
  activeCommentId,
  onCommentSelect,
  onTimeChange,
  onPrev,
  onNext,
  playerRef,
}: LightboxPlayerStageProps) {
  // The shape read from the file, and which file it was: the next one starts from its saved shape.
  const [detected, setDetected] = React.useState<{ keyId: string; ratio: string } | null>(null);
  const effectiveAspectRatio = detected?.keyId === keyId ? detected.ratio : resolvedAspectRatio;
  const parsedRatio = parseAspectRatio(effectiveAspectRatio);
  const isPortrait = parsedRatio.isPortrait;

  return (
    <div
      className={`relative w-full flex items-center justify-center overflow-hidden ${
        !isStill ? "rounded-none sm:rounded-2xl" : "rounded-2xl"
      } bg-black/80 border border-white/10 group/stage shrink-0 shadow-xl ${
        !isStill
          ? "[--stage-max-h:min(480px,70dvh)] sm:[--stage-max-h:min(520px,70dvh)]"
          : isPortrait
          ? "h-[480px] sm:h-[520px]"
          : "h-[360px] sm:h-[480px]"
      }`}
    >
      {/* Floating Prev Button */}
      {onPrev && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onPrev();
                }}
                className="absolute left-3 top-1/2 -translate-y-1/2 z-30 size-9 sm:size-10 rounded-full bg-black/60 hover:bg-primary text-white hover:text-primary-foreground backdrop-blur-md border border-white/20 shadow-xl transition-all cursor-pointer opacity-70 group-hover/stage:opacity-100"
              >
                <ArrowLeft className="size-4.5" />
              </Button>
            }
          />
          <TooltipContent>Previous asset (Left Arrow)</TooltipContent>
        </Tooltip>
      )}

      {/* Center Media Player */}
      <div
        className={`flex items-center justify-center ${isStill ? "w-full h-full" : ""}`}
        // A video's box has the video's shape: as wide as fits, without passing the height limit.
        style={
          isStill
            ? undefined
            : {
                width: `min(100%, calc(var(--stage-max-h) * ${parsedRatio.numeric}))`,
                aspectRatio: parsedRatio.cssRatio,
              }
        }
      >
        <MediaReviewStage
          key={keyId}
          videoPlayerRef={playerRef}
          isStill={isStill}
          src={mediaSrc}
          isProcessing={isProcessing}
          title={title}
          poster={posterUrl}
          aspectRatio={effectiveAspectRatio}
          fps={24}
          showWatermark={watermarkMedia}
          watermarkText={watermarkText}
          feedbackList={feedbackList}
          activeCommentId={activeCommentId}
          onCommentSelect={onCommentSelect}
          onTimeChange={onTimeChange}
          onAspectRatioDetected={(ratio) => setDetected({ keyId, ratio })}
          className="w-full h-full"
        />
      </div>

      {/* Floating Next Button */}
      {onNext && (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={(e) => {
                  e.stopPropagation();
                  onNext();
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 z-30 size-9 sm:size-10 rounded-full bg-black/60 hover:bg-primary text-white hover:text-primary-foreground backdrop-blur-md border border-white/20 shadow-xl transition-all cursor-pointer opacity-70 group-hover/stage:opacity-100"
              >
                <ArrowRight className="size-4.5" />
              </Button>
            }
          />
          <TooltipContent>Next asset (Right Arrow)</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
