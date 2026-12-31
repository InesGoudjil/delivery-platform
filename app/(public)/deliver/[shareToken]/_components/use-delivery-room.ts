"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { resolveMediaUrl, resolveThumbnailUrl } from "@/lib/media";
import { getDownloadFilename, triggerDirectDownload } from "@/lib/download";
import { useQueryParams } from "@/hooks/use-query-params";
import { mutatePrefix } from "@/lib/swr/mutate";
import {
  toggleAssetApprovalAction,
  approveAllAssetsAction,
  unapproveAllAssetsAction,
  recordClientDownloadAction,
  loadMoreRoomAssetsAction,
} from "@/app/actions/deliveries";
import {
  toggleFeedbackResolvedAction,
  deleteFeedbackAction,
  deleteFeedbackReplyAction,
  updateFeedbackAction,
  updateFeedbackReplyAction,
} from "@/app/actions/feedback";
import type { LightboxAssetItem } from "@/components/workspaces/asset-lightbox-modal";
import type {
  DeliveryRoomProps,
  DeliveryAssetItem,
  AssetVersionItem,
  FeedbackItem,
  FeedbackReplyItem,
  AssetFilterTab,
  DeliveryRoomTotals,
} from "./types";

/** One filter tab's files, in display order, and how far its pages have been loaded. */
interface TabList {
  ids: string[];
  page: number;
  hasMore: boolean;
  loaded: boolean;
}

const TAB_FILTER = { all: "ALL", video: "VIDEOS", photo: "PHOTOS" } as const;

/** Stored asset types are only "video" and "photo_gallery": anything that isn't a video is a photo. */
function inTab(asset: DeliveryAssetItem, tab: AssetFilterTab): boolean {
  if (tab === "all") return true;
  return (asset.type === "video") === (tab === "video");
}

/** Totals from the files at hand, for rooms rendered without server totals. */
function totalsOf(assets: DeliveryAssetItem[]): DeliveryRoomTotals {
  return {
    totalCount: assets.length,
    approvedCount: assets.filter((a) => a.isApproved).length,
    videoCount: assets.filter((a) => a.type === "video").length,
    photoCount: assets.filter((a) => a.type !== "video").length,
    totalSizeBytes: assets.reduce((sum, a) => {
      const v = a.activeVersion || a.versions?.[0];
      return sum + (Number(v?.fileSizeBytes) || 0);
    }, 0),
  };
}

export function useDeliveryRoom({
  delivery,
  workspace,
  clientName,
  brandingLocation,
  initialAssets,
  initialHasMore = false,
  initialTotals = null,
  isPasscodeProtected,
  isInitiallyUnlocked,
  currentUser,
  demoMode,
}: DeliveryRoomProps) {
  const router = useRouter();
  // A visitor in the demo room: what they do stays in this browser. The server would refuse it
  // anyway (core/security/client-room.ts), so it's never sent.
  const keepLocal = demoMode === "visitor";

  // Passcode gate state
  const [isLocked, setIsLocked] = useState(isPasscodeProtected && !isInitiallyUnlocked);

  // Delivery data state
  const [deliveryStatus, setDeliveryStatus] = useState(delivery.status);
  // An approved delivery whose files were never marked (older rooms) shows every file approved.
  // In the demo room a visitor's approve-all / unapprove-all stays in the browser. Either way, the
  // files of later pages get the same state (null: as the server sent them).
  const approvalOverride = useRef<boolean | null>(
    delivery.status === "approved" && initialAssets.length > 0 && initialAssets.every((a) => !a.isApproved)
      ? true
      : null
  );
  const withOverride = (list: DeliveryAssetItem[]) =>
    approvalOverride.current === null ? list : list.map((a) => ({ ...a, isApproved: approvalOverride.current! }));

  const [assets, setAssets] = useState<DeliveryAssetItem[]>(() => withOverride(initialAssets));

  // The whole delivery's counts and size: the room only holds the pages loaded so far.
  const [totals] = useState<DeliveryRoomTotals>(() => initialTotals ?? totalsOf(initialAssets));
  const [approvedCount, setApprovedCount] = useState(() =>
    approvalOverride.current ? totals.totalCount : totals.approvedCount
  );

  // Pages: "all" starts with the server's first page; a type tab loads its own pages once it's
  // opened while "all" still has more (when everything is loaded, tabs filter in the browser).
  const [lists, setLists] = useState<Record<AssetFilterTab, TabList>>(() => ({
    all: { ids: initialAssets.map((a) => a.id), page: 1, hasMore: initialHasMore, loaded: true },
    video: { ids: [], page: 0, hasMore: true, loaded: false },
    photo: { ids: [], page: 0, hasMore: true, loaded: false },
  }));
  const [loadingTab, setLoadingTab] = useState<AssetFilterTab | null>(null);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const loadingTabs = useRef(new Set<AssetFilterTab>());
  const [activeAssetId, setActiveAssetId] = useState<string | null>(null);
  const [selectedVersionId, setSelectedVersionId] = useState<string | null>(null);

  const { queryParams, getParam } = useQueryParams();
  const tabParam = getParam("tab");
  const [assetTab, setAssetTabState] = useState<AssetFilterTab>(() => {
    if (tabParam === "video" || tabParam === "photo") return tabParam;
    return "all";
  });

  const setAssetTab = (tab: AssetFilterTab) => {
    setAssetTabState(tab);
    if (tab === "all") {
      queryParams({ del: "tab" });
    } else {
      queryParams({ set: { tab } });
    }
  };

  const [showDownloadModal, setShowDownloadModal] = useState(false);

  // Comments state
  const [commentAuthor] = useState(() => {
    if (keepLocal) return "You";
    if (typeof window !== "undefined") {
      // Storage can throw (site data blocked, some private windows): fall back to the defaults.
      try {
        const stored = localStorage.getItem("cinespace_reviewer_name");
        if (stored?.trim()) return stored.trim();
      } catch {}
    }
    return currentUser?.name || clientName || "Client Reviewer";
  });

  // Loading states for approvals
  const [approvingAssetId, setApprovingAssetId] = useState<string | null>(null);
  const [isApprovingAll, setIsApprovingAll] = useState(false);

  // Find active asset
  const activeAsset = assets.find((a) => a.id === activeAssetId) || null;

  // Every file approved: counted over the whole delivery, not only the loaded pages.
  const allApproved =
    totals.totalCount > 0 ? approvedCount >= totals.totalCount : deliveryStatus === "approved";

  const totalSizeBytes = totals.totalSizeBytes;

  const formattedTotalSize = (() => {
    if (totalSizeBytes <= 0) return "0 MB";
    const gb = totalSizeBytes / (1024 * 1024 * 1024);
    if (gb >= 1) {
      return `${gb.toFixed(1)} GB`;
    }
    const mb = totalSizeBytes / (1024 * 1024);
    if (mb >= 1) {
      return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`;
    }
    const kb = totalSizeBytes / 1024;
    if (kb >= 1) {
      return `${Math.round(kb)} KB`;
    }
    return `${totalSizeBytes} B`;
  })();

  // Location from the delivery, else the studio's branding; none at all hides the stat (it used
  // to show a demo city to real clients).
  const displayLocation = delivery.location?.trim() || brandingLocation?.trim() || "";

  // The delivery date, else the day the room was made, always day.month.year. Delivery dates are
  // plain "YYYY-MM-DD" text and used to come out month first while creation dates came out day
  // first. Read in UTC: the room renders on the server and again in the visitor's browser, and a
  // local-time reading gave the two different days near midnight (a hydration mismatch).
  const formattedDate = formatRoomDate(delivery.deliveryDate || delivery.createdAt);

  const displayAssetCount = Math.max(totals.totalCount, assets.length);

  const isExpired = delivery.expiresAt ? new Date(delivery.expiresAt).getTime() < Date.now() : false;
  const expiryLabel = (() => {
    if (!delivery.expiresAt) return "Never expires";
    const diffMs = new Date(delivery.expiresAt).getTime() - Date.now();
    if (diffMs <= 0) return `Expired on ${formatRoomDate(delivery.expiresAt)}`;
    const diffHours = diffMs / (1000 * 60 * 60);
    if (diffHours < 24) {
      const h = Math.max(1, Math.round(diffHours));
      return `expires in ${h} ${h === 1 ? "hour" : "hours"}`;
    }
    const days = Math.ceil(diffMs / (1000 * 60 * 60 * 24));
    return `expires in ${days} ${days === 1 ? "day" : "days"}`;
  })();

  const firstAsset = assets[0];
  const firstVersion = firstAsset?.activeVersion || firstAsset?.versions[0];
  const isFirstPhoto =
    firstAsset?.type === "photo_gallery" ||
    firstAsset?.type === "image" ||
    firstAsset?.type === "photo" ||
    firstAsset?.type === "still";
  const customDeliveryCover = delivery.appearance?.coverThumbnailUrl;
  // No cover and no thumbnail: the banner shows its plain backdrop (it used to show a demo photo).
  const heroCoverUrl =
    (customDeliveryCover ? resolveMediaUrl(customDeliveryCover) : "") ||
    resolveThumbnailUrl(
      firstVersion?.thumbnailUrl,
      firstVersion?.rawFileUrl,
      isFirstPhoto
    ) ||
    "";

  // The tab's own pages while "all" is still partial; otherwise "all", filtered here.
  const allLoaded = !lists.all.hasMore;
  const usesTabList = assetTab !== "all" && !allLoaded && lists[assetTab].loaded;
  const assetsById = new Map(assets.map((a) => [a.id, a]));
  const pick = (ids: string[]) => ids.flatMap((id) => assetsById.get(id) ?? []);
  const filteredAssets = usesTabList
    ? pick(lists[assetTab].ids)
    : pick(lists.all.ids).filter((a) => inTab(a, assetTab));
  // The list the grid is showing, and whether the server has more of it.
  const pagingTab: AssetFilterTab = assetTab !== "all" && !allLoaded ? assetTab : "all";
  const hasMoreAssets = lists[pagingTab].hasMore;
  const isLoadingMore = loadingTab !== null;

  /** The next page of the list on screen. Pages already loaded by another tab are not refetched. */
  const loadMore = useCallback(async () => {
    const tab = pagingTab;
    const list = lists[tab];
    if ((list.loaded && !list.hasMore) || loadingTabs.current.has(tab)) return;
    loadingTabs.current.add(tab);
    setLoadingTab(tab);
    setLoadMoreFailed(false);
    const page = list.loaded ? list.page + 1 : 1;
    try {
      const res = await loadMoreRoomAssetsAction({ shareToken: delivery.shareToken, page, filter: TAB_FILTER[tab] });
      if (!res.success) {
        setLoadMoreFailed(true);
        toast.error(res.error || "Couldn't load more files.");
        return;
      }
      const incoming = withOverride(res.assets);
      // Files already here keep their state (approvals and comments made in this visit).
      setAssets((prev) => {
        const known = new Set(prev.map((a) => a.id));
        return [...prev, ...incoming.filter((a) => !known.has(a.id))];
      });
      setLists((prev) => {
        const current = prev[tab];
        const seen = new Set(current.ids);
        return {
          ...prev,
          [tab]: {
            ids: [...current.ids, ...incoming.map((a) => a.id).filter((id) => !seen.has(id))],
            page,
            hasMore: res.hasMore,
            loaded: true,
          },
        };
      });
    } catch {
      setLoadMoreFailed(true);
      toast.error("Couldn't load more files. Check your connection and try again.");
    } finally {
      loadingTabs.current.delete(tab);
      setLoadingTab(null);
    }
  }, [pagingTab, lists, delivery.shareToken]);

  // A type tab opened while "all" is partial loads its own first page.
  useEffect(() => {
    if (assetTab !== "all" && !allLoaded && !lists[assetTab].loaded) void loadMore();
  }, [assetTab, allLoaded, lists, loadMore]);

  // Unlock callback: show the files right away, then re-render the room from the server
  // (the locked page carries no description, comments setting or cover).
  const handleUnlockSuccess = (unlockedAssets: DeliveryAssetItem[]) => {
    if (unlockedAssets && unlockedAssets.length > 0) {
      setAssets(unlockedAssets);
      setLists((prev) => ({ ...prev, all: { ...prev.all, ids: unlockedAssets.map((a) => a.id) } }));
    }
    setIsLocked(false);
    router.refresh();
  };

  // Single Asset Approval
  const handleToggleAssetApproval = async (assetId: string) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return;
    const nextApproved = !asset.isApproved;
    const prevStatus = deliveryStatus;
    const delta = nextApproved ? 1 : -1;
    const nextAllApproved = totals.totalCount > 0 && approvedCount + delta >= totals.totalCount;

    // Optimistic UI
    setAssets((prev) =>
      prev.map((a) => (a.id === assetId ? { ...a, isApproved: nextApproved } : a))
    );
    setApprovedCount((c) => Math.max(0, c + delta));
    setDeliveryStatus(nextAllApproved ? "approved" : "in_review");

    if (keepLocal) {
      if (nextApproved) {
        toast.success(`"${asset.title}" approved!`);
      } else {
        toast.info(`Approval removed for "${asset.title}"`);
      }
      return;
    }

    setApprovingAssetId(assetId);
    try {
      const res = await toggleAssetApprovalAction({ shareToken: delivery.shareToken }, assetId, nextApproved);
      if (res.success) {
        if (nextApproved) {
          toast.success(`"${asset.title}" approved!`);
        } else {
          toast.info(`Approval removed for "${asset.title}"`);
        }
        if (res.delivery?.status) {
          setDeliveryStatus(res.delivery.status);
        }
        void mutatePrefix([`/deliver/${delivery.shareToken}`, "/api/deliveries"]);
      } else {
        revert(res.error || "Failed to update asset approval.");
      }
    } catch {
      // The call itself failed (offline, or the page is older than the server): nothing was saved.
      revert("Couldn't save that. Check your connection and try again.");
    } finally {
      setApprovingAssetId(null);
    }

    function revert(message: string) {
      setAssets((prev) =>
        prev.map((a) => (a.id === assetId ? { ...a, isApproved: asset!.isApproved } : a))
      );
      setApprovedCount((c) => Math.max(0, c - delta));
      setDeliveryStatus(prevStatus);
      toast.error(message);
    }
  };

  // Bulk Approval & Unapproval
  const handleApproveAll = async () => {
    const prevAssets = assets;
    const prevStatus = deliveryStatus;
    const prevApproved = approvedCount;
    setAssets((prev) => prev.map((a) => ({ ...a, isApproved: true })));
    setApprovedCount(totals.totalCount);
    setDeliveryStatus("approved");

    if (keepLocal) {
      approvalOverride.current = true;
      toast.success("All delivery cuts approved & locked!");
      return;
    }

    setIsApprovingAll(true);
    try {
      const res = await approveAllAssetsAction({ shareToken: delivery.shareToken }, commentAuthor);
      if (res.success) {
        toast.success("All delivery cuts approved & locked!");
        void mutatePrefix([`/deliver/${delivery.shareToken}`, "/api/deliveries"]);
      } else {
        setAssets(prevAssets);
        setApprovedCount(prevApproved);
        setDeliveryStatus(prevStatus);
        toast.error(res.error || "Failed to approve all cuts.");
      }
    } catch {
      setAssets(prevAssets);
      setApprovedCount(prevApproved);
      setDeliveryStatus(prevStatus);
      toast.error("Couldn't save that. Check your connection and try again.");
    } finally {
      setIsApprovingAll(false);
    }
  };

  const handleUnapproveAll = async () => {
    const prevAssets = assets;
    const prevStatus = deliveryStatus;
    const prevApproved = approvedCount;
    setAssets((prev) => prev.map((a) => ({ ...a, isApproved: false })));
    setApprovedCount(0);
    setDeliveryStatus("in_review");

    if (keepLocal) {
      approvalOverride.current = false;
      toast.info("Project approval undone — cuts returned to review");
      return;
    }

    setIsApprovingAll(true);
    try {
      const res = await unapproveAllAssetsAction({ shareToken: delivery.shareToken });
      if (res.success) {
        toast.info("Project approval undone — cuts returned to review");
        void mutatePrefix([`/deliver/${delivery.shareToken}`, "/api/deliveries"]);
      } else {
        setAssets(prevAssets);
        setApprovedCount(prevApproved);
        setDeliveryStatus(prevStatus);
        toast.error(res.error || "Failed to undo approval.");
      }
    } catch {
      setAssets(prevAssets);
      setApprovedCount(prevApproved);
      setDeliveryStatus(prevStatus);
      toast.error("Couldn't save that. Check your connection and try again.");
    } finally {
      setIsApprovingAll(false);
    }
  };

  // Feedback & Reply Handlers
  const handleAddFeedback = (newFeedback: FeedbackItem) => {
    if (!activeAsset) return;
    setAssets((prev) =>
      prev.map((a) => {
        if (a.id === activeAsset.id) {
          const existing = a.feedback || [];
          if (existing.some((f) => f.id === newFeedback.id)) return a;
          return {
            ...a,
            feedback: [...existing, newFeedback],
          };
        }
        return a;
      })
    );
  };

  const handleAddReply = (feedbackId: string, reply: FeedbackReplyItem) => {
    if (!activeAsset) return;
    setAssets((prev) =>
      prev.map((a) => {
        if (a.id === activeAsset.id) {
          return {
            ...a,
            feedback: a.feedback.map((f) => {
              if (f.id !== feedbackId) return f;
              const existingReplies = f.replies || [];
              if (existingReplies.some((r) => r.id === reply.id)) return f;
              return {
                ...f,
                replies: [...existingReplies, reply],
              };
            }),
          };
        }
        return a;
      })
    );
  };

  // A note or reply that couldn't be saved: the temporary one goes away.
  const handleFeedbackFailed = (tempId: string) => {
    setAssets((prev) =>
      prev.map((a) => ({ ...a, feedback: a.feedback.filter((f) => f.id !== tempId) }))
    );
  };

  const handleReplyFailed = (feedbackId: string, tempReplyId: string) => {
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) =>
          f.id === feedbackId
            ? { ...f, replies: (f.replies || []).filter((r) => r.id !== tempReplyId) }
            : f
        ),
      }))
    );
  };

  const handleReconcileFeedbackId = (tempId: string, realId: string) => {
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) => (f.id === tempId ? { ...f, id: realId } : f)),
      }))
    );
  };

  const handleReconcileReplyId = (
    feedbackId: string,
    tempReplyId: string,
    realReplyId: string
  ) => {
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) =>
          f.id === feedbackId
            ? {
                ...f,
                replies: (f.replies || []).map((r) =>
                  r.id === tempReplyId ? { ...r, id: realReplyId } : r
                ),
              }
            : f
        ),
      }))
    );
  };

  const handleToggleResolve = async (feedbackId: string, currentResolved: boolean) => {
    const nextResolved = !currentResolved;
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) =>
          f.id === feedbackId ? { ...f, isResolved: nextResolved } : f
        ),
      }))
    );

    if (keepLocal) return;

    const revert = (message: string) => {
      toast.error(message);
      setAssets((prev) =>
        prev.map((a) => ({
          ...a,
          feedback: a.feedback.map((f) =>
            f.id === feedbackId ? { ...f, isResolved: currentResolved } : f
          ),
        }))
      );
    };
    try {
      const res = await toggleFeedbackResolvedAction(feedbackId, nextResolved, delivery.shareToken);
      if (res?.error) revert(res.error);
    } catch {
      revert("Couldn't save that. Check your connection and try again.");
    }
  };

  const handleDeleteFeedback = async (feedbackId: string) => {
    const owner = assets.find((a) => a.feedback.some((f) => f.id === feedbackId));
    const removedIndex = owner ? owner.feedback.findIndex((f) => f.id === feedbackId) : -1;
    const removed = owner && removedIndex >= 0 ? owner.feedback[removedIndex] : null;
    const restore = (message: string) => {
      toast.error(message);
      if (!owner || !removed) return;
      setAssets((prev) =>
        prev.map((a) => {
          if (a.id !== owner.id || a.feedback.some((f) => f.id === feedbackId)) return a;
          const feedback = [...a.feedback];
          feedback.splice(Math.min(removedIndex, feedback.length), 0, removed);
          return { ...a, feedback };
        })
      );
    };

    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.filter((f) => f.id !== feedbackId),
      }))
    );

    if (keepLocal) {
      toast.success("Comment deleted");
      return;
    }

    try {
      const res = await deleteFeedbackAction(feedbackId, delivery.shareToken);
      if (res?.error) {
        restore(res.error || "Failed to delete feedback");
      } else {
        toast.success("Comment deleted");
      }
    } catch {
      restore("Couldn't save that. Check your connection and try again.");
    }
  };

  const handleDeleteReply = async (feedbackId: string, replyId: string) => {
    const parent = assets.flatMap((a) => a.feedback).find((f) => f.id === feedbackId);
    const replyIndex = parent?.replies?.findIndex((r) => r.id === replyId) ?? -1;
    const removedReply = parent && replyIndex >= 0 ? parent.replies![replyIndex] : null;
    const restore = (message: string) => {
      toast.error(message);
      if (!removedReply) return;
      setAssets((prev) =>
        prev.map((a) => ({
          ...a,
          feedback: a.feedback.map((f) => {
            if (f.id !== feedbackId || (f.replies || []).some((r) => r.id === replyId)) return f;
            const replies = [...(f.replies || [])];
            replies.splice(Math.min(replyIndex, replies.length), 0, removedReply);
            return { ...f, replies };
          }),
        }))
      );
    };

    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) =>
          f.id === feedbackId
            ? {
                ...f,
                replies: (f.replies || []).filter((r) => r.id !== replyId),
              }
            : f
        ),
      }))
    );

    if (keepLocal) {
      toast.success("Reply deleted");
      return;
    }

    try {
      const res = await deleteFeedbackReplyAction(replyId, delivery.shareToken);
      if (res?.error) {
        restore(res.error || "Failed to delete reply");
      } else {
        toast.success("Reply deleted");
      }
    } catch {
      restore("Couldn't save that. Check your connection and try again.");
    }
  };

  const handleEditFeedback = async (feedbackId: string, newText: string) => {
    const nowIso = new Date().toISOString();
    const previous = assets.flatMap((a) => a.feedback).find((f) => f.id === feedbackId);
    const restore = (message: string) => {
      toast.error(message);
      if (!previous) return;
      setAssets((prev) =>
        prev.map((a) => ({
          ...a,
          feedback: a.feedback.map((f) =>
            f.id === feedbackId
              ? { ...f, commentText: previous.commentText, updatedAt: previous.updatedAt }
              : f
          ),
        }))
      );
    };
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) =>
          f.id === feedbackId ? { ...f, commentText: newText, updatedAt: nowIso } : f
        ),
      }))
    );

    if (keepLocal) {
      toast.success("Comment updated");
      return;
    }

    try {
      const res = await updateFeedbackAction({
        feedbackId,
        commentText: newText,
        shareToken: delivery.shareToken,
      });
      if (res?.error) {
        restore(res.error || "Failed to update feedback");
      } else {
        toast.success("Comment updated");
      }
    } catch {
      restore("Couldn't save that. Check your connection and try again.");
    }
  };

  const handleEditReply = async (feedbackId: string, replyId: string, newText: string) => {
    const nowIso = new Date().toISOString();
    const previousReply = assets
      .flatMap((a) => a.feedback)
      .find((f) => f.id === feedbackId)
      ?.replies?.find((r) => r.id === replyId);
    const restore = (message: string) => {
      toast.error(message);
      if (!previousReply) return;
      setAssets((prev) =>
        prev.map((a) => ({
          ...a,
          feedback: a.feedback.map((f) =>
            f.id === feedbackId
              ? {
                  ...f,
                  replies: (f.replies || []).map((r) =>
                    r.id === replyId
                      ? { ...r, commentText: previousReply.commentText, updatedAt: previousReply.updatedAt }
                      : r
                  ),
                }
              : f
          ),
        }))
      );
    };
    setAssets((prev) =>
      prev.map((a) => ({
        ...a,
        feedback: a.feedback.map((f) =>
          f.id === feedbackId
            ? {
                ...f,
                replies: (f.replies || []).map((r) =>
                  r.id === replyId ? { ...r, commentText: newText, updatedAt: nowIso } : r
                ),
              }
            : f
        ),
      }))
    );

    if (keepLocal) {
      toast.success("Reply updated");
      return;
    }

    try {
      const res = await updateFeedbackReplyAction({
        replyId,
        commentText: newText,
        shareToken: delivery.shareToken,
      });
      if (res?.error) {
        restore(res.error || "Failed to update reply");
      } else {
        toast.success("Reply updated");
      }
    } catch {
      restore("Couldn't save that. Check your connection and try again.");
    }
  };

  // WhatsApp Share & Message Creator
  const handleWhatsAppShare = () => {
    const text = encodeURIComponent(
      `🎬 Here is the private review room for ${delivery.title}:\n${window.location.href}`
    );
    window.open(`https://wa.me/?text=${text}`, "_blank");
  };

  const handleMessageCreator = () => {
    const url = typeof window !== "undefined" ? window.location.href : "";
    const text = encodeURIComponent(
      `Hey ${workspace.brandName}! Regarding the "${delivery.title}" delivery cuts:\n${url}`
    );
    // Straight to the studio when it has a number; otherwise WhatsApp asks who to send it to.
    const number = (workspace.whatsappNumber || "").replace(/\D/g, "");
    window.open(`https://wa.me/${number}?text=${text}`, "_blank", "noopener,noreferrer");
  };

  // Master Files Download & Creator Notification
  const hasNotifiedDownloadRef = useRef(false);
  const isGlobalDownloadUnlocked = Boolean(delivery.isDownloadAllowed);

  const refuseDownload = () => {
    if (keepLocal) {
      toast.info("Downloads are off in the demo room", {
        description: "In your own rooms, you choose whether clients can download.",
      });
      return;
    }
    toast.error("Downloads are restricted for this review link.");
  };

  const notifyCreatorOfDownload = (info: {
    assetId?: string;
    assetTitle?: string;
    downloadedCount?: number;
  }) => {
    if (keepLocal || hasNotifiedDownloadRef.current) return;
    hasNotifiedDownloadRef.current = true;
    void recordClientDownloadAction({
      shareToken: delivery.shareToken,
      assetId: info.assetId,
      downloadedCount: info.downloadedCount,
    });
  };

  const handleSingleAssetDownload = (
    asset: DeliveryAssetItem,
    versionOverride?: AssetVersionItem | null
  ) => {
    if (!isGlobalDownloadUnlocked) {
      refuseDownload();
      return;
    }

    const targetVer = versionOverride || asset.activeVersion || asset.versions[0];
    // The original only: a photo's thumbnail is a small preview, not the file.
    const dlUrl = resolveMediaUrl(targetVer?.downloadUrl || targetVer?.rawFileUrl);

    if (!dlUrl) {
      toast.error("No master file available for download.");
      return;
    }

    const filename = getDownloadFilename(
      asset.title,
      targetVer?.versionNumber || 1,
      dlUrl,
      asset.type
    );
    triggerDirectDownload(dlUrl, filename);
    toast.success(`Downloading ${asset.title}`, {
      description: `Saving as ${filename}`,
    });
    notifyCreatorOfDownload({ assetId: asset.id, downloadedCount: 1 });
  };

  const handleDownloadAll = () => {
    if (!isGlobalDownloadUnlocked) {
      refuseDownload();
      return;
    }
    setShowDownloadModal(true);
  };

  // Modal navigation
  const openAssetModal = (asset: DeliveryAssetItem) => {
    setActiveAssetId(asset.id);
    const activeVer = asset.activeVersion || asset.versions[0] || null;
    setSelectedVersionId(activeVer ? activeVer.id : null);
  };

  const closeAssetModal = () => {
    setActiveAssetId(null);
  };

  const currentAssetIndex = activeAsset
    ? filteredAssets.findIndex((a) => a.id === activeAsset.id)
    : -1;

  // Next past the last loaded file waits for the next page, then moves on (see the effect below).
  const pendingNext = useRef(false);

  const handleNextAsset = () => {
    // Close to the end of what's loaded: fetch the next page before it's needed.
    if (hasMoreAssets && currentAssetIndex >= filteredAssets.length - 3) void loadMore();
    if (currentAssetIndex >= 0 && currentAssetIndex < filteredAssets.length - 1) {
      openAssetModal(filteredAssets[currentAssetIndex + 1]);
    } else if (hasMoreAssets) {
      pendingNext.current = true;
    } else if (filteredAssets.length > 0) {
      openAssetModal(filteredAssets[0]);
    }
  };

  useEffect(() => {
    if (!pendingNext.current || isLoadingMore) return;
    pendingNext.current = false;
    if (currentAssetIndex >= 0 && currentAssetIndex < filteredAssets.length - 1) {
      openAssetModal(filteredAssets[currentAssetIndex + 1]);
    }
    // Runs when a page arrives (or fails); openAssetModal only sets state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredAssets.length, isLoadingMore]);

  const handlePrevAsset = () => {
    if (currentAssetIndex > 0) {
      openAssetModal(filteredAssets[currentAssetIndex - 1]);
    } else if (!hasMoreAssets && filteredAssets.length > 0) {
      // Wraps to the last file only when it's loaded.
      openAssetModal(filteredAssets[filteredAssets.length - 1]);
    }
  };

  const handleLightboxDownload = (item: LightboxAssetItem, version?: any) => {
    const asset = assets.find((a) => String(a.id) === String(item.id));
    if (asset) {
      handleSingleAssetDownload(asset, version);
    }
  };

  const activeLightboxItem: LightboxAssetItem | null = activeAsset
    ? {
        id: activeAsset.id,
        title: activeAsset.title,
        type: activeAsset.type,
        aspectRatio: activeAsset.aspectRatio,
        status: activeAsset.isApproved ? "approved" : "in_review",
        isApproved: activeAsset.isApproved,
        versionId:
          selectedVersionId ||
          activeAsset.activeVersion?.id ||
          activeAsset.versions?.[0]?.id,
        versions: activeAsset.versions.map((v) => ({
          id: v.id,
          versionNumber: v.versionNumber,
          rawFileUrl: v.rawFileUrl,
          downloadUrl: v.downloadUrl,
          hlsManifestUrl: v.hlsManifestUrl,
          thumbnailUrl: v.thumbnailUrl,
          durationSeconds: v.durationSeconds,
          fileSizeBytes: v.fileSizeBytes || 0,
          transcodingStatus: v.transcodingStatus || "ready",
          isActiveVersion: v.isActiveVersion ?? false,
          createdAt: "",
        })),
        feedback: activeAsset.feedback,
      }
    : null;

  const packageModalItems = assets.map((a) => {
    const activeVer = a.activeVersion || a.versions[0];
    const isPhoto =
      a.type === "photo" ||
      a.type === "photo_gallery" ||
      a.type === "still" ||
      a.type === "image";
    let durationStr: string | null = null;
    if (!isPhoto && activeVer?.durationSeconds) {
      const mins = Math.floor(activeVer.durationSeconds / 60);
      const secs = Math.round(activeVer.durationSeconds % 60);
      durationStr = `${mins.toString().padStart(2, "0")}:${secs
        .toString()
        .padStart(2, "0")}`;
    }
    const thumbUrl = resolveThumbnailUrl(
      activeVer?.thumbnailUrl,
      activeVer?.rawFileUrl,
      isPhoto
    );
    return {
      id: a.id,
      title: a.title,
      type: a.type,
      versionNumber: activeVer?.versionNumber || 1,
      fileSizeBytes: activeVer?.fileSizeBytes,
      duration: durationStr,
      aspectRatio: a.aspectRatio,
      thumbnailUrl: thumbUrl,
      // The original only: a photo's thumbnail is a small preview, not the file.
      downloadUrl: resolveMediaUrl(activeVer?.downloadUrl || activeVer?.rawFileUrl) || "",
      rawFileUrl: resolveMediaUrl(activeVer?.rawFileUrl) || null,
      proxyDownloadUrl: (activeVer as any)?.proxyDownloadUrl || null,
      isApproved: a.isApproved,
    };
  });

  return {
    isLocked,
    deliveryStatus,
    assets,
    activeAssetId,
    activeAsset,
    selectedVersionId,
    assetTab,
    setAssetTab,
    showDownloadModal,
    setShowDownloadModal,
    commentAuthor,
    approvingAssetId,
    isApprovingAll,
    allApproved,
    approvedCount,
    formattedTotalSize,
    displayLocation,
    formattedDate,
    displayAssetCount,
    isExpired,
    expiryLabel,
    heroCoverUrl,
    filteredAssets,
    hasMoreAssets,
    isLoadingMore,
    loadMoreFailed,
    loadMore,
    tabCounts: { all: totals.totalCount, video: totals.videoCount, photo: totals.photoCount },
    isGlobalDownloadUnlocked,
    activeLightboxItem,
    packageModalItems,
    handleUnlockSuccess,
    handleToggleAssetApproval,
    handleApproveAll,
    handleUnapproveAll,
    handleAddFeedback,
    handleAddReply,
    handleReconcileFeedbackId,
    handleReconcileReplyId,
    handleFeedbackFailed,
    handleReplyFailed,
    handleToggleResolve,
    handleDeleteFeedback,
    handleDeleteReply,
    handleEditFeedback,
    handleEditReply,
    handleWhatsAppShare,
    handleMessageCreator,
    notifyCreatorOfDownload,
    handleSingleAssetDownload,
    handleDownloadAll,
    openAssetModal,
    closeAssetModal,
    handleNextAsset,
    handlePrevAsset,
    handleLightboxDownload,
  };
}

/**
 * A room date as DD.MM.YY. "YYYY-MM-DD" text is taken as written; timestamps are read in UTC so
 * the server and the browser agree. Empty when there's no usable date.
 */
export function formatRoomDate(value: string | null | undefined): string {
  if (!value) return "";
  const plain = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (plain) return `${plain[3]}.${plain[2]}.${plain[1].slice(-2)}`;
  const d = new Date(value);
  if (isNaN(d.getTime())) return "";
  const dd = String(d.getUTCDate()).padStart(2, "0");
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const yy = String(d.getUTCFullYear()).slice(-2);
  return `${dd}.${mm}.${yy}`;
}
