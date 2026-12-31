"use client";

import {
  useRef,
  useState,
  useEffect,
  forwardRef,
  useImperativeHandle,
} from "react";
import { createPortal } from "react-dom";
import "@videojs/react/video/skin.css";
import { resolveAdapterType } from "@videojs/react";
import { Video, VideoPlayer, VideoSkin, usePlayer } from "@videojs/react/video";
import { HlsJsVideo } from "@videojs/react/media/hlsjs-video";
import {
  Image as ImageIcon,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  RotateCw,
  VideoOff,
  Loader2,
} from "lucide-react";

import { formatTimecode, stepByFrames } from "@/lib/timecode";
import { resolveMediaUrl, resolveThumbnailUrl } from "@/lib/media";
import {
  getMediaBoundingStyles,
  aspectRatioValueFromDimensions,
  detectAspectRatioFromDimensions,
} from "@/lib/media-ratios";
import { WatermarkOverlay } from "@/components/ui/watermark-overlay";
import { cn } from "@/lib/utils";

import { isImageSource } from "./media-source";

export { isImageSource };

export interface CutCommentMarker {
  id: string;
  timestampSeconds?: number | null;
  authorName?: string;
  commentText?: string;
  isResolved?: boolean;
}

export interface CutReviewPlayerRef {
  seekTo: (seconds: number) => void;
  play: () => void;
  pause: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  stepFrame: (direction: 1 | -1) => void;
}

export interface CutReviewPlayerProps {
  src: string;
  title?: string;
  poster?: string;
  aspectRatio?: "16:9" | "9:16" | "1:1" | string;
  fps?: number;
  isPhoto?: boolean;
  iframeEmbedUrl?: string;
  /** With no source: the video is still being prepared, rather than missing. */
  isProcessing?: boolean;
  comments?: CutCommentMarker[];
  activeCommentId?: string | null;
  onCommentSelect?: (commentId: string, timestamp: number) => void;
  onTimeChange?: (time: number, timecode: string) => void;
  className?: string;
  autoPlay?: boolean;
  showWatermark?: boolean;
  watermarkText?: string;
  onAspectRatioDetected?: (ratio: string) => void;
}

interface CutReviewPlayerInnerProps extends CutReviewPlayerProps {
  forwardedRef?: React.ForwardedRef<CutReviewPlayerRef>;
}

function CutReviewPlayerInner({
  src,
  title,
  poster,
  aspectRatio = "16:9",
  fps = 24,
  isPhoto = false,
  iframeEmbedUrl,
  isProcessing = false,
  comments = [],
  activeCommentId = null,
  onCommentSelect,
  onTimeChange,
  className = "",
  autoPlay = false,
  showWatermark = false,
  watermarkText,
  onAspectRatioDetected,
  forwardedRef,
}: CutReviewPlayerInnerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [detectedRatio, setDetectedRatio] = useState<string | null>(null);
  const [sliderTrackEl, setSliderTrackEl] = useState<HTMLElement | null>(null);
  const [localDuration, setLocalDuration] = useState<number>(0);

  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const play = usePlayer((s) => s.play);
  const pause = usePlayer((s) => s.pause);
  const seek = usePlayer((s) => s.seek);

  // Discover and bind to the Video.js .media-time-slider element inside the container
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const updateSlider = () => {
      const el = (root.querySelector(".media-time-slider") ||
        root.querySelector(".media-slider[data-orientation='horizontal']")) as HTMLElement | null;
      setSliderTrackEl((prev) => (prev === el ? prev : el));
    };

    updateSlider();

    const observer = new MutationObserver(() => {
      updateSlider();
    });

    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [src]);

  const effectiveDuration =
    duration && Number.isFinite(duration) && duration > 0
      ? duration
      : localDuration && Number.isFinite(localDuration) && localDuration > 0
      ? localDuration
      : videoRef.current &&
        Number.isFinite(videoRef.current.duration) &&
        videoRef.current.duration > 0
      ? videoRef.current.duration
      : 0;

  const validComments = comments.filter(
    (c): c is CutCommentMarker & { timestampSeconds: number } =>
      typeof c.timestampSeconds === "number" &&
      c.timestampSeconds >= 0 &&
      effectiveDuration > 0 &&
      c.timestampSeconds <= effectiveDuration
  );

  const resolvedVideoSrc = resolveMediaUrl(src);
  const resolvedPoster = resolveThumbnailUrl(poster, src, isPhoto);

  const isImageCut = Boolean(
    isPhoto || (resolvedVideoSrc && isImageSource(resolvedVideoSrc))
  );

  // If a raw Cloudflare Stream UID or videodelivery URL was provided without .m3u8, ensure it points to the HLS manifest
  let videoStreamSrc = isImageCut ? "" : resolvedVideoSrc || "";

  if (
    videoStreamSrc &&
    (videoStreamSrc.includes("cloudflarestream.com") || videoStreamSrc.includes("videodelivery.net")) &&
    !videoStreamSrc.includes(".m3u8") &&
    !videoStreamSrc.includes(".mp4")
  ) {
    const streamUidMatch = videoStreamSrc.match(
      /(?:cloudflarestream\.com|videodelivery\.net)\/([a-f0-9]{32})/i
    );
    if (streamUidMatch) {
      const streamHostMatch = videoStreamSrc.match(/https?:\/\/([^/]+)/);
      const streamDomain = streamHostMatch ? streamHostMatch[1] : "videodelivery.net";
      videoStreamSrc = `https://${streamDomain}/${streamUidMatch[1]}/manifest/video.m3u8`;
    }
  }

  const activeRatio = detectedRatio || aspectRatio || "16:9";
  const bounding = getMediaBoundingStyles(activeRatio);

  // The video's own size decides its shape: the saved one can be missing, or belong to another
  // version. Read on mount as well as on the event, which React drops when the file loads before
  // this (lazily loaded) player is on the page.
  const reportRatio = useRef(onAspectRatioDetected);
  useEffect(() => {
    reportRatio.current = onAspectRatioDetected;
  });
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const readShape = () => {
      if (!video.videoWidth || !video.videoHeight) return;
      const ratio = aspectRatioValueFromDimensions(video.videoWidth, video.videoHeight);
      setDetectedRatio(ratio);
      reportRatio.current?.(ratio);
    };
    readShape();
    video.addEventListener("loadedmetadata", readShape);
    video.addEventListener("resize", readShape);
    return () => {
      video.removeEventListener("loadedmetadata", readShape);
      video.removeEventListener("resize", readShape);
    };
  }, [videoStreamSrc]);

  const [seekRipple, setSeekRipple] = useState<{
    side: "left" | "right";
    seconds: number;
    key: number;
  } | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const rippleTimerRef = useRef<NodeJS.Timeout | null>(null);

  const handleStepFrame = (direction: 1 | -1) => {
    pause();
    const cur = videoRef.current ? videoRef.current.currentTime : (currentTime ?? 0);
    const dur =
      videoRef.current && Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0
        ? videoRef.current.duration
        : (duration ?? 0);
    const nextTime = stepByFrames(cur, direction, dur, fps);
    seek(nextTime);
    if (videoRef.current) {
      videoRef.current.currentTime = nextTime;
    }
    onTimeChange?.(nextTime, formatTimecode(nextTime, fps));
  };

  const triggerDoubleTapSeek = (xRatio: number) => {
    const cur = videoRef.current ? videoRef.current.currentTime : (currentTime ?? 0);
    const dur = effectiveDuration;
    const now = Date.now();

    if (xRatio < 0.45) {
      const target = Math.max(0, cur - 10);
      seek(target);
      if (videoRef.current) videoRef.current.currentTime = target;
      onTimeChange?.(target, formatTimecode(target, fps));
      setSeekRipple({ side: "left", seconds: 10, key: now });
      if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
      rippleTimerRef.current = setTimeout(() => setSeekRipple(null), 650);
    } else if (xRatio > 0.55) {
      const target = Math.min(dur, cur + 10);
      seek(target);
      if (videoRef.current) videoRef.current.currentTime = target;
      onTimeChange?.(target, formatTimecode(target, fps));
      setSeekRipple({ side: "right", seconds: 10, key: now });
      if (rippleTimerRef.current) clearTimeout(rippleTimerRef.current);
      rippleTimerRef.current = setTimeout(() => setSeekRipple(null), 650);
    }
  };

  const handleVideoTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isImageCut) return;
    const touch = e.changedTouches[0];
    if (!touch) return;

    const rect = e.currentTarget.getBoundingClientRect();
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    const xRatio = (clientX - rect.left) / rect.width;
    const yRatio = (clientY - rect.top) / rect.height;

    // Ignore taps in the bottom 25% where controls/scrubber live
    if (yRatio > 0.75) return;

    const now = Date.now();
    const lastTap = lastTapRef.current;

    if (
      lastTap &&
      now - lastTap.time < 350 &&
      Math.abs(clientX - lastTap.x) < 60 &&
      Math.abs(clientY - lastTap.y) < 60
    ) {
      lastTapRef.current = null;
      triggerDoubleTapSeek(xRatio);
    } else {
      lastTapRef.current = { time: now, x: clientX, y: clientY };
    }
  };

  const handleVideoDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (isImageCut) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const xRatio = (e.clientX - rect.left) / rect.width;
    const yRatio = (e.clientY - rect.top) / rect.height;

    if (yRatio > 0.75) return;
    triggerDoubleTapSeek(xRatio);
  };

  useImperativeHandle(forwardedRef, () => ({
    seekTo: (seconds: number) => {
      seek(seconds);
      if (videoRef.current) {
        videoRef.current.currentTime = seconds;
      }
      onTimeChange?.(seconds, formatTimecode(seconds, fps));
    },
    play: () => {
      play().catch(() => {});
    },
    pause: () => {
      pause();
    },
    getCurrentTime: () => {
      if (videoRef.current) return videoRef.current.currentTime;
      return currentTime ?? 0;
    },
    getDuration: () => {
      if (videoRef.current && Number.isFinite(videoRef.current.duration) && videoRef.current.duration > 0) {
        return videoRef.current.duration;
      }
      return duration ?? 0;
    },
    stepFrame: (direction: 1 | -1) => {
      handleStepFrame(direction);
    },
  }));

  if (isImageCut) {
    return (
      <div
        className={`group/player relative flex items-center justify-center bg-black rounded-2xl overflow-hidden border border-white/10 shadow-2xl select-none w-full h-full ${className}`}
        style={bounding.style}
      >
        <div
          className="relative w-full h-full flex items-center justify-center bg-black overflow-hidden cursor-zoom-in"
          onContextMenu={(e) => {
            if (showWatermark) e.preventDefault();
          }}
          onDoubleClick={() => setZoomLevel((prev) => (prev > 1 ? 1 : 2))}
        >
          <img
            src={resolvedVideoSrc || resolvedPoster || src || poster}
            alt={title || "Still Asset"}
            draggable={false}
            onError={(e) => {
              e.currentTarget.onerror = null;
              e.currentTarget.src = "/api/media/placeholder.svg";
            }}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (
                img.naturalWidth &&
                img.naturalHeight &&
                (!aspectRatio || aspectRatio === "16:9")
              ) {
                const detected = detectAspectRatioFromDimensions(
                  img.naturalWidth,
                  img.naturalHeight
                );
                if (detected.id !== "16:9") {
                  setDetectedRatio(
                    detected.id === "custom" ? detected.cssRatio : detected.id
                  );
                }
              }
            }}
            style={{
              transform: `scale(${zoomLevel})`,
              transition: "transform 200ms ease-out",
            }}
            className="max-w-full max-h-full object-contain pointer-events-none select-none"
          />
          {showWatermark && (
            <WatermarkOverlay text={watermarkText} variant="player" showBadge />
          )}
          <div className="absolute top-4 left-4 z-20 flex items-center gap-2">
            <span className="px-3 py-1 rounded-full text-xs font-bold bg-black/80 text-emerald-400 border border-emerald-500/30 backdrop-blur-md shadow-lg flex items-center gap-1.5">
              <ImageIcon className="size-3.5" />
              STILL ASSET
            </span>
            <span className="px-2 py-0.5 rounded-full text-[10px] text-muted-foreground bg-black/60 border border-white/10 backdrop-blur-md">
              {(bounding.parsed as any)?.shortLabel ||
                (bounding.parsed as any)?.label ||
                (typeof activeRatio === "string"
                  ? activeRatio
                  : bounding.parsed?.id || "16:9")}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (iframeEmbedUrl) {
    return (
      <div
        className={`relative w-full h-full bg-black flex items-center justify-center rounded-none sm:rounded-2xl overflow-hidden border-0 sm:border border-white/10 shadow-2xl ${className}`}
        style={bounding.style}
      >
        <iframe
          src={iframeEmbedUrl}
          title={title || "Video Player"}
          allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture;"
          allowFullScreen
          className="w-full h-full border-0"
        />
        {showWatermark && (
          <WatermarkOverlay text={watermarkText} variant="player" showBadge />
        )}
      </div>
    );
  }

  if (!videoStreamSrc) {
    const StateIcon = isProcessing ? Loader2 : VideoOff;
    return (
      <div
        role="status"
        className={`relative flex flex-col items-center justify-center gap-3 bg-black rounded-none sm:rounded-2xl overflow-hidden border-0 sm:border border-white/10 text-center text-sm text-zinc-300 w-full h-full p-6 ${className}`}
        style={bounding.style}
      >
        <StateIcon aria-hidden className={cn("size-7 text-zinc-400", isProcessing && "motion-safe:animate-spin")} />
        <p>{isProcessing ? "This video is still processing" : "Video unavailable"}</p>
      </div>
    );
  }

  const isHls =
    videoStreamSrc.includes(".m3u8") ||
    resolveAdapterType(videoStreamSrc) === "hls";

  const renderCommentMarkers = () => {
    if (validComments.length === 0 || effectiveDuration <= 0) return null;

    return (
      <div
        className="cut-comment-markers-layer pointer-events-none absolute inset-0 z-20"
        style={{ width: "100%", height: "100%" }}
        aria-label="Timeline comment markers"
      >
        {validComments.map((comment) => {
          const leftPercent = Math.min(
            100,
            Math.max(0, (comment.timestampSeconds / effectiveDuration) * 100)
          );
          const isActive = comment.id === activeCommentId;

          const tooltipPositionClass =
            leftPercent < 15
              ? "left-0 -translate-x-1"
              : leftPercent > 85
              ? "right-0 translate-x-1"
              : "left-1/2 -translate-x-1/2";

          return (
            <button
              key={comment.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                seek(comment.timestampSeconds);
                if (videoRef.current) {
                  videoRef.current.currentTime = comment.timestampSeconds;
                }
                onTimeChange?.(
                  comment.timestampSeconds,
                  formatTimecode(comment.timestampSeconds, fps)
                );
                onCommentSelect?.(comment.id, comment.timestampSeconds);
              }}
              onPointerDown={(e) => {
                e.stopPropagation();
              }}
              onMouseDown={(e) => {
                e.stopPropagation();
              }}
              style={{
                left: `${leftPercent}%`,
              }}
              className="pointer-events-auto absolute top-1/2 -translate-x-1/2 -translate-y-1/2 group/marker z-30 flex items-center justify-center size-6 m-0 p-0 focus:outline-none cursor-pointer touch-manipulation"
              aria-label={`Comment by ${comment.authorName || "Reviewer"} at ${formatTimecode(comment.timestampSeconds, fps)}`}
            >
              {/* Timeline Marker Dot directly on the timeline track */}
              <span
                className={cn(
                  "block rounded-full transition-all duration-150 pointer-events-none",
                  isActive
                    ? "size-3.5 bg-amber-400 border-2 border-white ring-2 ring-amber-400/50 shadow-md scale-110 z-40"
                    : comment.isResolved
                    ? "size-2.5 bg-emerald-400 border border-black/80 shadow-[0_0_0_1px_rgba(255,255,255,0.25)] hover:scale-130 hover:bg-emerald-300"
                    : "size-2.5 bg-amber-400 border border-black/80 shadow-[0_0_0_1px_rgba(255,255,255,0.25)] hover:scale-130 hover:bg-amber-300"
                )}
              />

              {/* Hover & Active Tooltip Card */}
              <div
                className={cn(
                  "pointer-events-none absolute bottom-full mb-3 flex-col items-start gap-1 p-2 rounded-lg bg-black/95 backdrop-blur-md border border-white/20 shadow-2xl text-left min-w-[140px] max-w-[240px] z-50 animate-in fade-in zoom-in-95 duration-100 select-none",
                  isActive ? "flex" : "hidden group-hover/marker:flex",
                  tooltipPositionClass
                )}
              >
                <div className="flex items-center gap-1.5 w-full justify-between">
                  <span className="font-mono text-[11px] font-bold text-amber-300">
                    {formatTimecode(comment.timestampSeconds, fps)}
                  </span>
                  <span
                    className={cn(
                      "px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider",
                      comment.isResolved
                        ? "bg-emerald-500/20 text-emerald-400 border border-emerald-500/30"
                        : "bg-amber-500/20 text-amber-400 border border-amber-500/30"
                    )}
                  >
                    {comment.isResolved ? "Resolved" : "Open"}
                  </span>
                </div>
                {comment.authorName && (
                  <span className="text-[11px] font-medium text-white truncate w-full">
                    {comment.authorName}
                  </span>
                )}
                {comment.commentText && (
                  <span className="text-[11px] text-zinc-300 line-clamp-2 leading-snug">
                    {comment.commentText}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`group/player relative flex items-center justify-center bg-black rounded-none sm:rounded-2xl overflow-hidden border-0 sm:border border-white/10 shadow-2xl select-none w-full h-full ${className}`}
      style={bounding.style}
    >
      <VideoSkin
        style={
          {
            width: "100%",
            height: "100%",
            aspectRatio: bounding.parsed.cssRatio,
            "--media-border-radius": "0px",
            "--media-video-border-radius": "0px",
          } as React.CSSProperties
        }
        className="w-full h-full max-sm:rounded-none"
      >
        {isHls ? (
          <HlsJsVideo
            key={videoStreamSrc}
            ref={videoRef}
            src={videoStreamSrc}
            autoPlay={autoPlay}
            playsInline
            onDurationChange={(e) => {
              if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                setLocalDuration(e.currentTarget.duration);
              }
            }}
            onLoadedMetadata={(e) => {
              const vid = e.currentTarget;
              if (Number.isFinite(vid.duration) && vid.duration > 0) {
                setLocalDuration(vid.duration);
              }
            }}
            onTimeUpdate={(e) => {
              onTimeChange?.(
                e.currentTarget.currentTime,
                formatTimecode(e.currentTarget.currentTime, fps)
              );
            }}
          />
        ) : (
          <Video
            key={videoStreamSrc}
            ref={videoRef}
            src={videoStreamSrc}
            autoPlay={autoPlay}
            playsInline
            onDurationChange={(e) => {
              if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
                setLocalDuration(e.currentTarget.duration);
              }
            }}
            onLoadedMetadata={(e) => {
              const vid = e.currentTarget;
              if (Number.isFinite(vid.duration) && vid.duration > 0) {
                setLocalDuration(vid.duration);
              }
            }}
            onTimeUpdate={(e) => {
              onTimeChange?.(
                e.currentTarget.currentTime,
                formatTimecode(e.currentTarget.currentTime, fps)
              );
            }}
          />
        )}

        {/* Double-Tap Seek Layer (Top 75% zone above bottom controls) */}
        {!isImageCut && (
          <div
            className="absolute inset-x-0 top-0 bottom-16 z-20 pointer-events-auto cursor-pointer"
            onTouchEnd={handleVideoTouchEnd}
            onDoubleClick={handleVideoDoubleClick}
          />
        )}

        {/* Animated Double-Tap Seek Ripple Indicator */}
        {seekRipple && (
          <div
            key={seekRipple.key}
            className={cn(
              "pointer-events-none absolute top-1/2 -translate-y-1/2 z-40 flex flex-col items-center justify-center size-20 rounded-full bg-black/85 backdrop-blur-md border border-white/20 text-white shadow-2xl animate-in fade-in zoom-in-75 duration-150",
              seekRipple.side === "left" ? "left-6 sm:left-12" : "right-6 sm:right-12"
            )}
          >
            {seekRipple.side === "left" ? (
              <>
                <RotateCcw className="size-6 text-primary" />
                <span className="font-mono text-xs font-bold text-white mt-1">-10s</span>
              </>
            ) : (
              <>
                <RotateCw className="size-6 text-primary" />
                <span className="font-mono text-xs font-bold text-white mt-1">+10s</span>
              </>
            )}
          </div>
        )}

        {/* Frame-Stepping Quick Controls */}
        {!isImageCut && (
          <div className="absolute top-3 right-3 z-30 flex items-center gap-1 bg-black/75 backdrop-blur-md border border-white/15 rounded-full p-1 shadow-lg pointer-events-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStepFrame(-1);
              }}
              className="size-7 rounded-full bg-white/5 hover:bg-white/20 active:scale-90 text-white/90 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              title="Step back 1 frame (Left Arrow)"
              aria-label="Step back 1 frame"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="font-mono text-[9px] font-bold text-zinc-300 tracking-wider px-1 select-none">
              FRAME
            </span>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleStepFrame(1);
              }}
              className="size-7 rounded-full bg-white/5 hover:bg-white/20 active:scale-90 text-white/90 hover:text-white flex items-center justify-center transition-all cursor-pointer"
              title="Step forward 1 frame (Right Arrow)"
              aria-label="Step forward 1 frame"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        )}

        {showWatermark && (
          <WatermarkOverlay text={watermarkText} variant="player" showBadge />
        )}
        {sliderTrackEl && createPortal(renderCommentMarkers(), sliderTrackEl)}
      </VideoSkin>
    </div>
  );
}

export const CutReviewPlayer = forwardRef<CutReviewPlayerRef, CutReviewPlayerProps>(
  (props, ref) => {
    const resolvedPoster = resolveThumbnailUrl(props.poster, props.src, props.isPhoto);

    return (
      <VideoPlayer title={props.title} poster={resolvedPoster}>
        <CutReviewPlayerInner {...props} forwardedRef={ref} />
      </VideoPlayer>
    );
  }
);

CutReviewPlayer.displayName = "CutReviewPlayer";
