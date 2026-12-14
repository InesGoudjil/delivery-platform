"use client";

import { useState, useCallback, useMemo } from "react";
import { toast } from "sonner";
import { Check, Trash2, Pencil, Download, Loader2, CheckCircle2, MessageSquare } from "lucide-react";
import { useInfiniteScroll } from "@/hooks/use-infinite-scroll";
import {
  MediaCard,
  MediaBadge,
  VersionBadge,
  SortableMediaGrid,
  SortableMediaGridItem,
  SortableDragHandle,
  SortableOrderBadge,
  SortableQuickMoveButtons,
  MediaArrangeControls,
  MediaArrangeBanner,
  masonryRatio,
} from "@/components/workspaces/media-card";
import {
  moveIdToIndex,
  sortItemsByPreset,
  type MediaSortOption,
  type MediaSortPreset,
} from "@/lib/media-order";
import { getDownloadFilename, triggerDirectDownload } from "@/lib/download";
import {
  Card,
  CardContent,
  CardFooter,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import {
  TypographyH2,
  TypographyH4,
  TypographyKicker,
  TypographyMuted,
  TypographySpan,
} from "@/components/ui/typography";
import { DeleteConfirmDialog } from "@/components/workspaces/delete-confirm-dialog";
import { useOptionalEntitlements } from "@/components/providers/entitlements-provider";
import type { GalleryItem, AppearanceSettings } from "./types";

interface DeliveryAssetsGalleryProps {
  items: GalleryItem[];
  appearance: AppearanceSettings;
  showAssetAddedBadge: boolean;
  totalCount?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: (filterTab: "ALL" | "VIDEOS" | "PHOTOS") => Promise<void> | void;
  onSelectItem: (item: GalleryItem) => void;
  /** How many client notes and replies on the file this member hasn't seen. */
  unseenCount?: (item: GalleryItem) => number;
  /** Opens the file on its newest unseen note. */
  onOpenUnseen?: (item: GalleryItem) => void;
  onToggleApproval?: (itemId: string, currentStatus: string) => void;
  onDeleteAsset?: (item: GalleryItem) => Promise<void> | void;
  onEditAsset?: (item: GalleryItem) => void;
  onOpenTrash?: () => void;
  onReorderAssets?: (orderedIds: string[]) => Promise<void> | void;
  isReordering?: boolean;
}

const DELIVERY_SORT_OPTIONS: MediaSortOption[] = [
  { id: "title-asc", label: "Title (A–Z)" },
  { id: "title-desc", label: "Title (Z–A)" },
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
  { id: "approved-first", label: "Approved first" },
  { id: "videos-first", label: "Videos first" },
  { id: "photos-first", label: "Photos first" },
];

export function DeliveryAssetsGallery({
  items,
  appearance,
  showAssetAddedBadge,
  totalCount,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onSelectItem,
  unseenCount,
  onOpenUnseen,
  onToggleApproval,
  onDeleteAsset,
  onEditAsset,
  onOpenTrash,
  onReorderAssets,
  isReordering = false,
}: DeliveryAssetsGalleryProps) {
  const [filterTab, setFilterTab] = useState<"ALL" | "VIDEOS" | "PHOTOS">("ALL");
  const [isArrangeMode, setIsArrangeMode] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<GalleryItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const filteredItems = items.filter((item) => {
    if (filterTab === "VIDEOS") return item.type === "video";
    if (filterTab === "PHOTOS") return item.type === "photo";
    return true;
  });

  const filteredItemIds = useMemo(() => filteredItems.map((i) => i.id), [filteredItems]);
  const itemsById = useMemo(() => new Map(filteredItems.map((i) => [i.id, i])), [filteredItems]);
  const canArrange = Boolean(onReorderAssets) && filteredItems.length > 1;

  const sortOptions = useMemo(
    () =>
      filterTab === "ALL"
        ? DELIVERY_SORT_OPTIONS
        : DELIVERY_SORT_OPTIONS.filter((o) => o.id !== "videos-first" && o.id !== "photos-first"),
    [filterTab]
  );

  const handleApplySort = useCallback(
    (preset: MediaSortPreset) => {
      if (!onReorderAssets) return;
      const sorted = sortItemsByPreset(filteredItems, preset, {
        getTitle: (item) => item.title || "",
        getCreatedAt: (item) => item.createdAt || item.versions?.[0]?.createdAt,
        isApproved: (item) => item.status === "approved",
        isVideo: (item) => item.type === "video",
      });
      onReorderAssets(sorted.map((i) => i.id));
      const label = DELIVERY_SORT_OPTIONS.find((o) => o.id === preset)?.label ?? "custom order";
      toast.success(`Sorted by ${label}`);
    },
    [filteredItems, onReorderAssets]
  );

  const handleMoveUp = useCallback(
    (id: string) => {
      if (!onReorderAssets) return;
      const idx = filteredItemIds.indexOf(id);
      if (idx <= 0) return;
      onReorderAssets(moveIdToIndex(filteredItemIds, id, idx - 1));
    },
    [filteredItemIds, onReorderAssets]
  );

  const handleMoveDown = useCallback(
    (id: string) => {
      if (!onReorderAssets) return;
      const idx = filteredItemIds.indexOf(id);
      if (idx === -1 || idx >= filteredItemIds.length - 1) return;
      onReorderAssets(moveIdToIndex(filteredItemIds, id, idx + 1));
    },
    [filteredItemIds, onReorderAssets]
  );

  const handleMoveToFront = useCallback(
    (id: string) => {
      if (!onReorderAssets) return;
      onReorderAssets(moveIdToIndex(filteredItemIds, id, 0));
    },
    [filteredItemIds, onReorderAssets]
  );

  const handleMoveToEnd = useCallback(
    (id: string) => {
      if (!onReorderAssets) return;
      onReorderAssets(moveIdToIndex(filteredItemIds, id, filteredItemIds.length - 1));
    },
    [filteredItemIds, onReorderAssets]
  );

  const handleInfiniteLoadMore = useCallback(() => {
    if (isLoadingMore || !hasMore || !onLoadMore) return;
    onLoadMore(filterTab);
  }, [isLoadingMore, hasMore, onLoadMore, filterTab]);

  const { sentinelRef } = useInfiniteScroll({
    hasMore,
    isLoading: isLoadingMore,
    onLoadMore: handleInfiniteLoadMore,
    rootMargin: "300px",
  });

  const { cardSize, aspectRatioSetting, thumbnailScale, showCardInfo, watermarkMedia } = appearance;
  const isMasonry = aspectRatioSetting === "masonry";

  const entitlements = useOptionalEntitlements();
  const canWatermark = entitlements?.can.watermark ?? false;
  const isWatermarkActive = canWatermark && Boolean(watermarkMedia);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-3.5 sm:gap-4">
        <div>
          <TypographyKicker className="text-xs font-bold text-primary uppercase tracking-widest block">
            Deliverables
          </TypographyKicker>
          <TypographyH2 className="text-2xl sm:text-3xl font-black font-heading tracking-tight text-foreground uppercase border-none pb-0">
            PROJECT ASSETS
          </TypographyH2>
        </div>

        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5 w-full md:w-auto">
          {/* Filter Tabs */}
          <div className="grid grid-cols-3 sm:inline-flex items-center gap-1 bg-card/60 p-1 rounded-full border border-border/40 backdrop-blur-md w-full sm:w-auto">
            {(["ALL", "VIDEOS", "PHOTOS"] as const).map((tab) => (
              <Button
                key={tab}
                type="button"
                variant={filterTab === tab ? "secondary" : "ghost"}
                size="sm"
                onClick={() => setFilterTab(tab)}
                className={`rounded-full px-3 sm:px-3.5 py-1.5 sm:py-1 h-auto text-xs font-semibold cursor-pointer transition-all touch-manipulation ${
                  filterTab === tab
                    ? "bg-primary text-primary-foreground shadow-sm hover:bg-primary/90"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/50"
                }`}
              >
                {tab}
              </Button>
            ))}
          </div>

          {/* Arrange, Sort & Trash Row */}
          <div className="flex items-center justify-between sm:justify-end gap-2 flex-wrap">
            <MediaArrangeControls
              canArrange={canArrange}
              isArrangeMode={isArrangeMode}
              onToggleArrangeMode={() => setIsArrangeMode((prev) => !prev)}
              sortOptions={sortOptions}
              onApplySort={handleApplySort}
              isSaving={isReordering}
              variant="delivery"
            />

            {/* Trash Bin Trigger Button */}
            {onOpenTrash && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onOpenTrash}
                className="rounded-full bg-card/40 hover:bg-muted border border-border hover:border-amber-500/30 text-xs font-bold text-foreground transition-all cursor-pointer gap-1.5 px-3 sm:px-3.5 py-1.5 min-h-8 h-auto whitespace-nowrap shrink-0 touch-manipulation"
                title="Open Workspace Trash"
              >
                <Trash2 className="size-3.5 text-amber-400 shrink-0" />
                <TypographySpan>Trash</TypographySpan>
              </Button>
            )}

            {/* Floating ✓ Asset added pill badge */}
            {showAssetAddedBadge && (
              <Badge
                variant="secondary"
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold shadow-lg animate-in fade-in duration-200 whitespace-nowrap"
              >
                <Check className="size-3.5 stroke-[3]" />
                <TypographySpan>Asset added</TypographySpan>
              </Badge>
            )}
          </div>
        </div>
      </div>

      <MediaArrangeBanner
        isArrangeMode={canArrange && isArrangeMode}
        isSaving={isReordering}
        hasMore={hasMore}
        itemCount={filteredItems.length}
      />

      {/* Masonry / Responsive Asset Grid */}
      <SortableMediaGrid
        itemIds={filteredItemIds}
        enabled={canArrange}
        isArrangeMode={canArrange && isArrangeMode}
        onReorder={(ids) => onReorderAssets?.(ids)}
        isMasonry={isMasonry}
        cardSize={cardSize}
        renderDragOverlay={(activeId) => {
          const activeItem = itemsById.get(activeId);
          if (!activeItem) return null;
          const overlayRatio = isMasonry
            ? masonryRatio({ aspectRatio: activeItem.aspectRatio, type: activeItem.type })
            : aspectRatioSetting === "16:9"
            ? 16 / 9
            : aspectRatioSetting === "1:1"
            ? 1
            : aspectRatioSetting === "9:16"
            ? 9 / 16
            : 16 / 9;
          return (
            <MediaCard
              title={activeItem.title}
              showInfo={showCardInfo}
              showTitle={showCardInfo}
              showSubtitle={false}
              src={activeItem.src}
              type={activeItem.type}
              aspectRatio={activeItem.aspectRatio}
              numericRatio={overlayRatio}
              isMasonry={false}
              thumbnailScale={thumbnailScale}
              textAlign="center"
              footerMode="overlay"
              tiltIntensity={0}
              glareIntensity={0}
              topLeft={<MediaBadge type={activeItem.type} />}
            />
          );
        }}
      >
        {filteredItems.map((item, idx) => {
          const numericRatio =
            isMasonry
              ? undefined
              : aspectRatioSetting === "16:9"
              ? 16 / 9
              : aspectRatioSetting === "1:1"
              ? 1
              : aspectRatioSetting === "9:16"
              ? 9 / 16
              : 16 / 9;

          const unseen = unseenCount?.(item) ?? 0;
          const activeArrange = canArrange && isArrangeMode;

          return (
            <SortableMediaGridItem
              key={item.id}
              id={item.id}
              ratio={masonryRatio({ aspectRatio: item.aspectRatio, type: item.type })}
            >
              <MediaCard
                title={item.title}
                className={`${item.type === "video" ? "max-sm:rounded-none" : ""} ${
                  activeArrange ? "ring-1 ring-primary/30 hover:border-primary/60" : ""
                }`.trim()}
                containerClassName={item.type === "video" ? "max-sm:rounded-none" : ""}
                showInfo={showCardInfo}
                showTitle={showCardInfo}
                showSubtitle={showCardInfo}
                src={item.src}
                type={item.type}
                aspectRatio={item.aspectRatio}
                numericRatio={numericRatio}
                isMasonry={isMasonry}
                thumbnailScale={thumbnailScale}
                onClick={activeArrange ? undefined : () => onSelectItem(item)}
                textAlign="center"
                footerMode="overlay"
                watermarkMedia={
                  isWatermarkActive
                    ? { enabled: true, text: "WATERMARK ACTIVE", opacity: 0.16 }
                    : undefined
                }
                tiltIntensity={activeArrange ? 0 : 3}
                glareIntensity={activeArrange ? 0 : 0.1}
                topLeft={
                  activeArrange ? (
                    <SortableOrderBadge index={idx} />
                  ) : (
                    <>
                      <SortableDragHandle label={`Drag to reorder ${item.title}`} />
                      {unseen > 0 && onOpenUnseen && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenUnseen(item);
                          }}
                          aria-label={`${unseen} new, open client ${unseen === 1 ? "note" : "notes"} on ${item.title}`}
                          className="relative inline-flex h-7 items-center gap-1.5 rounded-full bg-white px-2.5 text-xs font-bold text-zinc-950 shadow-md ring-1 ring-black/20 cursor-pointer transition-transform duration-100 active:scale-95 motion-reduce:transition-none motion-reduce:active:scale-100 after:absolute after:-inset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        >
                          <MessageSquare className="size-3.5" />
                          {unseen > 99 ? "99+" : unseen} new
                        </button>
                      )}
                      <MediaBadge type={item.type} />
                      <VersionBadge
                        versionNumber={item.versionNumber || 1}
                        totalVersions={item.totalVersions}
                      />
                      {item.status === "approved" && (
                        <Badge
                          variant="sage"
                          className="bg-emerald-500/80 border-emerald-400/50 text-black hover:text-black opacity-100"
                        >
                          <Check className="size-3.5 stroke-[2.5]" color="white" />
                        </Badge>
                      )}
                    </>
                  )
                }
                topRight={
                  activeArrange ? (
                    <SortableQuickMoveButtons
                      index={idx}
                      total={filteredItems.length}
                      onMoveUp={() => handleMoveUp(item.id)}
                      onMoveDown={() => handleMoveDown(item.id)}
                      onMoveToFront={() => handleMoveToFront(item.id)}
                      onMoveToEnd={() => handleMoveToEnd(item.id)}
                    />
                  ) : (
                    <>
                    {onToggleApproval && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleApproval(item.id, item.status);
                              }}
                              className={`size-7 rounded-lg backdrop-blur-md transition-all cursor-pointer shadow-md ${
                                item.status === "approved"
                                  ? "bg-emerald-500/80 border-emerald-400/50 text-black hover:bg-amber-500/80 hover:border-amber-400/50 hover:text-black opacity-100"
                                  : "bg-black/60 border-white/20 text-zinc-300 hover:text-emerald-400 hover:bg-emerald-500/20 hover:border-emerald-500/40 opacity-0 group-hover:opacity-100 max-sm:opacity-100"
                              }`}
                            >
                              <Check className="size-3.5 stroke-[2.5]" />
                            </Button>
                          }
                        />
                        <TooltipContent>
                          {item.status === "approved"
                            ? "Approved — click to unapprove"
                            : "Approve asset"}
                        </TooltipContent>
                      </Tooltip>
                    )}

                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-xs"
                            onClick={(e) => {
                              e.stopPropagation();
                              const dlUrl =
                                item.downloadUrl ||
                                item.rawUrl ||
                                (item.type === "photo" ? item.src : "");
                              if (!dlUrl) {
                                toast.error("No master file available for download.");
                                return;
                              }
                              const filename = getDownloadFilename(
                                item.title,
                                item.versionNumber,
                                dlUrl,
                                item.type
                              );
                              triggerDirectDownload(dlUrl, filename);
                              toast.success(`Downloading ${item.title}`, {
                                description: `Saving as ${filename}`,
                              });
                            }}
                            className="size-7 rounded-lg bg-black/60 backdrop-blur-md border-white/20 text-zinc-300 hover:text-white hover:bg-white/20 hover:border-white/40 transition-all cursor-pointer opacity-0 group-hover:opacity-100 max-sm:opacity-100 shadow-md"
                          >
                            <Download className="size-3.5" />
                          </Button>
                        }
                      />
                      <TooltipContent>Download master file</TooltipContent>
                    </Tooltip>

                    {onEditAsset && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditAsset(item);
                              }}
                              className="size-7 rounded-lg bg-black/60 backdrop-blur-md border-white/20 text-zinc-300 hover:text-white hover:bg-white/20 hover:border-white/40 transition-all cursor-pointer opacity-0 group-hover:opacity-100 max-sm:opacity-100 shadow-md"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                          }
                        />
                        <TooltipContent>Edit asset details</TooltipContent>
                      </Tooltip>
                    )}
                    {onDeleteAsset && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="outline"
                              size="icon-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                setItemToDelete(item);
                              }}
                              className="size-7 rounded-lg bg-black/60 backdrop-blur-md border-white/20 text-zinc-300 hover:text-red-400 hover:bg-red-500/20 hover:border-red-500/40 transition-all cursor-pointer opacity-0 group-hover:opacity-100 max-sm:opacity-100 shadow-md"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          }
                        />
                        <TooltipContent>Move asset to trash</TooltipContent>
                      </Tooltip>
                    )}
                    </>
                  )
                }
                // centerAction={item.type === "video" ? <PlayButtonOverlay /> : <ZoomButtonOverlay />}
                bottomRight={
                  item.duration ? (
                    <Badge
                      variant="outline"
                      className="text-[10px] bg-black/80 px-2 py-0.5 rounded text-white border-white/10"
                    >
                      {item.duration}
                    </Badge>
                  ) : undefined
                }
              />
            </SortableMediaGridItem>
          );
        })}
      </SortableMediaGrid>

      {/* Empty Filter State */}
      {filteredItems.length === 0 && (
        <div className="py-16 text-center text-muted-foreground text-xs italic bg-card/20 rounded-2xl border border-dashed border-border/40">
          No {filterTab.toLowerCase()} in this delivery yet.
        </div>
      )}

      {/* Infinite Scroll Sentinel & Stats Footer */}
      {hasMore && (
        <div
          ref={sentinelRef}
          className="flex flex-col items-center justify-center pt-8 pb-4 space-y-3"
        >
          <div
            onClick={() => onLoadMore?.(filterTab)}
            className="flex items-center gap-2.5 px-6 py-2.5 rounded-full bg-card/80 border border-border text-foreground shadow-lg cursor-pointer hover:border-primary/50 transition-all duration-300"
          >
            <Loader2 className="size-4 animate-spin text-primary" />
            <TypographySpan className="text-xs font-bold uppercase tracking-wider">
              {isLoadingMore ? "Loading assets..." : "Loading more assets"}
            </TypographySpan>
            {totalCount !== undefined && totalCount > items.length && (
              <Badge
                variant="secondary"
                className="text-[10px] px-2 py-0.5 rounded-full ml-1 bg-primary/10 text-primary border border-primary/20"
              >
                +{totalCount - items.length} more
              </Badge>
            )}
          </div>
          {totalCount !== undefined && totalCount > 0 && (
            <TypographyMuted className="text-[11px] text-muted-foreground">
              Showing {filteredItems.length} of {totalCount} total assets
            </TypographyMuted>
          )}
        </div>
      )}

      {!hasMore && items.length > 12 && (
        <div className="text-center pt-6 pb-2 text-[11px]  text-muted-foreground/60 flex items-center justify-center gap-2">
          <CheckCircle2 className="size-3.5 text-sage-400" />
          <TypographySpan>All deliverables loaded ({totalCount || items.length} total)</TypographySpan>
        </div>
      )}

      <DeleteConfirmDialog
        isOpen={Boolean(itemToDelete)}
        onOpenChange={(open) => !open && setItemToDelete(null)}
        isPermanent={false}
        title="Move to Trash"
        itemName={itemToDelete?.title}
        description="This asset will be moved to your workspace Trash. It will immediately disappear from this client delivery link and be kept safely for 30 days before permanent deletion."
        confirmText="Move to Trash"
        isDeleting={isDeleting}
        onConfirm={async () => {
          if (!itemToDelete || !onDeleteAsset) return;
          setIsDeleting(true);
          try {
            await onDeleteAsset(itemToDelete);
            setItemToDelete(null);
          } finally {
            setIsDeleting(false);
          }
        }}
      />
    </div>
  );
}
