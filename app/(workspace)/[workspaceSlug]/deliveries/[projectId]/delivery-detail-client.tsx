"use client";

import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import { useState,
  useCallback, useOptimistic, useTransition, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AssetMultiUploader } from "@/components/workspaces/asset-multi-uploader";
import {
  approveCutAction,
  unapproveAllAssetsAction,
  toggleAssetApprovalAction,
  deleteAssetAction,
  deleteDeliveryAction,
  updateAssetAction,
  updateDeliveryAppearanceAction,
  loadMoreDeliveryAssetsAction,
  reorderDeliveryAssetsAction,
} from "@/app/actions/deliveries";
import { SiloDialog, type SiloDialogMode } from "@/components/silo/silo-dialog";
import { ArchivedProject } from "@/components/silo/archived-project";
import { isInSilo } from "@/core/entities/delivery";
import {
  toggleFeedbackResolvedAction,
  deleteFeedbackAction,
  deleteFeedbackReplyAction,
  updateFeedbackAction,
  updateFeedbackReplyAction,
  markFeedbackSeenAction,
} from "@/app/actions/feedback";
import { resolveThumbnailUrl, resolveMediaUrl } from "@/lib/media";
import {
  useDeliveryAssets,
  applyUploadComplete,
  applyDeleteAsset,
  applyToggleApproval,
  applyApproveAll,
  applyUpdateAsset,
  applyReorderDeliveryAssets,
  mutatePrefix,
} from "@/lib/swr";
import { reorderSubsetInFullList } from "@/lib/media-order";
import { EditAssetDialog, type EditableAssetItem } from "@/components/workspaces/edit-asset-dialog";
import { useModals } from "@/components/modals";
import { DeleteConfirmDialog } from "@/components/workspaces/delete-confirm-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useOptionalEntitlements } from "@/components/providers/entitlements-provider";

// Modular Subcomponents
import { DeliveryHeroBanner } from "./_components/delivery-hero-banner";
import { DeliveryProgressBar } from "./_components/delivery-progress-bar";
import { DeliveryAppearanceCard } from "./_components/delivery-appearance-card";
import { DeliveryAssetsGallery } from "./_components/delivery-assets-gallery";
import { DeliveryProjectDetailsCard } from "./_components/delivery-project-details-card";
import { ShareLinkDialog, ShareLinksDialog } from "./_components/lazy-share-dialogs";
import { EditDeliveryDialog } from "./_components/edit-delivery-dialog";
import { PublishPortfolioDialog } from "./_components/publish-portfolio-dialog";
import { FloatingUploadProgress } from "./_components/floating-upload-progress";
import { newestUnseenNote, unseenIds } from "@/lib/feedback/new-notes";
import { addSeenNotes, useSeenNotes } from "@/lib/feedback/seen-store";
import { AssetLightboxModal, DownloadPackageModal } from "@/components/workspaces/lazy-media-modals";

// Shared Types
import type {
  AssetVersionItem,
  FeedbackItem,
  FeedbackReplyItem,
  GalleryItem,
  AppearanceSettings,
  UploadProgressState,
  DeliveryDetailClientProps,
} from "./_components/types";

// Re-export types for backward-compatibility with page.tsx
export type {
  AssetVersionItem,
  FeedbackItem,
  GalleryItem,
  AppearanceSettings,
  UploadProgressState,
  DeliveryDetailClientProps,
};

type ActiveDialog =
  | "share"
  | "edit-delivery"
  | "publish"
  | "download-package"
  | "confirm-delete-delivery"
  | null;

type GalleryOptimisticAction =
  | { type: "approve-all" }
  | { type: "unapprove-all" }
  | { type: "toggle-approval"; id: string; isApproved: boolean }
  | { type: "delete"; id: string }
  | { type: "reorder"; orderedIds: string[] }
  | {
      type: "update";
      item: { id: string; title: string; aspectRatio?: string; src?: string };
    }
  | {
      type: "upload-complete";
      uploadedAsset: any;
      uploadedVersion: any;
      durationStr: string;
      resolvedSrc: string;
      isPhoto: boolean;
    }
  | {
      type: "add-feedback";
      itemId: string;
      feedback: FeedbackItem;
    }
  | {
      type: "add-feedback-reply";
      itemId: string;
      feedbackId: string;
      reply: FeedbackReplyItem;
    }
  | {
      type: "toggle-feedback-resolved";
      itemId: string;
      feedbackId: string;
      isResolved: boolean;
    }
  | {
      type: "delete-feedback";
      itemId: string;
      feedbackId: string;
    }
  | {
      type: "delete-feedback-reply";
      itemId: string;
      feedbackId: string;
      replyId: string;
    }
  | {
      type: "edit-feedback";
      itemId: string;
      feedbackId: string;
      commentText: string;
    }
  | {
      type: "edit-feedback-reply";
      itemId: string;
      feedbackId: string;
      replyId: string;
      commentText: string;
    };

export function DeliveryDetailClient({
  workspace,
  portfolio,
  project,
  assets,
  initialTotalAssetsCount,
  initialApprovedCount,
  initialHasMore = false,
  initialFeedback,
  openNote = null,
  features,
  whatsappAvailable = false,
  canManageLinks = true,
  linksEnabled = false,
}: DeliveryDetailClientProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [isSavingAsset, startSavingAsset] = useTransition();

  const entitlements = useOptionalEntitlements();
  const canWatermark = entitlements?.can.watermark ?? (features ? Boolean(features.watermark) : false);
  // Plan includes The Silo and its kill switch (SILO_ENABLED) is on; hidden otherwise.
  const canUseSilo = entitlements?.can.useSiloArchive ?? false;

  const { setShowTrashModal } = useModals();
  const { canEdit, canAdmin, memberName } = useWorkspaceRole();

  // 1. Consolidated Dialog Discriminator (Replaces 4 boolean useStates)
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null);
  const [isDeletingDelivery, setIsDeletingDelivery] = useState(false);

  // 2. Asset Editing State (Replaces isOpen + item duplication)
  const [editingAssetItem, setEditingAssetItem] = useState<EditableAssetItem | null>(null);

  // 3. Ephemeral Uploading & Reordering State
  const [showUploader, setShowUploader] = useState(false);
  const [showAssetAddedBadge, setShowAssetAddedBadge] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressState | null>(null);
  const [isReordering, setIsReordering] = useState(false);

  // 4. Initial Gallery Items Derivation from Server Props
  const initialItems: GalleryItem[] = useMemo(() => {
    const isLegacyProjectApproved =
      project.status === "approved" &&
      assets &&
      assets.length > 0 &&
      assets.every((a) => !a.isApproved);

    return assets && assets.length > 0
      ? assets.map((a) => {
          const activeVer = a.activeVersion || a.versions[0];
          const isPhoto = a.type === "still" || a.type === "photo" || a.type === "photo_gallery";
          let durationStr = "STILL";
          if (!isPhoto) {
            if (activeVer?.durationSeconds) {
              const mins = Math.floor(activeVer.durationSeconds / 60);
              const secs = Math.round(activeVer.durationSeconds % 60);
              durationStr = `${mins.toString().padStart(2, "0")}:${secs
                .toString()
                .padStart(2, "0")}`;
            } else {
              durationStr = "00:45";
            }
          }
          return {
            id: a.id,
            versionId: activeVer?.id,
            versionNumber: activeVer?.versionNumber || 1,
            totalVersions: a.versions?.length || 1,
            versions: a.versions || [],
            title: a.title,
            type: isPhoto ? "photo" : "video",
            aspectRatio: a.aspectRatio || "16:9",
            duration: durationStr,
            src:
              resolveThumbnailUrl(activeVer?.thumbnailUrl, activeVer?.rawFileUrl, isPhoto) || "",
            status: a.isApproved || isLegacyProjectApproved ? "approved" : "review",
            rawUrl: resolveMediaUrl(activeVer?.rawFileUrl),
            downloadUrl: resolveMediaUrl(activeVer?.downloadUrl || activeVer?.rawFileUrl),
            fileSizeBytes: activeVer?.fileSizeBytes || 0,
            hlsUrl: resolveMediaUrl(activeVer?.hlsManifestUrl),
            videoUrl:
              resolveMediaUrl(activeVer?.hlsManifestUrl) ||
              resolveMediaUrl(activeVer?.rawFileUrl),
            feedback: a.feedback || [],
            createdAt: a.createdAt || activeVer?.createdAt,
          };
        })
      : [];
  }, [assets, project.status]);

  // SWR Hook for Delivery Assets & Revalidations
  const {
    items: swrItems,
    totalCount: swrTotalCount,
    hasMore: swrHasMore,
    mutate,
  } = useDeliveryAssets(project.id, {
    items: initialItems,
    totalCount: initialTotalAssetsCount ?? initialItems.length,
    hasMore: initialHasMore,
  });

  const linkedAssetId = openNote?.assetId ?? null;

  // Master loaded items state that persists across chunk loads
  const [loadedItems, setLoadedItems] = useState<GalleryItem[]>(initialItems);

  useEffect(() => {
    if (swrItems && swrItems.length > 0) {
      // A file opened by a link can be past the first page, and missing from a list cached earlier.
      const linkedId = new URLSearchParams(window.location.search).get("asset") ?? linkedAssetId;
      setLoadedItems((prev) => {
        const linked = swrItems.some((i) => i.id === linkedId) ? undefined : prev.find((i) => i.id === linkedId);
        return linked ? [...swrItems, linked] : swrItems;
      });
    }
  }, [swrItems, linkedAssetId]);

  // Pagination states
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(initialHasMore);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [totalAssetsCountState, setTotalAssetsCountState] = useState(
    initialTotalAssetsCount ?? initialItems.length
  );
  const [approvedCountState, setApprovedCountState] = useState(
    project.status === "approved" && (initialApprovedCount ?? 0) === 0
      ? initialTotalAssetsCount ?? initialItems.length
      : initialApprovedCount ?? initialItems.filter((i) => i.status === "approved").length
  );

  // 5. React 19 Optimistic Gallery (Eliminates manual state duplication and stale router.refresh() bugs)
  const [items, setOptimisticItems] = useOptimistic(
    loadedItems,
    (prev: GalleryItem[], action: GalleryOptimisticAction): GalleryItem[] => {
      switch (action.type) {
        case "approve-all":
          return prev.map((item) => ({ ...item, status: "approved" as const }));
        case "unapprove-all":
          return prev.map((item) => ({ ...item, status: "review" as const }));
        case "toggle-approval":
          return prev.map((item) =>
            item.id === action.id
              ? { ...item, status: action.isApproved ? "approved" : "review" }
              : item
          );
        case "delete":
          return prev.filter((item) => item.id !== action.id);
        case "reorder":
          return reorderSubsetInFullList(prev, action.orderedIds);
        case "update":
          return prev.map((i) =>
            i.id === action.item.id
              ? {
                  ...i,
                  title: action.item.title,
                  aspectRatio: action.item.aspectRatio || i.aspectRatio,
                  src: action.item.src || i.src,
                }
              : i
          );
        case "upload-complete": {
          const { uploadedAsset, uploadedVersion, durationStr, resolvedSrc, isPhoto } = action;
          const existingIdx = prev.findIndex((item) => item.id === uploadedAsset.id);
          if (existingIdx >= 0) {
            const existing = prev[existingIdx];
            const newTotalVersions = (existing.totalVersions || 1) + 1;
            const newVersionNumber = uploadedVersion?.versionNumber || newTotalVersions;
            const updatedVersions = uploadedVersion
              ? [...(existing.versions || []).filter((v) => v.id !== uploadedVersion.id), uploadedVersion]
              : existing.versions || [];
            const updatedItem: GalleryItem = {
              ...existing,
              title: uploadedAsset.title || existing.title,
              versionId: uploadedVersion?.id || existing.versionId,
              versionNumber: newVersionNumber,
              totalVersions: newTotalVersions,
              versions: updatedVersions,
              src: resolvedSrc,
              rawUrl: resolveMediaUrl(uploadedVersion?.rawFileUrl) || existing.rawUrl,
              downloadUrl:
                resolveMediaUrl(uploadedVersion?.downloadUrl || uploadedVersion?.rawFileUrl) ||
                existing.downloadUrl ||
                existing.rawUrl,
              hlsUrl: resolveMediaUrl(uploadedVersion?.hlsManifestUrl) || existing.hlsUrl,
              videoUrl:
                resolveMediaUrl(uploadedVersion?.hlsManifestUrl) ||
                resolveMediaUrl(uploadedVersion?.rawFileUrl) ||
                existing.videoUrl,
              duration: durationStr,
            };
            const next = [...prev];
            next[existingIdx] = updatedItem;
            return next;
          } else {
            const newItem: GalleryItem = {
              id: uploadedAsset.id,
              versionId: uploadedVersion?.id,
              versionNumber: uploadedVersion?.versionNumber || 1,
              totalVersions: 1,
              versions: uploadedVersion ? [uploadedVersion] : [],
              title: uploadedAsset.title || "Untitled Asset",
              type: isPhoto ? "photo" : "video",
              aspectRatio: uploadedAsset.aspectRatio || "16:9",
              duration: durationStr,
              src: resolvedSrc,
              status: "review",
              rawUrl: resolveMediaUrl(uploadedVersion?.rawFileUrl),
              downloadUrl: resolveMediaUrl(
                uploadedVersion?.downloadUrl || uploadedVersion?.rawFileUrl
              ),
              hlsUrl: resolveMediaUrl(uploadedVersion?.hlsManifestUrl),
              videoUrl:
                resolveMediaUrl(uploadedVersion?.hlsManifestUrl) ||
                resolveMediaUrl(uploadedVersion?.rawFileUrl),
              createdAt:
                uploadedAsset.createdAt ||
                uploadedVersion?.createdAt ||
                new Date().toISOString(),
            };
            return [newItem, ...prev];
          }
        }
        case "add-feedback":
          return prev.map((item) => {
            if (item.id !== action.itemId) return item;
            const existing = item.feedback || [];
            if (existing.some((f) => f.id === action.feedback.id)) {
              return item;
            }
            return {
              ...item,
              feedback: [...existing, action.feedback],
            };
          });
        case "add-feedback-reply":
          return prev.map((item) => {
            if (item.id !== action.itemId) return item;
            return {
              ...item,
              feedback: (item.feedback || []).map((fb) => {
                if (fb.id !== action.feedbackId) return fb;
                const existingReplies = fb.replies || [];
                if (existingReplies.some((r) => r.id === action.reply.id)) {
                  return fb;
                }
                return {
                  ...fb,
                  replies: [...existingReplies, action.reply],
                };
              }),
            };
          });
        case "toggle-feedback-resolved":
          return prev.map((item) =>
            item.id === action.itemId
              ? {
                  ...item,
                  feedback: (item.feedback || []).map((fb) =>
                    fb.id === action.feedbackId
                      ? { ...fb, isResolved: action.isResolved }
                      : fb
                  ),
                }
              : item
          );
        case "delete-feedback":
          return prev.map((item) =>
            item.id === action.itemId
              ? {
                  ...item,
                  feedback: (item.feedback || []).filter((fb) => fb.id !== action.feedbackId),
                }
              : item
          );
        case "delete-feedback-reply":
          return prev.map((item) =>
            item.id === action.itemId
              ? {
                  ...item,
                  feedback: (item.feedback || []).map((fb) =>
                    fb.id === action.feedbackId
                      ? {
                          ...fb,
                          replies: (fb.replies || []).filter((r) => r.id !== action.replyId),
                        }
                      : fb
                  ),
                }
              : item
          );
        case "edit-feedback":
          return prev.map((item) =>
            item.id === action.itemId
              ? {
                  ...item,
                  feedback: (item.feedback || []).map((fb) =>
                    fb.id === action.feedbackId
                      ? {
                          ...fb,
                          commentText: action.commentText,
                          updatedAt: new Date().toISOString(),
                        }
                      : fb
                  ),
                }
              : item
          );
        case "edit-feedback-reply":
          return prev.map((item) =>
            item.id === action.itemId
              ? {
                  ...item,
                  feedback: (item.feedback || []).map((fb) =>
                    fb.id === action.feedbackId
                      ? {
                          ...fb,
                          replies: (fb.replies || []).map((r) =>
                            r.id === action.replyId
                              ? {
                                  ...r,
                                  commentText: action.commentText,
                                  updatedAt: new Date().toISOString(),
                                }
                              : r
                          ),
                        }
                      : fb
                  ),
                }
              : item
          );
        default:
          return prev;
      }
    }
  );

  // 6. Project Metadata Object (Consolidates separate string states)
  const [projectMeta, setProjectMeta] = useState({
    title: project.title || "Untitled delivery",
    clientName: project.clientName || "",
    clientEmail: project.clientEmail || "",
    clientPhone: project.clientPhone || "",
    description: project.description || "",
    status: project.status || "draft",
    siloStatus: (project as any).siloStatus ?? null,
  });
  const [siloDialog, setSiloDialog] = useState<SiloDialogMode | null>(null);

  // 7. Cover Thumbnail: the custom cover (signed by the page; uploaded and saved from the
  //    Edit delivery dialog), else the first file.
  const [customCoverUrl, setCustomCoverUrl] = useState<string | null>(
    (project.appearance as any)?.coverThumbnailUrl || null
  );
  const coverThumbnailUrl = customCoverUrl || items[0]?.src || "";

  // 8. Appearance Settings State
  const [appearance, setAppearance] = useState<AppearanceSettings>({
    cardSize: project.appearance?.cardSize || "M",
    aspectRatioSetting: project.appearance?.aspectRatioSetting || "masonry",
    thumbnailScale: project.appearance?.thumbnailScale || "Fill",
    showCardInfo: project.appearance?.showCardInfo ?? true,
    watermarkMedia: canWatermark ? (project.appearance?.watermarkMedia ?? true) : false,
  });

  // 9. Lightbox ID with Browser History Sync (Supports Back button and Deep Linking)
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null);
  // ?note=: the note the lightbox opens on.
  const [focusNoteId, setFocusNoteId] = useState<string | null>(null);
  const seenNoteIds = useSeenNotes();

  useEffect(() => {
    const syncWithUrl = () => {
      if (typeof window === "undefined") return;
      const params = new URLSearchParams(window.location.search);
      setActiveAssetId(params.get("asset"));
      setFocusNoteId(params.get("note"));
    };
    // ?notes=open becomes the note it stands for, so a reload or a copied link opens that same one.
    const url = new URL(window.location.href);
    if (url.searchParams.has("notes")) {
      url.searchParams.delete("notes");
      if (openNote) {
        url.searchParams.set("asset", openNote.assetId);
        url.searchParams.set("note", openNote.noteId);
      }
      window.history.replaceState(null, "", url.toString());
    }
    syncWithUrl();
    window.addEventListener("popstate", syncWithUrl);
    return () => window.removeEventListener("popstate", syncWithUrl);
  }, [openNote?.assetId, openNote?.noteId]);

  const handleOpenLightbox = (item: GalleryItem, noteId: string | null = null) => {
    setActiveAssetId(item.id);
    setFocusNoteId(noteId);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("asset", item.id);
      if (noteId) url.searchParams.set("note", noteId);
      else url.searchParams.delete("note");
      window.history.pushState(null, "", url.toString());
    }
  };

  const handleOpenUnseen = (item: GalleryItem) => {
    handleOpenLightbox(item, newestUnseenNote(item.feedback ?? [], seenNoteIds)?.id ?? null);
  };

  const handleNotesSeen = useCallback(
    (assetVersionId: string, newIds: string[], through: string) => {
      addSeenNotes(newIds);
      // If it isn't saved, the notes show as new again next time: nothing to tell the user.
      markFeedbackSeenAction({ deliveryId: project.id, assetVersionId, through }).catch(() => {});
    },
    [project.id]
  );

  const handleCloseLightbox = () => {
    setActiveAssetId(null);
    setFocusNoteId(null);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("asset");
      url.searchParams.delete("note");
      window.history.pushState(null, "", url.pathname + (url.search ? url.search : ""));
    }
  };

  // Derived active item (Eliminates parallel activeItem state updates)
  const activeItem = useMemo(() => {
    if (!activeAssetId) return null;
    return items.find((i) => i.id === activeAssetId) || null;
  }, [items, activeAssetId]);

  const [feedbackList, setFeedbackList] = useState<FeedbackItem[]>(initialFeedback);
  const [currentShareToken, setCurrentShareToken] = useState(project.shareToken);
  // The primary link's short code, kept with its token: a new URL replaces both.
  const [currentShortCode, setCurrentShortCode] = useState(project.shortCode ?? null);
  const [isDownloadAllowed, setIsDownloadAllowed] = useState(project.isDownloadAllowed ?? false);
  const [isCommentAllowed, setIsCommentAllowed] = useState(project.isCommentAllowed ?? true);
  const shareUrl = `/deliver/${currentShareToken}`;

  const triggerToast = (msg: string) => {
    toast.success(msg);
  };

  // ── Actions & Handlers ──────────────────────────────────────────────────────────

  const handleAppearanceChange = async (newSettings: AppearanceSettings) => {
    setAppearance(newSettings);
    const res = await updateDeliveryAppearanceAction(project.id, newSettings, workspace.slug);
    if (res?.success) {
      const layoutLabel =
        newSettings.aspectRatioSetting === "masonry"
          ? "Masonry layout"
          : `${newSettings.aspectRatioSetting} ratio`;
      toast.success("Appearance updated", {
        description: `Saved: ${layoutLabel} (${newSettings.cardSize} cards, ${newSettings.thumbnailScale} scale)`,
      });
    } else if (res?.error) {
      toast.error(res.error || "Failed to update appearance");
    }
  };

  const handleApproveCut = async () => {
    startTransition(async () => {
      setOptimisticItems({ type: "approve-all" });
      setLoadedItems((prev) => prev.map((item) => ({ ...item, status: "approved" as const })));
      mutate((curr) => (curr ? applyApproveAll(curr, true) : curr), { revalidate: false });
      setApprovedCountState(totalAssetsCountState);
      setProjectMeta((prev) => ({ ...prev, status: "approved" }));
      const res = await approveCutAction(project.id, workspace.brandName || "Filmmaker");
      if (res.success) {
        triggerToast("Delivery room marked as APPROVED");
      } else {
        toast.error(res.error || "Failed to approve cut");
      }
    });
  };

  const handleUnapproveCut = async () => {
    startTransition(async () => {
      setOptimisticItems({ type: "unapprove-all" });
      setLoadedItems((prev) => prev.map((item) => ({ ...item, status: "review" as const })));
      mutate((curr) => (curr ? applyApproveAll(curr, false) : curr), { revalidate: false });
      setApprovedCountState(0);
      setProjectMeta((prev) => ({ ...prev, status: "in_review" }));
      const res = await unapproveAllAssetsAction(project.id);
      if (res.success) {
        toast.info("Delivery approval undone — assets returned to review");
      } else {
        toast.error(res.error || "Failed to unapprove cut");
      }
    });
  };

  const handleToggleAssetApproval = async (itemId: string, currentStatus: string) => {
    const newIsApproved = currentStatus !== "approved";
    const nextApprovedCount = newIsApproved
      ? Math.min(totalAssetsCountState, approvedCountState + 1)
      : Math.max(0, approvedCountState - 1);
    const nextProjectStatus =
      totalAssetsCountState > 0 && nextApprovedCount >= totalAssetsCountState
        ? "approved"
        : projectMeta.status === "approved"
        ? "in_review"
        : projectMeta.status;

    startTransition(async () => {
      setOptimisticItems({ type: "toggle-approval", id: itemId, isApproved: newIsApproved });
      setLoadedItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? { ...item, status: newIsApproved ? "approved" : "review" }
            : item
        )
      );
      mutate(
        (curr) => (curr ? applyToggleApproval(curr, itemId, newIsApproved) : curr),
        { revalidate: false }
      );
      setApprovedCountState(nextApprovedCount);
      setProjectMeta((prev) => ({ ...prev, status: nextProjectStatus }));
      const res = await toggleAssetApprovalAction(project.id, itemId, newIsApproved);
      if (res.success) {
        if (res.delivery?.status) {
          setProjectMeta((prev) => ({ ...prev, status: res.delivery!.status }));
        }
        if (newIsApproved) {
          triggerToast("Asset approved");
        } else {
          toast.info("Approval removed — asset marked for review");
        }
      } else {
        toast.error(res.error || "Failed to toggle asset approval");
      }
    });
  };

  const handleDeleteAsset = async (item: GalleryItem) => {
    startTransition(async () => {
      setOptimisticItems({ type: "delete", id: item.id });
      setLoadedItems((prev) => prev.filter((i) => i.id !== item.id));
      setTotalAssetsCountState((prev) => Math.max(0, prev - 1));
      if (item.status === "approved") {
        setApprovedCountState((prev) => Math.max(0, prev - 1));
      }
      if (activeAssetId === item.id) {
        handleCloseLightbox();
      }
      try {
        const res = await deleteAssetAction(item.id, {
          deliveryId: project.id,
          workspaceSlug: workspace.slug,
        });
        if (res.success) {
          triggerToast(`Asset "${item.title}" moved to Trash`);
        } else {
          toast.error(res.error || "Failed to move asset to trash");
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to move asset to trash");
      }
    });
  };

  const handleDeleteItemFromGallery = async (itemId: string) => {
    const targetItem = items.find((i) => i.id === itemId);
    if (!targetItem) {
      startTransition(() => {
        setOptimisticItems({ type: "delete", id: itemId });
      });
      return;
    }
    await handleDeleteAsset(targetItem);
  };

  const handleOpenEditAsset = (item: GalleryItem) => {
    setEditingAssetItem({
      id: item.id,
      title: item.title,
      thumbnailUrl: item.src,
      aspectRatio: item.aspectRatio,
      type: item.type === "photo" ? "still" : "film",
    });
  };

  const handleSaveAssetEdit = async (updated: {
    id: string;
    title: string;
    description?: string;
    category?: string;
    thumbnailUrl?: string;
    aspectRatio?: string;
  }) => {
    startSavingAsset(async () => {
      setOptimisticItems({
        type: "update",
        item: {
          id: updated.id,
          title: updated.title,
          aspectRatio: updated.aspectRatio,
          src: updated.thumbnailUrl,
        },
      });

      setLoadedItems((prev) =>
        prev.map((i) =>
          i.id === updated.id
            ? {
                ...i,
                title: updated.title,
                aspectRatio: updated.aspectRatio || i.aspectRatio,
                src: updated.thumbnailUrl || i.src,
              }
            : i
        )
      );

      try {
        const res = await updateAssetAction(
          updated.id,
          {
            title: updated.title,
            description: updated.description,
            category: updated.category,
            thumbnailUrl: updated.thumbnailUrl,
            aspectRatio: updated.aspectRatio,
          },
          {
            deliveryId: project.id,
            workspaceSlug: workspace.slug,
          }
        );

        if (res.success) {
          triggerToast(`Updated "${updated.title}" successfully`);
        } else {
          toast.error(res.error || "Failed to update asset");
        }
      } catch (err: any) {
        toast.error(err.message || "Failed to update asset");
      }
    });
  };

  const handleAssetUploaded = (uploadedAsset: any, uploadedVersion?: any) => {
    const isPhoto =
      uploadedAsset.type === "still" ||
      uploadedAsset.type === "photo" ||
      uploadedAsset.type === "photo_gallery";

    let durationStr = "STILL";
    if (!isPhoto) {
      if (uploadedVersion?.durationSeconds) {
        const mins = Math.floor(uploadedVersion.durationSeconds / 60);
        const secs = Math.round(uploadedVersion.durationSeconds % 60);
        durationStr = `${mins.toString().padStart(2, "0")}:${secs
          .toString()
          .padStart(2, "0")}`;
      } else {
        durationStr = "00:45";
      }
    }

    const resolvedSrc =
      resolveThumbnailUrl(
        uploadedVersion?.thumbnailUrl,
        uploadedVersion?.rawFileUrl,
        isPhoto
      ) ||
      resolveMediaUrl(uploadedVersion?.thumbnailUrl || uploadedVersion?.rawFileUrl) ||
      "";

    startTransition(() => {
      setOptimisticItems({
        type: "upload-complete",
        uploadedAsset,
        uploadedVersion,
        durationStr,
        resolvedSrc,
        isPhoto,
      });

      setLoadedItems((prev) => {
        const existingIdx = prev.findIndex((item) => item.id === uploadedAsset.id);
        if (existingIdx >= 0) {
          const existing = prev[existingIdx];
          const newTotalVersions = (existing.totalVersions || 1) + 1;
          const newVersionNumber = uploadedVersion?.versionNumber || newTotalVersions;
          const updatedVersions = uploadedVersion
            ? [...(existing.versions || []).filter((v) => v.id !== uploadedVersion.id), uploadedVersion]
            : existing.versions || [];
          const updatedItem: GalleryItem = {
            ...existing,
            title: uploadedAsset.title || existing.title,
            versionId: uploadedVersion?.id || existing.versionId,
            versionNumber: newVersionNumber,
            totalVersions: newTotalVersions,
            versions: updatedVersions,
            src: resolvedSrc,
            rawUrl: resolveMediaUrl(uploadedVersion?.rawFileUrl) || existing.rawUrl,
            downloadUrl:
              resolveMediaUrl(uploadedVersion?.downloadUrl || uploadedVersion?.rawFileUrl) ||
              existing.downloadUrl ||
              existing.rawUrl,
            hlsUrl: resolveMediaUrl(uploadedVersion?.hlsManifestUrl) || existing.hlsUrl,
            videoUrl:
              resolveMediaUrl(uploadedVersion?.hlsManifestUrl) ||
              resolveMediaUrl(uploadedVersion?.rawFileUrl) ||
              existing.videoUrl,
            duration: durationStr,
          };
          const next = [...prev];
          next[existingIdx] = updatedItem;
          return next;
        } else {
          const newItem: GalleryItem = {
            id: uploadedAsset.id,
            versionId: uploadedVersion?.id,
            versionNumber: uploadedVersion?.versionNumber || 1,
            totalVersions: 1,
            versions: uploadedVersion ? [uploadedVersion] : [],
            title: uploadedAsset.title || "Untitled Asset",
            type: isPhoto ? ("photo" as const) : ("video" as const),
            aspectRatio: uploadedAsset.aspectRatio || "16:9",
            duration: durationStr,
            src: resolvedSrc,
            status: "review",
            rawUrl: resolveMediaUrl(uploadedVersion?.rawFileUrl),
            downloadUrl: resolveMediaUrl(
              uploadedVersion?.downloadUrl || uploadedVersion?.rawFileUrl
            ),
            hlsUrl: resolveMediaUrl(uploadedVersion?.hlsManifestUrl),
            videoUrl:
              resolveMediaUrl(uploadedVersion?.hlsManifestUrl) ||
              resolveMediaUrl(uploadedVersion?.rawFileUrl),
            createdAt:
              uploadedAsset.createdAt ||
              uploadedVersion?.createdAt ||
              new Date().toISOString(),
          };
          return [newItem, ...prev];
        }
      });

      const isNew = !loadedItems.some((i) => i.id === uploadedAsset.id);
      if (isNew) {
        setTotalAssetsCountState((prev) => prev + 1);
      }
    });

    setShowAssetAddedBadge(true);
    setTimeout(() => setShowAssetAddedBadge(false), 5000);
  };

  const handleVersionDeleted = (
    assetId: string,
    deletedVersionId: string,
    activeVersionId: string
  ) => {
    setFeedbackList((prev) => prev.filter((f) => f.assetVersionId !== deletedVersionId));
    setLoadedItems((prev) =>
      prev.map((item) => {
        if (item.id !== assetId) return item;
        const remaining = (item.versions || [])
          .filter((v) => v.id !== deletedVersionId)
          .map((v) => ({ ...v, isActiveVersion: v.id === activeVersionId }));
        const nextActive =
          remaining.find((v) => v.id === activeVersionId) || remaining[0];
        const isPhoto = item.type === "photo";
        let durationStr = item.duration;
        if (!isPhoto && nextActive?.durationSeconds) {
          const mins = Math.floor(nextActive.durationSeconds / 60);
          const secs = Math.round(nextActive.durationSeconds % 60);
          durationStr = `${mins.toString().padStart(2, "0")}:${secs
            .toString()
            .padStart(2, "0")}`;
        }
        const resolvedSrc = nextActive
          ? resolveThumbnailUrl(nextActive.thumbnailUrl, nextActive.rawFileUrl, isPhoto) ||
            resolveMediaUrl(nextActive.thumbnailUrl || nextActive.rawFileUrl) ||
            item.src
          : item.src;

        return {
          ...item,
          versionId: nextActive?.id ?? item.versionId,
          versionNumber: nextActive?.versionNumber ?? item.versionNumber,
          totalVersions: remaining.length || 1,
          versions: remaining,
          feedback: (item.feedback || []).filter(
            (f) => f.assetVersionId !== deletedVersionId
          ),
          src: resolvedSrc,
          rawUrl: nextActive ? resolveMediaUrl(nextActive.rawFileUrl) || item.rawUrl : item.rawUrl,
          downloadUrl: nextActive
            ? resolveMediaUrl(nextActive.downloadUrl || nextActive.rawFileUrl) ||
              item.downloadUrl ||
              item.rawUrl
            : item.downloadUrl,
          hlsUrl: nextActive
            ? resolveMediaUrl(nextActive.hlsManifestUrl)
            : item.hlsUrl,
          videoUrl: nextActive
            ? resolveMediaUrl(nextActive.hlsManifestUrl) ||
              resolveMediaUrl(nextActive.rawFileUrl) ||
              item.videoUrl
            : item.videoUrl,
          duration: durationStr,
        };
      })
    );
    router.refresh();
  };

  const handleLoadMore = async (filterTab: "ALL" | "VIDEOS" | "PHOTOS" = "ALL") => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const nextPage = page + 1;
      const res = await loadMoreDeliveryAssetsAction({
        deliveryId: project.id,
        page: nextPage,
        pageSize: 12,
        filter: filterTab,
      });

      if (res.success && res.items) {
        setLoadedItems((prev) => {
          const existingIds = new Set(prev.map((i) => i.id));
          const uniqueNew = (res.items || []).filter((i) => !existingIds.has(i.id));
          return [...prev, ...uniqueNew];
        });
        setPage(nextPage);
        setHasMore(Boolean(res.hasMore));
        if (res.totalCount !== undefined) {
          setTotalAssetsCountState(res.totalCount);
        }
        if (res.approvedCount !== undefined) {
          setApprovedCountState(res.approvedCount);
        }
      } else {
        toast.error(res.error || "Failed to load more assets");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to load more assets");
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleToggleResolveFeedback = async (feedbackId: string, currentResolved: boolean) => {
    if (!activeItem) return;
    const nextResolved = !currentResolved;
    setFeedbackList((prev) =>
      prev.map((fb) => (fb.id === feedbackId ? { ...fb, isResolved: nextResolved } : fb))
    );
    setLoadedItems((prev) =>
      prev.map((item) =>
        item.id === activeItem.id
          ? {
              ...item,
              feedback: (item.feedback || []).map((fb) =>
                fb.id === feedbackId ? { ...fb, isResolved: nextResolved } : fb
              ),
            }
          : item
      )
    );
    startTransition(() => {
      setOptimisticItems({
        type: "toggle-feedback-resolved",
        itemId: activeItem.id,
        feedbackId,
        isResolved: nextResolved,
      });
    });

    const res = await toggleFeedbackResolvedAction(
      feedbackId,
      nextResolved,
      undefined,
      project.id
    );
    if (res?.error) {
      toast.error(res.error);
    }
  };

  // A note or reply that couldn't be saved: the temporary one goes away.
  const handleFeedbackFailed = (tempId: string) => {
    const without = (notes: FeedbackItem[]) => notes.filter((fb) => fb.id !== tempId);
    setFeedbackList(without);
    setLoadedItems((prev) => prev.map((item) => ({ ...item, feedback: without(item.feedback || []) })));
  };

  const handleReplyFailed = (feedbackId: string, tempReplyId: string) => {
    const without = (notes: FeedbackItem[]) =>
      notes.map((fb) =>
        fb.id === feedbackId
          ? { ...fb, replies: (fb.replies || []).filter((r) => r.id !== tempReplyId) }
          : fb
      );
    setFeedbackList(without);
    setLoadedItems((prev) => prev.map((item) => ({ ...item, feedback: without(item.feedback || []) })));
  };

  const handleReconcileFeedbackId = (tempId: string, realId: string) => {
    setFeedbackList((prev) =>
      prev.map((fb) => (fb.id === tempId ? { ...fb, id: realId } : fb))
    );
    setLoadedItems((prev) =>
      prev.map((item) => ({
        ...item,
        feedback: (item.feedback || []).map((fb) =>
          fb.id === tempId ? { ...fb, id: realId } : fb
        ),
      }))
    );
  };

  const handleReconcileReplyId = (
    feedbackId: string,
    tempReplyId: string,
    realReplyId: string
  ) => {
    setFeedbackList((prev) =>
      prev.map((fb) =>
        fb.id === feedbackId
          ? {
              ...fb,
              replies: (fb.replies || []).map((r) =>
                r.id === tempReplyId ? { ...r, id: realReplyId } : r
              ),
            }
          : fb
      )
    );
    setLoadedItems((prev) =>
      prev.map((item) => ({
        ...item,
        feedback: (item.feedback || []).map((fb) =>
          fb.id === feedbackId
            ? {
                ...fb,
                replies: (fb.replies || []).map((r) =>
                  r.id === tempReplyId ? { ...r, id: realReplyId } : r
                ),
              }
            : fb
        ),
      }))
    );
  };

  const handleDeleteFeedback = async (feedbackId: string) => {
    if (!activeItem) return;
    const targetItemId = activeItem.id;

    setFeedbackList((prev) => prev.filter((fb) => fb.id !== feedbackId));
    setLoadedItems((prev) =>
      prev.map((item) =>
        item.id === targetItemId
          ? {
              ...item,
              feedback: (item.feedback || []).filter((fb) => fb.id !== feedbackId),
            }
          : item
      )
    );
    startTransition(() => {
      setOptimisticItems({
        type: "delete-feedback",
        itemId: targetItemId,
        feedbackId,
      });
    });

    const res = await deleteFeedbackAction(feedbackId, undefined, project.id);
    if (res?.error) {
      toast.error(res.error || "Failed to delete feedback");
    } else {
      toast.success("Comment deleted");
    }
  };

  const handleDeleteReply = async (feedbackId: string, replyId: string) => {
    if (!activeItem) return;
    const targetItemId = activeItem.id;

    setFeedbackList((prev) =>
      prev.map((fb) =>
        fb.id === feedbackId
          ? {
              ...fb,
              replies: (fb.replies || []).filter((r) => r.id !== replyId),
            }
          : fb
      )
    );
    setLoadedItems((prev) =>
      prev.map((item) =>
        item.id === targetItemId
          ? {
              ...item,
              feedback: (item.feedback || []).map((fb) =>
                fb.id === feedbackId
                  ? {
                      ...fb,
                      replies: (fb.replies || []).filter((r) => r.id !== replyId),
                    }
                  : fb
              ),
            }
          : item
      )
    );
    startTransition(() => {
      setOptimisticItems({
        type: "delete-feedback-reply",
        itemId: targetItemId,
        feedbackId,
        replyId,
      });
    });

    const res = await deleteFeedbackReplyAction(replyId, undefined, project.id);
    if (res?.error) {
      toast.error(res.error || "Failed to delete reply");
    } else {
      toast.success("Reply deleted");
    }
  };

  const handleEditFeedback = async (feedbackId: string, newText: string) => {
    if (!activeItem) return;
    const targetItemId = activeItem.id;
    const nowIso = new Date().toISOString();

    setFeedbackList((prev) =>
      prev.map((fb) =>
        fb.id === feedbackId ? { ...fb, commentText: newText, updatedAt: nowIso } : fb
      )
    );
    setLoadedItems((prev) =>
      prev.map((item) =>
        item.id === targetItemId
          ? {
              ...item,
              feedback: (item.feedback || []).map((fb) =>
                fb.id === feedbackId ? { ...fb, commentText: newText, updatedAt: nowIso } : fb
              ),
            }
          : item
      )
    );
    startTransition(() => {
      setOptimisticItems({
        type: "edit-feedback",
        itemId: targetItemId,
        feedbackId,
        commentText: newText,
      });
    });

    const res = await updateFeedbackAction({
      feedbackId,
      commentText: newText,
      deliveryId: project.id,
    });
    if (res?.error) {
      toast.error(res.error || "Failed to update feedback");
    } else {
      toast.success("Comment updated");
    }
  };

  const handleEditReply = async (feedbackId: string, replyId: string, newText: string) => {
    if (!activeItem) return;
    const targetItemId = activeItem.id;
    const nowIso = new Date().toISOString();

    setFeedbackList((prev) =>
      prev.map((fb) =>
        fb.id === feedbackId
          ? {
              ...fb,
              replies: (fb.replies || []).map((r) =>
                r.id === replyId ? { ...r, commentText: newText, updatedAt: nowIso } : r
              ),
            }
          : fb
      )
    );
    setLoadedItems((prev) =>
      prev.map((item) =>
        item.id === targetItemId
          ? {
              ...item,
              feedback: (item.feedback || []).map((fb) =>
                fb.id === feedbackId
                  ? {
                      ...fb,
                      replies: (fb.replies || []).map((r) =>
                        r.id === replyId ? { ...r, commentText: newText, updatedAt: nowIso } : r
                      ),
                    }
                  : fb
              ),
            }
          : item
      )
    );
    startTransition(() => {
      setOptimisticItems({
        type: "edit-feedback-reply",
        itemId: targetItemId,
        feedbackId,
        replyId,
        commentText: newText,
      });
    });

    const res = await updateFeedbackReplyAction({
      replyId,
      commentText: newText,
      deliveryId: project.id,
    });
    if (res?.error) {
      toast.error(res.error || "Failed to update reply");
    } else {
      toast.success("Reply updated");
    }
  };

  const totalAssetsCount = totalAssetsCountState;
  const approvedCount = approvedCountState;

  const executeDeleteDelivery = async () => {
    setIsDeletingDelivery(true);
    try {
      const res = await deleteDeliveryAction(project.id, workspace.slug);
      if (res.success) {
        triggerToast(`Delivery "${projectMeta.title}" deleted`);
        setActiveDialog(null);
        router.push(`/${workspace.slug}/deliveries`);
      } else {
        toast.error(res.error || "Failed to delete delivery");
      }
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete delivery");
    } finally {
      setIsDeletingDelivery(false);
    }
  };

  const handleRequestDeleteDelivery = () => {
    if (totalAssetsCount > 0) {
      setActiveDialog("confirm-delete-delivery");
    } else {
      void executeDeleteDelivery();
    }
  };

  const handleReorderAssets = useCallback(
    async (subsetOrderedIds: string[]) => {
      if (!canEdit || subsetOrderedIds.length === 0) return;

      const previousItems = loadedItems;
      const nextItems = reorderSubsetInFullList(previousItems, subsetOrderedIds);
      const nextIds = nextItems.map((i) => i.id);

      setLoadedItems(nextItems);
      setIsReordering(true);

      startTransition(() => {
        setOptimisticItems({ type: "reorder", orderedIds: nextIds });
      });

      mutate(
        (curr) =>
          curr
            ? { ...curr, items: nextItems, totalCount: totalAssetsCountState, hasMore }
            : { items: nextItems, totalCount: totalAssetsCountState, hasMore },
        { revalidate: false }
      );

      try {
        const res = await reorderDeliveryAssetsAction(project.id, nextIds, workspace.slug);
        if (!res.success) {
          throw new Error(res.error || "Failed to save new asset order.");
        }
      } catch (err: any) {
        setLoadedItems(previousItems);
        mutate(
          (curr) =>
            curr
              ? { ...curr, items: previousItems }
              : { items: previousItems, totalCount: totalAssetsCountState, hasMore },
          { revalidate: false }
        );
        toast.error(err?.message || "Failed to save asset order.");
      } finally {
        setIsReordering(false);
      }
    },
    [canEdit, loadedItems, mutate, project.id, workspace.slug, totalAssetsCountState, hasMore, setOptimisticItems]
  );

  // Its files aren't here: the gallery would look empty, and nothing on this page could be used.
  if (isInSilo(projectMeta)) {
    const siloMetadata = (project as any).siloMetadata as { bytes?: number; files?: number } | null | undefined;
    return (
      <>
        <SiloDialog
          mode={siloDialog}
          deliveryId={project.id}
          title={projectMeta.title}
          workspaceSlug={workspace.slug}
          onClose={() => setSiloDialog(null)}
          onStarted={() => setProjectMeta((prev) => ({ ...prev, siloStatus: "restoring" }))}
        />
        <ArchivedProject
          deliveryId={project.id}
          title={projectMeta.title}
          clientName={projectMeta.clientName}
          workspaceSlug={workspace.slug}
          status={projectMeta.siloStatus}
          archivedAt={(project as any).siloArchivedAt}
          bytes={siloMetadata?.bytes}
          files={siloMetadata?.files}
          canManage={canManageLinks}
          onRestore={() => setSiloDialog("restore")}
        />
      </>
    );
  }

  return (
    <TooltipProvider delay={150}>
      <div className="space-y-8">
        {/* 1. Main Hero Banner Container */}
        <SiloDialog
          mode={siloDialog}
          deliveryId={project.id}
          title={projectMeta.title}
          workspaceSlug={workspace.slug}
          onClose={() => setSiloDialog(null)}
          onStarted={(mode) =>
            setProjectMeta((prev) => ({ ...prev, siloStatus: mode === "archive" ? "archiving" : "restoring" }))
          }
        />
        <DeliveryHeroBanner
          coverThumbnailUrl={coverThumbnailUrl}
          projectTitle={projectMeta.title}
          projectStatus={projectMeta.status}
          totalAssetsCount={totalAssetsCount}
          approvedCount={approvedCount}
          shareUrl={shareUrl}
          sendLink={{ token: currentShareToken, shortCode: currentShortCode }}
          clientName={projectMeta.clientName}
          clientPhone={projectMeta.clientPhone}
          siloStatus={projectMeta.siloStatus}
          showSiloControls={
            canUseSilo && (canAdmin || projectMeta.siloStatus === "archiving" || projectMeta.siloStatus === "restoring")
          }
          onOpenShareDialog={() => setActiveDialog("share")}
          onOpenEditDialog={canEdit ? () => setActiveDialog("edit-delivery") : undefined}
          onArchive={() => setSiloDialog("archive")}
          onRestoreFromSilo={() => setSiloDialog("restore")}
          onOpenPublishDialog={canEdit ? () => setActiveDialog("publish") : undefined}
          onOpenDownloadDialog={() => setActiveDialog("download-package")}
          onDeleteDelivery={canAdmin ? handleRequestDeleteDelivery : undefined}
          isDeletingDelivery={isDeletingDelivery}
        />

        {/* 2. Client Approval Progress Bar Container */}
        <DeliveryProgressBar
          approvedCount={approvedCount}
          totalAssetsCount={totalAssetsCount}
          projectStatus={projectMeta.status}
          canEdit={canEdit}
          onApproveCut={handleApproveCut}
          onUnapproveCut={handleUnapproveCut}
          onToggleUploader={() => setShowUploader(!showUploader)}
        />

        {/* 3. Direct Cloudflare Media Uploader Area */}
        {canEdit && showUploader && (
          <div className="animate-in fade-in slide-in-from-top-3 duration-200">
            <AssetMultiUploader
              workspaceId={workspace.id}
              projectId={project.id}
              existingAssets={items.map((item) => ({
                id: item.id,
                title: item.title,
                type: item.type,
                versionCount: item.totalVersions || 1,
              }))}
              onUploadComplete={(asset, version) => {
                handleAssetUploaded(asset, version);
              }}
              onBatchComplete={async () => {
                await mutate();
                await mutatePrefix(`/api/workspaces/${workspace.slug}`);
              }}
              onProgressChange={setUploadProgress}
              onClose={() => setShowUploader(false)}
            />
          </div>
        )}

        {/* 4. Appearance Settings Card */}
        {canEdit && (
          <DeliveryAppearanceCard
            settings={appearance}
            onChangeSettings={handleAppearanceChange}
            canWatermark={canWatermark}
            workspaceSlug={workspace.slug}
          />
        )}

        {/* 5. Deliverables & PROJECT ASSETS Gallery */}
        <DeliveryAssetsGallery
          items={items}
          appearance={appearance}
          showAssetAddedBadge={showAssetAddedBadge}
          totalCount={totalAssetsCount}
          hasMore={hasMore}
          isLoadingMore={isLoadingMore}
          onLoadMore={handleLoadMore}
          onSelectItem={(item) => handleOpenLightbox(item)}
          unseenCount={(item) => unseenIds(item.feedback ?? [], seenNoteIds).length}
          onOpenUnseen={handleOpenUnseen}
          onToggleApproval={canEdit ? handleToggleAssetApproval : undefined}
          onDeleteAsset={canEdit ? handleDeleteAsset : undefined}
          onEditAsset={canEdit ? handleOpenEditAsset : undefined}
          onOpenTrash={() => setShowTrashModal(true)}
          onReorderAssets={canEdit ? handleReorderAssets : undefined}
          isReordering={isReordering}
        />

        {/* 6. Project Details Card */}
        <DeliveryProjectDetailsCard
          projectId={project.id}
          initialTitle={projectMeta.title}
          initialClientName={projectMeta.clientName}
          initialClientEmail={projectMeta.clientEmail}
          initialClientPhone={projectMeta.clientPhone}
          initialDescription={projectMeta.description}
          onSaved={(newTitle, newClient, newDesc, newEmail, newPhone) => {
            setProjectMeta((prev) => ({
              ...prev,
              title: newTitle,
              clientName: newClient,
              description: newDesc,
              clientEmail: newEmail,
              clientPhone: newPhone,
            }));
          }}
          triggerToast={triggerToast}
        />

        {/* 7. SHARE: the delivery's links (or its one link, before the share_links migration) */}
        {linksEnabled ? (
          <ShareLinksDialog
            isOpen={activeDialog === "share"}
            onOpenChange={(open) => setActiveDialog(open ? "share" : null)}
            deliveryId={project.id}
            projectTitle={projectMeta.title}
            clientEmail={projectMeta.clientEmail}
            clientPhone={projectMeta.clientPhone}
            whatsappAvailable={whatsappAvailable}
            features={features}
            workspaceSlug={workspace.slug}
            onPrimaryLinkChange={(link) => {
              setCurrentShareToken(link.token);
              setCurrentShortCode(link.shortCode);
            }}
            triggerToast={triggerToast}
          />
        ) : (
        <ShareLinkDialog
          isOpen={activeDialog === "share"}
          onOpenChange={(open) => setActiveDialog(open ? "share" : null)}
          projectId={project.id}
          shareToken={currentShareToken}
          projectTitle={projectMeta.title}
          clientEmail={projectMeta.clientEmail}
          clientPhone={projectMeta.clientPhone}
          whatsappAvailable={whatsappAvailable}
          initialPasscodeProtected={project.passcodeProtected ?? false}
          initialDownloadAllowed={isDownloadAllowed}
          initialCommentAllowed={isCommentAllowed}
          initialExpiresAt={project.expiresAt ?? null}
          initialNotifyOnDownload={project.notifyOnDownload ?? false}
          canManage={canManageLinks}
          onShareTokenRegenerated={(newToken) => {
            // The old dialog runs without share_links, so there's no short code to keep.
            setCurrentShareToken(newToken);
            setCurrentShortCode(null);
          }}
          onDownloadAllowedChange={(allowed) => {
            setIsDownloadAllowed(allowed);
          }}
          onCommentAllowedChange={(allowed) => {
            setIsCommentAllowed(allowed);
          }}
          triggerToast={triggerToast}
          features={features}
          workspaceSlug={workspace.slug}
        />
        )}

        {/* 8. EDIT DELIVERY Modal Dialog */}
        <EditDeliveryDialog
          isOpen={activeDialog === "edit-delivery"}
          onOpenChange={(open) => setActiveDialog(open ? "edit-delivery" : null)}
          deliveryId={project.id}
          coverThumbnailUrl={coverThumbnailUrl}
          onCoverChange={setCustomCoverUrl}
          items={items}
          onDeleteItem={handleDeleteItemFromGallery}
          onEditItem={handleOpenEditAsset}
          onAddAssetClick={() => setShowUploader(true)}
          onSaveChanges={() => {
            // The cover is saved as soon as its upload is checked; nothing else to send here.
            setActiveDialog(null);
            triggerToast("Delivery cover and details saved");
          }}
          onDeleteDelivery={canAdmin ? handleRequestDeleteDelivery : undefined}
        />

        {/* 8b. Conditional Delete Delivery Confirmation Dialog (only when totalAssetsCount > 0) */}
        <DeleteConfirmDialog
          isOpen={activeDialog === "confirm-delete-delivery"}
          onOpenChange={(open) => setActiveDialog(open ? "confirm-delete-delivery" : null)}
          title="Delete Delivery Project"
          itemName={projectMeta.title}
          description={`This delivery contains ${totalAssetsCount} ${
            totalAssetsCount === 1 ? "asset" : "assets"
          }. Deleting this delivery project will move its assets to your workspace Trash (retained for 30 days) and permanently remove the delivery room.`}
          isDeleting={isDeletingDelivery}
          isPermanent={true}
          confirmText="Delete Delivery"
          onConfirm={executeDeleteDelivery}
        />

        {/* 9. Publish to Portfolio Dialog */}
        <PublishPortfolioDialog
          isOpen={activeDialog === "publish"}
          onOpenChange={(open) => setActiveDialog(open ? "publish" : null)}
          projectId={project.id}
          portfolio={portfolio || null}
          workspaceSlug={workspace.slug}
          projectTitle={projectMeta.title}
          projectDescription={projectMeta.description}
          clientName={projectMeta.clientName}
          triggerToast={triggerToast}
        />

        {/* 11. Lightbox Video Player Modal */}
        <AssetLightboxModal
          activeItem={activeItem}
          onClose={handleCloseLightbox}
          feedbackList={activeItem?.feedback || []}
          focusFeedbackId={focusNoteId}
          seenNoteIds={seenNoteIds}
          onNotesSeen={handleNotesSeen}
          onAddFeedback={(fb) => {
            setFeedbackList((prev) => {
              if (prev.some((f) => f.id === fb.id)) return prev;
              return [...prev, fb];
            });
            if (activeItem) {
              setLoadedItems((prev) =>
                prev.map((item) => {
                  if (item.id !== activeItem.id) return item;
                  const existing = item.feedback || [];
                  if (existing.some((f) => f.id === fb.id)) return item;
                  return { ...item, feedback: [...existing, fb] };
                })
              );
              startTransition(() => {
                setOptimisticItems({
                  type: "add-feedback",
                  itemId: activeItem.id,
                  feedback: fb,
                });
              });
            }
          }}
          onAddReply={(feedbackId, reply) => {
            setFeedbackList((prev) =>
              prev.map((fb) => {
                if (fb.id !== feedbackId) return fb;
                const existing = fb.replies || [];
                if (existing.some((r) => r.id === reply.id)) return fb;
                return { ...fb, replies: [...existing, reply] };
              })
            );
            if (activeItem) {
              setLoadedItems((prev) =>
                prev.map((item) => {
                  if (item.id !== activeItem.id) return item;
                  return {
                    ...item,
                    feedback: (item.feedback || []).map((fb) => {
                      if (fb.id !== feedbackId) return fb;
                      const existing = fb.replies || [];
                      if (existing.some((r) => r.id === reply.id)) return fb;
                      return { ...fb, replies: [...existing, reply] };
                    }),
                  };
                })
              );
              startTransition(() => {
                setOptimisticItems({
                  type: "add-feedback-reply",
                  itemId: activeItem.id,
                  feedbackId,
                  reply,
                });
              });
            }
          }}
          onReconcileFeedbackId={handleReconcileFeedbackId}
          onReconcileReplyId={handleReconcileReplyId}
          onFeedbackFailed={handleFeedbackFailed}
          onReplyFailed={handleReplyFailed}
          onToggleResolve={handleToggleResolveFeedback}
          onDeleteFeedback={handleDeleteFeedback}
          onDeleteReply={handleDeleteReply}
          onEditFeedback={handleEditFeedback}
          onEditReply={handleEditReply}
          onToggleApproval={canEdit ? handleToggleAssetApproval : undefined}
          showApproval={canEdit ? undefined : false}
          onDeleteAsset={canEdit ? handleDeleteAsset : undefined}
          onEditAsset={canEdit ? handleOpenEditAsset : undefined}
          canDeleteVersion={canAdmin}
          onVersionDeleted={handleVersionDeleted}
          authorName={memberName || workspace.brandName || "Filmmaker"}
          triggerToast={triggerToast}
          watermarkMedia={canWatermark && appearance.watermarkMedia}
          watermarkText={workspace.brandName || "STUDIO PREVIEW"}
          workspaceId={canEdit ? workspace.id : undefined}
          projectId={project.id}
          workspaceSlug={workspace.slug}
          deliveryId={project.id}
          onAssetUploaded={handleAssetUploaded}
        />

        {/* 12. Edit Asset Dialog */}
        <EditAssetDialog
          isOpen={Boolean(editingAssetItem)}
          onClose={() => setEditingAssetItem(null)}
          item={editingAssetItem}
          workspaceId={workspace.id}
          onSave={handleSaveAssetEdit}
          isSaving={isSavingAsset}
        />

        {/* 13. Master Deliverables Download Package Modal */}
        <DownloadPackageModal
          isOpen={activeDialog === "download-package"}
          onOpenChange={(open) => setActiveDialog(open ? "download-package" : null)}
          projectTitle={projectMeta.title}
          isDownloadAllowed={true}
          brandName={workspace.brandName}
          deliveryId={project.id}
          totalAssetsCount={totalAssetsCount}
          items={items.map((item) => {
            const activeVer = item.versions?.find((v) => v.isActiveVersion) || item.versions?.[0];
            return {
              id: item.id,
              title: item.title,
              type: item.type,
              versionNumber: item.versionNumber || activeVer?.versionNumber || 1,
              fileSizeBytes: item.fileSizeBytes || activeVer?.fileSizeBytes,
              duration: item.duration,
              aspectRatio: item.aspectRatio,
              thumbnailUrl: item.src,
              downloadUrl:
                item.downloadUrl ||
                item.rawUrl ||
                (item.type === "photo" ? item.src : "") ||
                "",
              proxyDownloadUrl: (activeVer as any)?.proxyDownloadUrl || null,
              isApproved: item.status === "approved",
            };
          })}
        />
      </div>
    </TooltipProvider>
  );
}
