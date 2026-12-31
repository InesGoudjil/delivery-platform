"use client";

import React, { lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";
import type { CutReviewPlayerRef } from "@/components/video/cut-review-player";
import type { CutImageViewerRef } from "@/components/image";
import { isImageSource } from "@/components/video/media-source";

// Loaded when the stage first shows a video or a photo: the video player (video.js and hls.js,
// about 300 KB) isn't part of the page that opens it, and a photo never loads it.
const CutReviewPlayer = lazy(() =>
  import("@/components/video/cut-review-player").then((m) => ({ default: m.CutReviewPlayer }))
);
const CutImageViewer = lazy(() =>
  import("@/components/image/cut-image-viewer").then((m) => ({ default: m.CutImageViewer }))
);

/** What the stage shows while the player or the viewer is loading. */
function StageLoading({ className }: { className?: string }) {
  return (
    <div className={`relative flex w-full h-full min-h-48 items-center justify-center bg-black ${className ?? ""}`}>
      <Loader2 className="w-6 h-6 animate-spin text-white/50" aria-label="Loading" />
    </div>
  );
}

export interface MediaReviewFeedbackItem {
  id: string;
  timestampSeconds?: number | null;
  xPercent?: number | null;
  yPercent?: number | null;
  authorName?: string;
  commentText?: string;
  isResolved?: boolean;
}

export interface MediaReviewStageProps {
  src: string;
  type?: "video" | "photo" | "film" | "still" | "image" | "photo_gallery" | string;
  isStill?: boolean;
  title?: string;
  poster?: string;
  aspectRatio?: string;
  fps?: number;
  iframeEmbedUrl?: string;
  isProcessing?: boolean;
  feedbackList?: MediaReviewFeedbackItem[];
  activeCommentId?: string | null;
  onCommentSelect?: (commentId: string, timestamp?: number | null) => void;
  onTimeChange?: (time: number, timecode: string) => void;
  onAddCommentPin?: (xPercent: number, yPercent: number) => void;
  showWatermark?: boolean;
  watermarkText?: string;
  className?: string;
  autoPlay?: boolean;
  videoPlayerRef?: React.RefObject<CutReviewPlayerRef | null>;
  imageViewerRef?: React.RefObject<CutImageViewerRef | null>;
  showHud?: boolean;
  onAspectRatioDetected?: (ratio: string) => void;
}

export function MediaReviewStage({
  src,
  type = "video",
  isStill: propIsStill,
  title,
  poster,
  aspectRatio = "16:9",
  fps = 24,
  iframeEmbedUrl,
  isProcessing,
  feedbackList = [],
  activeCommentId,
  onCommentSelect,
  onTimeChange,
  onAddCommentPin,
  showWatermark = false,
  watermarkText = "STUDIO PREVIEW",
  className = "",
  autoPlay = false,
  videoPlayerRef,
  imageViewerRef,
  showHud = true,
  onAspectRatioDetected,
}: MediaReviewStageProps) {
  const isPhoto = Boolean(
    propIsStill ||
    type === "still" ||
    type === "photo" ||
    type === "image" ||
    type === "photo_gallery" ||
    isImageSource(src)
  );

  if (isPhoto) {
    // Map feedback items to spatial pin coordinates
    const imageComments = feedbackList
      .filter((f) => typeof f.xPercent === "number" && typeof f.yPercent === "number")
      .map((f) => ({
        id: f.id,
        xPercent: f.xPercent as number,
        yPercent: f.yPercent as number,
        authorName: f.authorName,
        commentText: f.commentText,
        isResolved: f.isResolved,
      }));

    return (
      <Suspense fallback={<StageLoading className={className} />}>
      <CutImageViewer
        ref={imageViewerRef}
        src={src}
        title={title}
        aspectRatio={aspectRatio}
        comments={imageComments}
        activeCommentId={activeCommentId}
        onCommentSelect={(id) => onCommentSelect?.(id, null)}
        onAddCommentPin={onAddCommentPin}
        showWatermark={showWatermark}
        watermarkText={watermarkText}
        className={className}
        showHud={showHud}
        onAspectRatioDetected={onAspectRatioDetected}
      />
      </Suspense>
    );
  }

  // Otherwise, render professional video review player
  const videoComments = feedbackList.map((f) => ({
    id: f.id,
    timestampSeconds: f.timestampSeconds,
    authorName: f.authorName,
    commentText: f.commentText,
    isResolved: f.isResolved,
  }));

  return (
    <Suspense fallback={<StageLoading className={className} />}>
    <CutReviewPlayer
      ref={videoPlayerRef}
      src={src}
      title={title}
      poster={poster}
      aspectRatio={aspectRatio}
      fps={fps}
      iframeEmbedUrl={iframeEmbedUrl}
      isProcessing={isProcessing}
      comments={videoComments}
      activeCommentId={activeCommentId}
      onCommentSelect={onCommentSelect}
      onTimeChange={onTimeChange}
      showWatermark={showWatermark}
      watermarkText={watermarkText}
      className={className}
      autoPlay={autoPlay}
      onAspectRatioDetected={onAspectRatioDetected}
    />
    </Suspense>
  );
}
