"use client";

import React, { useState, useRef, useEffect } from "react";
import { toast } from "sonner";
import { Clock, CheckCircle2, Check, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  UniversalDialogRoot,
  UniversalDialogContent,
} from "@/components/ui/universal-dialog";
import { DeleteConfirmDialog } from "@/components/workspaces/delete-confirm-dialog";
import type { CutReviewPlayerRef } from "@/components/video/cut-review-player";
import { isImageSource } from "@/components/video/media-source";
import { directUploadMediaFile, formatBytes, isUploadCancelled } from "@/components/workspaces/video-uploader";
import { setActiveVersionAction, deleteAssetVersionAction } from "@/app/actions/deliveries";
import { formatTimecode } from "@/lib/timecode";
import { resolveMediaUrl, resolveThumbnailUrl } from "@/lib/media";
import { parseAspectRatio, type ParsedAspectRatio } from "@/lib/media-ratios";
import { getDownloadFilename, triggerDirectDownload } from "@/lib/download";
import { copyToClipboard } from "@/lib/clipboard";
import {
  addFeedbackAction,
  addFeedbackReplyAction,
  toggleFeedbackResolvedAction,
  deleteFeedbackAction,
  deleteFeedbackReplyAction,
  updateFeedbackAction,
  updateFeedbackReplyAction,
} from "@/app/actions/feedback";

import {
  AssetLightboxModalProps,
  FeedbackItem,
  FeedbackReplyItem,
  AssetVersionItem,
} from "./types";
import { LightboxHeader } from "./lightbox-header";
import { LightboxVersionBar } from "./lightbox-version-bar";
import { LightboxVersionUpload } from "./lightbox-version-upload";
import { sendNote, type SendNoteResult } from "./send-note";
import { LightboxFeedbackDrawer } from "./lightbox-feedback-drawer";
import { LightboxPlayerStage } from "./lightbox-player-stage";

export function AssetLightboxModal({
  activeItem,
  onClose,
  onBack,
  onNext,
  onPrev,
  feedbackList,
  onAddFeedback,
  onAddReply,
  onReconcileFeedbackId,
  onReconcileReplyId,
  onFeedbackFailed,
  onReplyFailed,
  onToggleResolve,
  onToggleFeedbackResolved,
  onToggleApproval,
  onDeleteFeedback,
  onDeleteReply,
  onEditFeedback,
  onEditReply,
  keepFeedbackLocal = false,
  focusFeedbackId = null,
  seenNoteIds,
  onNotesSeen,
  onDeleteAsset,
  onEditAsset,
  canDeleteVersion = false,
  onVersionDeleted,
  authorName = "Filmmaker",
  triggerToast = (msg: string) => toast(msg),
  watermarkMedia = false,
  watermarkText,
  workspaceId,
  projectId,
  workspaceSlug,
  shareToken,
  deliveryId,
  onAssetUploaded,
  showFeedback,
  showVersions = true,
  showDownload = true,
  onDownload,
  showShareLink = false,
  showApproval,
  headerExtra,
  footerExtra,
}: AssetLightboxModalProps) {
  const cutPlayerRef = useRef<CutReviewPlayerRef | null>(null);
  const [currentCutTime, setCurrentCutTime] = useState(0);
  const [currentCutTimecode, setCurrentCutTimecode] = useState("00:00:00");
  const [activeCommentId, setActiveCommentId] = useState<string | null>(null);
  // The temporary note or reply that is being saved.
  const [sendingNoteId, setSendingNoteId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  // Version Upload States
  const [showUploadZone, setShowUploadZone] = useState(false);
  const [isUploadingVersion, setIsUploadingVersion] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadStatusText, setUploadStatusText] = useState("");
  const [uploadError, setUploadError] = useState<string | null>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  // Delete Confirm State
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [isDeletingAsset, setIsDeletingAsset] = useState(false);
  const [versionToDelete, setVersionToDelete] = useState<{ id: string; versionNumber: number } | null>(null);
  const [isDeletingVersion, setIsDeletingVersion] = useState(false);

  // Sync selectedVersionId when activeItem changes
  useEffect(() => {
    if (activeItem) {
      const defaultVer =
        (activeItem.versionId &&
          activeItem.versions?.find((v) => v.id === activeItem.versionId)) ||
        activeItem.versions?.find((v) => v.isActiveVersion) ||
        activeItem.versions?.[activeItem.versions.length - 1] ||
        activeItem.versions?.[0];
      setSelectedVersionId(defaultVer?.id || null);
      setActiveCommentId(null);
      setCurrentCutTime(0);
      setCurrentCutTimecode("00:00:00");
      setShowUploadZone(false);
      setUploadError(null);
    } else {
      setSelectedVersionId(null);
      setActiveCommentId(null);
    }
  }, [activeItem?.id, activeItem?.versionId]);

  // Open on a note: its version, then its moment in the video. Runs after the reset above.
  const focusNote = focusFeedbackId
    ? (feedbackList ?? activeItem?.feedback ?? []).find((f) => f.id === focusFeedbackId)
    : undefined;
  const focusNoteId = focusNote?.id;
  const focusVersionId = focusNote?.assetVersionId;
  const focusTime = focusNote?.timestampSeconds ?? null;
  useEffect(() => {
    if (!focusNoteId) return;
    if (focusVersionId) setSelectedVersionId(focusVersionId);
    setActiveCommentId(focusNoteId);
    if (focusTime === null) return;

    // The player can't seek until it knows the video's length.
    let tries = 0;
    const timer = setInterval(() => {
      const player = cutPlayerRef.current;
      const started = (player?.getCurrentTime() ?? 0) > 0.5;
      const ready = (player?.getDuration() ?? 0) > 0;
      // Already playing: the viewer has moved on, leave them where they are.
      if (ready && !started) player?.seekTo(focusTime);
      if (ready || ++tries >= 50) clearInterval(timer);
    }, 200);
    return () => clearInterval(timer);
  }, [activeItem?.id, activeItem?.versionId, focusNoteId, focusVersionId, focusTime]);

  // Keyboard navigation for Next / Prev
  useEffect(() => {
    if (!activeItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);
      if (isInput) return;
      if (e.key === "ArrowLeft" && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (e.key === "ArrowRight" && onNext) {
        e.preventDefault();
        onNext();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activeItem?.id, onPrev, onNext]);

  if (!activeItem) return null;

  const allVersions: AssetVersionItem[] = activeItem.versions || [];
  const currentVersion =
    (selectedVersionId && allVersions.find((v) => v.id === selectedVersionId)) ||
    (activeItem.versionId && allVersions.find((v) => v.id === activeItem.versionId)) ||
    allVersions.find((v) => v.isActiveVersion) ||
    allVersions[allVersions.length - 1] ||
    allVersions[0] ||
    null;

  const rawUrl =
    currentVersion?.rawFileUrl ||
    activeItem.image ||
    activeItem.mediaUrl ||
    activeItem.url ||
    activeItem.rawUrl ||
    activeItem.src ||
    "";

  // Check if asset is explicitly video or film
  const isExplicitVideo =
    activeItem.type === "video" ||
    activeItem.type === "film" ||
    activeItem.kind === "film";

  // Check if asset is explicitly still or photo
  const isExplicitStill =
    activeItem.type === "photo" ||
    activeItem.type === "still" ||
    activeItem.type === "photo_gallery" ||
    activeItem.type === "image" ||
    activeItem.kind === "still" ||
    activeItem.duration === "STILL";

  // Check if any video stream/manifest or raw video file extension exists
  const cleanRaw = rawUrl.toLowerCase().split("?")[0];
  const hasRawVideoExtension =
    cleanRaw.endsWith(".mp4") ||
    cleanRaw.endsWith(".mov") ||
    cleanRaw.endsWith(".webm") ||
    cleanRaw.endsWith(".m4v") ||
    cleanRaw.endsWith(".m3u8") ||
    cleanRaw.endsWith(".ts");

  const hasVideoSource = Boolean(
    activeItem.hlsUrl ||
      activeItem.videoUrl ||
      currentVersion?.hlsManifestUrl ||
      hasRawVideoExtension
  );

  // Still assets only when explicitly classified as photo or when non-video with image source
  const isStill = isExplicitStill
    ? true
    : isExplicitVideo
    ? false
    : hasVideoSource
    ? false
    : Boolean(
        (rawUrl && isImageSource(rawUrl)) ||
          (!hasVideoSource && Boolean(activeItem.image || activeItem.src))
      );

  // Robust aspect ratio resolution
  const parsedRatio: ParsedAspectRatio = parseAspectRatio(
    typeof activeItem.aspectRatio === "object" && activeItem.aspectRatio !== null
      ? (activeItem.aspectRatio as any).id ||
          (activeItem.aspectRatio as any).cssRatio ||
          (activeItem.aspectRatio as any).numeric
      : activeItem.aspectRatio ||
          (typeof activeItem.ar === "number" && activeItem.ar > 0
            ? activeItem.ar
            : "16:9")
  );

  const resolvedAspectRatio: string =
    parsedRatio.id === "custom" ? parsedRatio.cssRatio : parsedRatio.id;
  const displayAspectRatio: string =
    parsedRatio.matchedPreset?.shortLabel || parsedRatio.id || "16:9";

  const activeVersionNumber =
    currentVersion?.versionNumber || activeItem.versionNumber || 1;
  const targetVersionId = currentVersion?.id || activeItem.versionId;

  // Source all feedback: prefer feedbackList prop if provided, otherwise activeItem.feedback
  const allAssetFeedback =
    feedbackList !== undefined
      ? feedbackList
      : activeItem.feedback || [];

  // Filter feedback for currently selected version
  const currentVersionFeedback = allAssetFeedback.filter((f) => {
    if (allVersions.length <= 1) return true;
    if (f.assetVersionId && targetVersionId) {
      return f.assetVersionId === targetVersionId;
    }
    return activeVersionNumber === 1;
  });

  const hasFeedbackMode =
    (showFeedback ?? true) &&
    (Boolean(onAddFeedback) ||
      Boolean(feedbackList && feedbackList.length > 0) ||
      Boolean(activeItem.feedback && activeItem.feedback.length > 0));

  const nextVersionNumber =
    allVersions.length > 0
      ? Math.max(...allVersions.map((v) => v.versionNumber)) + 1
      : (activeVersionNumber || 1) + 1;

  const videoOrPhotoSrc = isStill
    ? resolveMediaUrl(rawUrl) ||
      resolveThumbnailUrl(
        activeItem.thumbnailUrl || activeItem.poster || activeItem.image,
        rawUrl,
        true
      )
    : resolveMediaUrl(currentVersion?.hlsManifestUrl) ||
      resolveMediaUrl(activeItem.hlsUrl) ||
      resolveMediaUrl(activeItem.videoUrl) ||
      resolveMediaUrl(currentVersion?.rawFileUrl) ||
      resolveMediaUrl(activeItem.rawUrl) ||
      resolveMediaUrl(activeItem.playbackUrl) ||
      resolveMediaUrl(activeItem.mediaUrl) ||
      resolveMediaUrl(activeItem.url) ||
      "";

  const posterUrl = resolveThumbnailUrl(
    currentVersion?.thumbnailUrl ||
      activeItem.thumbnailUrl ||
      activeItem.poster ||
      activeItem.image,
    rawUrl,
    isStill
  );

  const rawBytes =
    currentVersion?.fileSizeBytes ||
    activeItem.fileSizeBytes ||
    activeItem.fileSize;
  const fileSizeText =
    typeof rawBytes === "number" && rawBytes > 0
      ? formatBytes(rawBytes)
      : typeof activeItem.size === "string"
      ? activeItem.size
      : "-- MB";

  // Handlers
  const handleSendFeedback = async (
    text: string,
    attachTime: boolean = true,
    /** The moment a note that failed was written at; the player may have moved on since. */
    atSeconds?: number | null
  ): Promise<SendNoteResult> => {
    if (!onAddFeedback) return { ok: false, timestampSeconds: atSeconds ?? null };
    const capturedTime = isStill || !attachTime
      ? null
      : atSeconds ?? cutPlayerRef.current?.getCurrentTime() ?? currentCutTime;
    const roundedTime =
      capturedTime !== null ? Math.round(capturedTime * 100) / 100 : null;

    const targetVerId =
      targetVersionId ||
      currentVersion?.id ||
      activeItem.versionId ||
      (allVersions.length > 0 ? allVersions[0].id : undefined);

    const tempFeedback: FeedbackItem = {
      id: `temp_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      assetVersionId: targetVerId,
      authorName: authorName || "Filmmaker",
      commentText: text,
      timestampSeconds: roundedTime,
      isResolved: false,
      createdAt: new Date().toISOString(),
    };

    const showNote = () => {
      onAddFeedback(tempFeedback);
      setActiveCommentId(tempFeedback.id);
    };
    const announce = () =>
      triggerToast(
        isStill || roundedTime === null
          ? `Note added to V${activeVersionNumber}${isStill ? " still photo" : ""}`
          : `Note tagged at [${formatTimecode(roundedTime || 0, 24)}] on V${activeVersionNumber}`
      );

    if (keepFeedbackLocal) {
      showNote();
      announce();
      return { ok: true };
    }

    setSendingNoteId(tempFeedback.id);
    const ok = await sendNote({
      show: showNote,
      save: async () => {
        if (!targetVerId) return {};
        const res = await addFeedbackAction({
          assetVersionId: targetVerId,
          authorName: authorName || "Filmmaker",
          commentText: text,
          timestampSeconds: roundedTime,
          shareToken,
          deliveryId,
        });
        return { id: res?.feedback?.id, error: res?.error };
      },
      saved: (id) => {
        onReconcileFeedbackId?.(tempFeedback.id, id);
        setActiveCommentId((current) => (current === tempFeedback.id ? id : current));
        announce();
      },
      failed: (error) => {
        onFeedbackFailed?.(tempFeedback.id);
        setActiveCommentId((current) => (current === tempFeedback.id ? null : current));
        toast.error(error || "Your note wasn't sent. Check your connection and try again.");
      },
    });
    setSendingNoteId(null);
    return ok ? { ok } : { ok, timestampSeconds: roundedTime };
  };

  const handleSendReply = async (feedbackId: string, text: string): Promise<SendNoteResult> => {
    if (!onAddReply) return { ok: false, timestampSeconds: null };
    const author = authorName || "Filmmaker";
    const tempReply: FeedbackReplyItem = {
      id: `temp_reply_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
      feedbackId,
      authorName: author,
      commentText: text,
      createdAt: new Date().toISOString(),
    };

    if (keepFeedbackLocal) {
      onAddReply(feedbackId, tempReply);
      triggerToast("Reply posted");
      return { ok: true };
    }

    setSendingNoteId(tempReply.id);
    const ok = await sendNote({
      show: () => onAddReply(feedbackId, tempReply),
      save: async () => {
        const res = await addFeedbackReplyAction({
          feedbackId,
          authorName: author,
          commentText: text,
          shareToken,
          deliveryId,
        });
        return { id: res?.reply?.id, error: res?.error };
      },
      saved: (id) => {
        onReconcileReplyId?.(feedbackId, tempReply.id, id);
        triggerToast("Reply posted");
      },
      failed: (error) => {
        onReplyFailed?.(feedbackId, tempReply.id);
        toast.error(error || "Your reply wasn't sent. Check your connection and try again.");
      },
    });
    setSendingNoteId(null);
    return ok ? { ok } : { ok, timestampSeconds: null };
  };

  const handleToggleResolve = async (feedbackId: string, currentResolved: boolean) => {
    const nextResolved = !currentResolved;

    if (onToggleResolve) {
      onToggleResolve(feedbackId, currentResolved);
    } else if (onToggleFeedbackResolved) {
      onToggleFeedbackResolved(feedbackId, currentResolved);
    } else {
      try {
        const res = await toggleFeedbackResolvedAction(
          feedbackId,
          nextResolved,
          shareToken,
          deliveryId
        );
        if (res?.error) {
          toast.error(res.error || "Failed to update resolution status");
        }
      } catch (err: any) {
        console.error("Failed to toggle resolve:", err);
        toast.error("Failed to update resolution status");
      }
    }
  };

  const handleDeleteFeedback = async (feedbackId: string) => {
    if (onDeleteFeedback) {
      await onDeleteFeedback(feedbackId);
    } else {
      try {
        const res = await deleteFeedbackAction(feedbackId, shareToken, deliveryId || projectId);
        if (res?.error) {
          toast.error(res.error || "Failed to delete feedback");
        } else {
          triggerToast("Feedback deleted");
        }
      } catch (err: any) {
        toast.error("Failed to delete feedback");
      }
    }
  };

  const handleDeleteReply = async (feedbackId: string, replyId: string) => {
    if (onDeleteReply) {
      await onDeleteReply(feedbackId, replyId);
    } else {
      try {
        const res = await deleteFeedbackReplyAction(replyId, shareToken, deliveryId || projectId);
        if (res?.error) {
          toast.error(res.error || "Failed to delete reply");
        } else {
          triggerToast("Reply deleted");
        }
      } catch (err: any) {
        toast.error("Failed to delete reply");
      }
    }
  };

  const handleEditFeedback = async (feedbackId: string, newText: string) => {
    if (onEditFeedback) {
      await onEditFeedback(feedbackId, newText);
    } else {
      try {
        const res = await updateFeedbackAction({
          feedbackId,
          commentText: newText,
          shareToken,
          deliveryId: deliveryId || projectId,
        });
        if (res?.error) {
          toast.error(res.error || "Failed to edit feedback");
        } else {
          triggerToast("Feedback updated");
        }
      } catch (err: any) {
        toast.error("Failed to edit feedback");
      }
    }
  };

  const handleEditReply = async (feedbackId: string, replyId: string, newText: string) => {
    if (onEditReply) {
      await onEditReply(feedbackId, replyId, newText);
    } else {
      try {
        const res = await updateFeedbackReplyAction({
          replyId,
          commentText: newText,
          shareToken,
          deliveryId: deliveryId || projectId,
        });
        if (res?.error) {
          toast.error(res.error || "Failed to edit reply");
        } else {
          triggerToast("Reply updated");
        }
      } catch (err: any) {
        toast.error("Failed to edit reply");
      }
    }
  };

  const handleUploadNewVersion = async (file: File) => {
    if (!workspaceId || !projectId) {
      toast.error("Missing workspace or project configuration for version upload.");
      return;
    }

    const maxSizeBytes = 5 * 1024 * 1024 * 1024; // 5 GB limit
    if (file.size > maxSizeBytes) {
      setUploadError("File exceeds the 5GB limit for version uploads.");
      return;
    }

    setIsUploadingVersion(true);
    setUploadProgress(0);
    setUploadStatusText("Requesting version upload slot...");
    setUploadError(null);
    const controller = new AbortController();
    uploadAbortRef.current = controller;

    try {
      const res = await directUploadMediaFile({
        workspaceId,
        projectId,
        file,
        title: `${activeItem.title} V${nextVersionNumber}`,
        assetType: isStill ? "photo_gallery" : "video",
        assetId: String(activeItem.id),
        aspectRatio: resolvedAspectRatio,
        onProgress: (percent, loaded, total) => {
          setUploadProgress(percent);
          setUploadStatusText(
            `Uploading ${formatBytes(loaded)} of ${formatBytes(total)} (${percent}%)`
          );
        },
        onStatusChange: (status) => setUploadStatusText(status),
        signal: controller.signal,
      });

      if (res && res.assetVersion) {
        triggerToast(
          `Version V${res.assetVersion.versionNumber || nextVersionNumber} uploaded successfully!`
        );
        setShowUploadZone(false);
        setSelectedVersionId(res.assetVersion.id);

        if (onAssetUploaded) {
          onAssetUploaded(res.asset, res.assetVersion);
        }
      }
    } catch (err: any) {
      if (isUploadCancelled(err)) {
        setUploadProgress(0);
        setUploadStatusText("");
        setUploadError("Upload was cancelled.");
      } else {
        console.error("Failed to upload asset version:", err);
        setUploadError(
          err.message || "Failed to upload new version. Please try again."
        );
      }
    } finally {
      setIsUploadingVersion(false);
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
    }
  };

  // The upload's own catch resets the panel.
  const cancelUpload = () => uploadAbortRef.current?.abort();

  const handleMakeVersionActive = async (versionId: string, versionNum: number) => {
    if (!projectId) return;
    try {
      const res = await setActiveVersionAction(String(activeItem.id), versionId, {
        deliveryId: projectId,
        workspaceSlug,
      });
      if (res.success) {
        triggerToast(`V${versionNum} is now the active version for this asset`);
        if (activeItem.versions) {
          const updatedVers = activeItem.versions.map((v) => ({
            ...v,
            isActiveVersion: v.id === versionId,
          }));
          const targetVer = updatedVers.find((v) => v.id === versionId);
          onAssetUploaded?.(
            { ...activeItem, versionId, versionNumber: versionNum },
            targetVer
          );
        }
      } else {
        toast.error(res.error || "Failed to set active version");
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to set active version");
    }
  };

  const handleConfirmDeleteVersion = async () => {
    if (!activeItem || !versionToDelete || !projectId) return;
    setIsDeletingVersion(true);
    try {
      const res = await deleteAssetVersionAction(String(activeItem.id), versionToDelete.id, {
        deliveryId: projectId,
        workspaceSlug,
      });
      if (res.success === false) {
        toast.error(res.error || "Failed to delete version");
      } else {
        triggerToast(`V${versionToDelete.versionNumber} deleted`);
        setSelectedVersionId(res.activeVersionId);
        setActiveCommentId(null);
        setCurrentCutTime(0);
        setCurrentCutTimecode("00:00:00");
        onVersionDeleted?.(String(activeItem.id), res.deletedVersionId, res.activeVersionId);
        setVersionToDelete(null);
      }
    } catch (err: any) {
      toast.error(err.message || "Failed to delete version");
    } finally {
      setIsDeletingVersion(false);
    }
  };

  const handleDownload = () => {
    if (onDownload) {
      onDownload(activeItem, currentVersion);
      return;
    }
    const dlUrl =
      currentVersion?.downloadUrl ||
      currentVersion?.rawFileUrl ||
      activeItem.downloadUrl ||
      activeItem.mediaUrl ||
      activeItem.url ||
      activeItem.rawUrl ||
      (isStill ? activeItem.src : "");
    if (!dlUrl) {
      toast.error("No master file available for download.");
      return;
    }
    const filename = getDownloadFilename(
      activeItem.title,
      currentVersion?.versionNumber || activeVersionNumber,
      dlUrl,
      activeItem.type || (isStill ? "photo" : "video")
    );
    triggerDirectDownload(dlUrl, filename);
    triggerToast(`Downloading ${activeItem.title}`);
  };

  const isApproved =
    activeItem.status === "approved" || Boolean(activeItem.isApproved);
  const hasApprovalSection =
    showApproval !== undefined
      ? showApproval
      : Boolean(
          onToggleApproval ||
            activeItem.status ||
            activeItem.isApproved !== undefined
        );

  return (
    <UniversalDialogRoot
      open={Boolean(activeItem)}
      onOpenChange={(open) => !open && onClose()}
    >
      <UniversalDialogContent
        size="3xl"
        showCloseButton={false}
        overlayClassName="bg-black/85 backdrop-blur-md"
        className="max-sm:!fixed max-sm:!inset-0 max-sm:!h-[100dvh] max-sm:!max-h-[100dvh] max-sm:!w-full max-sm:!max-w-none max-sm:!rounded-none max-sm:!border-0 max-sm:!translate-x-0 max-sm:!translate-y-0 max-sm:!top-0 max-sm:!left-0 w-full sm:max-w-3xl max-h-[92vh] overflow-hidden flex flex-col p-0 bg-[#141418]/95 backdrop-blur-2xl border border-white/10 shadow-2xl rounded-3xl text-white outline-none"
      >
        <div className="flex flex-col h-full max-h-[92vh] max-sm:h-full max-sm:max-h-[100dvh] w-full overflow-hidden">
          {/* 1. Top Minimalist Header */}
          <div className="p-4 sm:p-6 pb-2 shrink-0 pt-safe">
            <LightboxHeader
              title={activeItem.title}
              isStill={isStill}
              fileSizeText={fileSizeText}
              activeVersionNumber={activeVersionNumber}
              hasVersions={allVersions.length > 0}
              category={activeItem.category}
              displayAspectRatio={displayAspectRatio}
              timecode={activeItem.tc}
              status={activeItem.status}
              onBack={onBack}
              onClose={onClose}
              headerExtra={headerExtra}
              showShareLink={showShareLink}
              onShareLink={async () => {
                if (typeof window === "undefined") return;
                if (await copyToClipboard(window.location.href, "the link")) {
                  triggerToast("Link copied to clipboard");
                }
              }}
              onEditAsset={
                onEditAsset ? () => onEditAsset(activeItem) : undefined
              }
              onDeleteAsset={
                onDeleteAsset ? () => setShowDeleteConfirm(true) : undefined
              }
            />
          </div>

          {/* Scrollable Stage & Feedback Content */}
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-4 sm:px-6 pb-safe pb-8 pt-1 flex flex-col gap-4">
            {/* 2. Media Player Stage */}
        <div className="w-full shrink-0">
          <LightboxPlayerStage
            keyId={currentVersion?.id || String(activeItem.id)}
            playerRef={cutPlayerRef}
            isStill={isStill}
            mediaSrc={videoOrPhotoSrc}
            isProcessing={
              currentVersion?.transcodingStatus === "pending" ||
              currentVersion?.transcodingStatus === "processing"
            }
            posterUrl={posterUrl}
            title={`${activeItem.title}${
              allVersions.length > 0 ? ` (V${activeVersionNumber})` : ""
            }`}
            resolvedAspectRatio={resolvedAspectRatio}
            watermarkMedia={watermarkMedia}
            watermarkText={watermarkText || "PREVIEW WATERMARK"}
            feedbackList={hasFeedbackMode ? currentVersionFeedback : []}
            activeCommentId={activeCommentId}
            onCommentSelect={(commentId, timestamp) => {
              setActiveCommentId(commentId);
              if (
                !isStill &&
                timestamp !== null &&
                timestamp !== undefined
              ) {
                cutPlayerRef.current?.seekTo(timestamp);
              }
            }}
            onTimeChange={(time, tc) => {
              if (!isStill) {
                setCurrentCutTime(time);
                setCurrentCutTimecode(tc);
              }
            }}
            onPrev={onPrev}
            onNext={onNext}
          />
        </div>

        {/* 3. Version Pills & Manage Versions Section */}
        {showVersions && (
          <div className="flex flex-col gap-3 w-full">
            <LightboxVersionBar
              versions={allVersions}
              selectedVersionId={currentVersion?.id || selectedVersionId}
              onSelectVersion={(verId) => {
                setSelectedVersionId(verId);
                setActiveCommentId(null);
                setCurrentCutTime(0);
                setCurrentCutTimecode("00:00:00");
              }}
              allFeedback={allAssetFeedback}
              seenNoteIds={seenNoteIds}
              canMakeActive={Boolean(workspaceId && projectId)}
              onMakeVersionActive={handleMakeVersionActive}
              canDeleteVersion={Boolean(canDeleteVersion && workspaceId && projectId)}
              onDeleteVersion={(verId, verNum) => setVersionToDelete({ id: verId, versionNumber: verNum })}
              isDeletingVersion={isDeletingVersion}
              canUploadVersion={Boolean(workspaceId && projectId)}
              showUploadZone={showUploadZone}
              onToggleUploadZone={() => setShowUploadZone((prev) => !prev)}
              isUploadingVersion={isUploadingVersion}
              nextVersionNumber={nextVersionNumber}
              onEditAsset={onEditAsset ? () => onEditAsset(activeItem) : undefined}
            />

            {/* Expandable Version Upload Dropzone */}
            {showUploadZone && (
              <LightboxVersionUpload
                nextVersionNumber={nextVersionNumber}
                isStill={isStill}
                isUploading={isUploadingVersion}
                uploadProgress={uploadProgress}
                uploadStatusText={uploadStatusText}
                uploadError={uploadError}
                onUploadFile={handleUploadNewVersion}
                onCancelUpload={cancelUpload}
                onClose={() => {
                  setShowUploadZone(false);
                  setUploadError(null);
                }}
              />
            )}
          </div>
        )}

        {/* 4. Action Buttons Row (Download & Approve) */}
        {(hasApprovalSection || showDownload) && (
          <div className="flex items-center gap-2.5 sm:gap-3 pt-1 flex-wrap w-full">
            {/* Download Button */}
            {showDownload && (
              <Button
                type="button"
                onClick={handleDownload}
                className="flex-1 sm:flex-none relative overflow-hidden inline-flex items-center justify-center gap-2 font-bold text-xs sm:text-sm tracking-wider uppercase rounded-xl sm:rounded-2xl px-5 sm:px-6 py-3 text-white transition-all duration-200 cursor-pointer shadow-lg hover:scale-[1.02] active:scale-[0.98] border border-[rgba(var(--acc2-rgb,255,138,69),0.55)] bg-gradient-to-b from-[rgba(var(--acc2-rgb,255,138,69),0.55)] via-[rgba(var(--acc-rgb,245,85,29),0.48)] to-[rgba(var(--acc-dk-rgb,175,50,15),0.6)] backdrop-blur-md shadow-[inset_0_1px_1px_rgba(255,255,255,0.4),0_8px_20px_-6px_rgba(var(--acc-rgb,245,85,29),0.55)] min-h-[44px] h-auto"
              >
                <Download className="size-4 shrink-0" />
                <span>DOWNLOAD</span>
              </Button>
            )}

            {/* Approval Button */}
            {hasApprovalSection &&
              (onToggleApproval ? (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        onClick={() =>
                          onToggleApproval(
                            String(activeItem.id),
                            activeItem.status || (isApproved ? "approved" : "in_review")
                          )
                        }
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
                    }
                  />
                  <TooltipContent>
                    {isApproved
                      ? "Click to request revisions on this cut"
                      : "Approve this asset version"}
                  </TooltipContent>
                </Tooltip>
              ) : (
                <div
                  className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-2 font-bold text-xs sm:text-sm tracking-wider uppercase rounded-xl sm:rounded-2xl px-5 sm:px-6 py-3 backdrop-blur-md shadow-md min-h-[44px] ${
                    isApproved
                      ? "bg-emerald-500/15 border border-emerald-500/40 text-emerald-400"
                      : "bg-white/[0.05] border border-white/10 text-zinc-400"
                  }`}
                >
                  {isApproved ? (
                    <>
                      <Check className="size-4 stroke-[2.5] shrink-0" />
                      <span>Approved</span>
                    </>
                  ) : (
                    <>
                      <Clock className="size-4 stroke-[2.5] shrink-0 text-primary" />
                      <span>Awaiting client approval</span>
                    </>
                  )}
                </div>
              ))}
          </div>
        )}

        {/* 5. Client Comments Section */}
        {hasFeedbackMode && (
          <div className="w-full">
            <LightboxFeedbackDrawer
              // Per version: what counts as new is fixed when its notes are first shown.
              key={`${activeItem.id}-${targetVersionId ?? ""}`}
              focusFeedbackId={focusFeedbackId}
              seenNoteIds={seenNoteIds}
              onNotesSeen={
                onNotesSeen && targetVersionId
                  ? (ids, through) => onNotesSeen(targetVersionId, ids, through)
                  : undefined
              }
              assetTitle={activeItem.title}
              isStill={isStill}
              activeVersionNumber={activeVersionNumber}
              feedbackList={currentVersionFeedback}
              activeCommentId={activeCommentId}
              currentCutTimecode={currentCutTimecode}
              onSelectComment={(commentId, timestamp) => {
                setActiveCommentId(commentId);
                if (
                  !isStill &&
                  timestamp !== null &&
                  timestamp !== undefined
                ) {
                  cutPlayerRef.current?.seekTo(timestamp);
                }
              }}
              sendingNoteId={sendingNoteId}
              onAddFeedback={handleSendFeedback}
              onAddReply={handleSendReply}
              onToggleResolve={handleToggleResolve}
              onDeleteFeedback={handleDeleteFeedback}
              onDeleteReply={handleDeleteReply}
              onEditFeedback={handleEditFeedback}
              onEditReply={handleEditReply}
            />
          </div>
        )}

        {/* 6. Optional Custom Footer / Inquiry CTAs */}
        {footerExtra && (
          <div className="w-full pt-3 mt-1 border-t border-white/10 flex items-center justify-between text-xs text-zinc-400 shrink-0">
            {footerExtra}
          </div>
        )}
          </div>
        </div>
      </UniversalDialogContent>

      <DeleteConfirmDialog
        isOpen={showDeleteConfirm}
        onOpenChange={setShowDeleteConfirm}
        title="Delete Deliverable Asset"
        itemName={activeItem.title}
        description="Are you sure you want to permanently delete this asset? All versions and feedback notes for this asset will also be removed."
        isDeleting={isDeletingAsset}
        onConfirm={async () => {
          if (!onDeleteAsset) return;
          setIsDeletingAsset(true);
          try {
            await onDeleteAsset(activeItem);
            setShowDeleteConfirm(false);
            onClose();
          } finally {
            setIsDeletingAsset(false);
          }
        }}
      />

      <DeleteConfirmDialog
        isOpen={Boolean(versionToDelete)}
        onOpenChange={(open) => {
          if (!open) setVersionToDelete(null);
        }}
        title={versionToDelete ? `Delete V${versionToDelete.versionNumber}` : "Delete Version"}
        itemName={versionToDelete ? `${activeItem.title} — V${versionToDelete.versionNumber}` : undefined}
        description="Are you sure you want to permanently delete this version? Its media file and feedback notes will be removed, while your other versions stay intact."
        isDeleting={isDeletingVersion}
        onConfirm={handleConfirmDeleteVersion}
      />
    </UniversalDialogRoot>
  );
}
