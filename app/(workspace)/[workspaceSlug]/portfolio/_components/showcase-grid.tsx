"use client";

import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import React, { useState, useTransition, useCallback, useMemo } from "react";
import { Film, Image as ImageIcon, FolderKanban, Trash2, Pencil, Loader2, CheckCircle2, Sparkles } from "lucide-react";
import { useInfiniteScroll } from "@/hooks/use-infinite-scroll";
import {
  MediaCard,
  MediaBadge,
  HeroBadge,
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
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { TypographyH4, TypographyMuted, TypographySpan } from "@/components/ui/typography";
import { DeleteConfirmDialog } from "@/components/workspaces/delete-confirm-dialog";
import { toggleFeaturedItemAction } from "@/app/actions/portfolio";
import { PortfolioAppearance, PROJECT_COVER_RATIO } from "@/core/entities/portfolio";
import { PortfolioItem } from "../portfolio-client";

interface ShowcaseGridProps {
  portfolioId: string;
  workspaceSlug: string;
  projects: PortfolioItem[];
  initialFeaturedIds: string[];
  featuredIds?: string[];
  onToggleFeature?: (item: PortfolioItem) => void;
  appearance: PortfolioAppearance;
  showFlash: (msg: string) => void;
  onSelectItem: (item: PortfolioItem) => void;
  onDeleteItem?: (item: PortfolioItem) => Promise<void> | void;
  onEditItem?: (item: PortfolioItem) => void;
  onOpenTrash?: () => void;
  heroAssetId?: string | null;
  onSetAsHero?: (item: PortfolioItem) => void;
  onReorderItems?: (tab: "films" | "stills" | "projects", orderedIds: string[]) => Promise<void> | void;
  isReordering?: boolean;
}

const PORTFOLIO_SORT_OPTIONS: MediaSortOption[] = [
  { id: "title-asc", label: "Title (A–Z)" },
  { id: "title-desc", label: "Title (Z–A)" },
  { id: "newest", label: "Newest first" },
  { id: "oldest", label: "Oldest first" },
];

export function ShowcaseGrid({
  portfolioId,
  workspaceSlug,
  projects,
  initialFeaturedIds,
  featuredIds: propFeaturedIds,
  onToggleFeature: propOnToggleFeature,
  appearance,
  showFlash,
  onSelectItem,
  onDeleteItem,
  onEditItem,
  onOpenTrash,
  heroAssetId,
  onSetAsHero,
  onReorderItems,
  isReordering = false,
}: ShowcaseGridProps) {
  const { canEdit } = useWorkspaceRole();
  const [isPending, startTransition] = useTransition();

  // Filter tabs matching Screenshot 4: "Films", "Stills", "Projects"
  const [activeTab, setActiveTab] = useState<"films" | "stills" | "projects">("films");
  const [isArrangeMode, setIsArrangeMode] = useState(false);
  const [localFeaturedIds, setLocalFeaturedIds] = useState<string[]>(initialFeaturedIds);
  const [itemToDelete, setItemToDelete] = useState<PortfolioItem | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const featuredIds = propFeaturedIds ?? localFeaturedIds;

  const handleToggleFeature = (item: PortfolioItem) => {
    if (propOnToggleFeature) {
      propOnToggleFeature(item);
      return;
    }

    const isCurrentlyFeatured = featuredIds.includes(item.id);
    const updatedIds = isCurrentlyFeatured
      ? featuredIds.filter((fId) => fId !== item.id)
      : [...featuredIds, item.id];

    setLocalFeaturedIds(updatedIds);

    startTransition(async () => {
      const itemType = item.type === "project" ? "project" : "asset";
      await toggleFeaturedItemAction(
        portfolioId,
        item.id,
        itemType,
        !isCurrentlyFeatured
      );
      showFlash(
        isCurrentlyFeatured
          ? `Removed "${item.title}" from featured reel`
          : `Pinned "${item.title}" to featured reel`
      );
    });
  };

  const PAGE_SIZE = 12;
  const [visibleCounts, setVisibleCounts] = useState<Record<"films" | "stills" | "projects", number>>({
    films: PAGE_SIZE,
    stills: PAGE_SIZE,
    projects: PAGE_SIZE,
  });
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const filteredProjects = projects.filter((p) => {
    if (activeTab === "films") return p.type === "film";
    if (activeTab === "stills") return p.type === "still";
    if (activeTab === "projects") return p.type === "project";
    return true;
  });

  const currentVisibleCount = visibleCounts[activeTab] || PAGE_SIZE;
  const visibleProjects = filteredProjects.slice(0, currentVisibleCount);
  const hasMore = filteredProjects.length > currentVisibleCount;
  const remainingCount = Math.max(0, filteredProjects.length - currentVisibleCount);

  const visibleProjectIds = useMemo(() => visibleProjects.map((p) => p.id), [visibleProjects]);
  const allTabIds = useMemo(() => filteredProjects.map((p) => p.id), [filteredProjects]);
  const itemsById = useMemo(() => new Map(filteredProjects.map((p) => [p.id, p])), [filteredProjects]);
  const canArrange = canEdit && Boolean(onReorderItems) && filteredProjects.length > 1;

  const handleApplySort = useCallback(
    (preset: MediaSortPreset) => {
      if (!onReorderItems) return;
      const sorted = sortItemsByPreset(filteredProjects, preset, {
        getTitle: (item) => item.title || "",
        getCreatedAt: (item) => item.createdAt,
      });
      onReorderItems(activeTab, sorted.map((p) => p.id));
      const label = PORTFOLIO_SORT_OPTIONS.find((o) => o.id === preset)?.label ?? "custom order";
      showFlash(`Sorted ${activeTab} by ${label}`);
    },
    [activeTab, filteredProjects, onReorderItems, showFlash]
  );

  const handleMoveUp = useCallback(
    (id: string) => {
      if (!onReorderItems) return;
      const idx = allTabIds.indexOf(id);
      if (idx <= 0) return;
      onReorderItems(activeTab, moveIdToIndex(allTabIds, id, idx - 1));
    },
    [activeTab, allTabIds, onReorderItems]
  );

  const handleMoveDown = useCallback(
    (id: string) => {
      if (!onReorderItems) return;
      const idx = allTabIds.indexOf(id);
      if (idx === -1 || idx >= allTabIds.length - 1) return;
      onReorderItems(activeTab, moveIdToIndex(allTabIds, id, idx + 1));
    },
    [activeTab, allTabIds, onReorderItems]
  );

  const handleMoveToFront = useCallback(
    (id: string) => {
      if (!onReorderItems) return;
      onReorderItems(activeTab, moveIdToIndex(allTabIds, id, 0));
    },
    [activeTab, allTabIds, onReorderItems]
  );

  const handleMoveToEnd = useCallback(
    (id: string) => {
      if (!onReorderItems) return;
      onReorderItems(activeTab, moveIdToIndex(allTabIds, id, allTabIds.length - 1));
    },
    [activeTab, allTabIds, onReorderItems]
  );

  const handleLoadMore = useCallback(() => {
    setIsLoadingMore(true);
    setTimeout(() => {
      setVisibleCounts((prev) => ({
        ...prev,
        [activeTab]: (prev[activeTab] || PAGE_SIZE) + PAGE_SIZE,
      }));
      setIsLoadingMore(false);
    }, 200);
  }, [activeTab, PAGE_SIZE]);

  const handleInfiniteLoadMore = useCallback(() => {
    if (isLoadingMore) return;
    handleLoadMore();
  }, [isLoadingMore, handleLoadMore]);

  const { sentinelRef } = useInfiniteScroll({
    hasMore,
    isLoading: isLoadingMore,
    onLoadMore: handleInfiniteLoadMore,
    rootMargin: "300px",
  });

  const isMasonry = appearance.aspectRatio === "masonry";
  // Same as the public page: the Projects tab stays a regular grid in masonry mode.
  const isProjectsTab = activeTab === "projects";
  const gridIsMasonry = isMasonry && !isProjectsTab;

  const cardSize = appearance.cardSize || "M";

  const aspectRatio = appearance.aspectRatio || "16:9";
  const numericRatio = isMasonry
    ? isProjectsTab
      ? PROJECT_COVER_RATIO
      : undefined
    : aspectRatio === "9:16"
    ? 9 / 16
    : aspectRatio === "1:1"
    ? 1
    : 16 / 9;

  return (
    <Card
      className="rounded-2xl bg-[#141416]/75 backdrop-blur-2xl border border-white/10 shadow-xl space-y-4 hover:translate-y-0 hover:shadow-xl"
      style={{
        boxShadow:
          "0 20px 40px -20px rgba(0, 0, 0, 0.7), inset 0 1px 0 rgba(255, 255, 255, 0.1)",
      }}
    >
      <CardHeader className="flex flex-col sm:flex-row sm:items-end justify-between gap-3.5 pb-0">
        <div className="space-y-3 w-full sm:w-auto">
          <CardTitle className="p-0 border-none">
            <TypographyH4 className="text-sm font-bold text-white font-heading tracking-wide">
              Portfolio work — shown to visitors
            </TypographyH4>
          </CardTitle>

          {/* Filter Pills: Films | Stills | Projects */}
          <div className="grid grid-cols-3 sm:inline-flex items-center bg-[#0c0c0e]/90 p-1 rounded-full border border-white/10 gap-1 w-full sm:w-auto">
            {(["films", "stills", "projects"] as const).map((tab) => (
              <Button
                key={tab}
                size="sm"
                variant={activeTab === tab ? "default" : "ghost"}
                onClick={() => setActiveTab(tab)}
                className={`px-3 sm:px-5 py-1.5 h-auto rounded-full text-xs font-bold capitalize transition-all cursor-pointer touch-manipulation ${
                  activeTab === tab
                    ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-sm"
                    : "text-zinc-400 hover:text-white hover:bg-transparent"
                }`}
              >
                {tab}
              </Button>
            ))}
          </div>
        </div>

        {/* Arrange, Quick Sort, and Workspace Trash Actions */}
        {(canArrange || onOpenTrash) && (
          <div className="w-full sm:w-auto flex items-center justify-between sm:justify-end gap-2 flex-wrap">
            <MediaArrangeControls
              canArrange={canArrange}
              isArrangeMode={isArrangeMode}
              onToggleArrangeMode={() => setIsArrangeMode((prev) => !prev)}
              sortOptions={PORTFOLIO_SORT_OPTIONS}
              onApplySort={handleApplySort}
              isSaving={isReordering}
              variant="portfolio"
            />
            {onOpenTrash && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onOpenTrash}
                      className="flex items-center gap-1.5 px-3 sm:px-4 py-1.5 min-h-8 h-auto rounded-full bg-white/5 hover:bg-white/10 border-white/10 hover:border-amber-500/30 text-xs font-bold text-zinc-300 hover:text-white transition-all cursor-pointer whitespace-nowrap shrink-0 touch-manipulation"
                    >
                      <Trash2 className="size-3.5 text-amber-400 shrink-0" />
                      <TypographySpan>Trash</TypographySpan>
                    </Button>
                  }
                />
                <TooltipContent>Open Workspace Trash (30-day safety retention)</TooltipContent>
              </Tooltip>
            )}
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-2 space-y-4">
        <MediaArrangeBanner
          isArrangeMode={canArrange && isArrangeMode}
          isSaving={isReordering}
          hasMore={hasMore}
          itemCount={visibleProjects.length}
        />

        {/* Showcase Grid / Masonry */}
        <SortableMediaGrid
          itemIds={visibleProjectIds}
          enabled={canArrange}
          isArrangeMode={canArrange && isArrangeMode}
          onReorder={(ids) => onReorderItems?.(activeTab, ids)}
          isMasonry={gridIsMasonry}
          cardSize={cardSize}
          renderDragOverlay={(activeId) => {
            const activeItem = itemsById.get(activeId);
            if (!activeItem) return null;
            const overlayRatio = gridIsMasonry
              ? masonryRatio({ aspectRatio: activeItem.aspectRatio, type: activeItem.type })
              : numericRatio ?? PROJECT_COVER_RATIO;
            return (
              <MediaCard
                title={activeItem.title}
                subtitle={activeItem.category}
                showInfo={appearance.showClientInfo}
                showSubtitle={appearance.showClientInfo}
                src={activeItem.thumbnailUrl}
                type={activeItem.type}
                aspectRatio={activeItem.aspectRatio}
                numericRatio={overlayRatio}
                isMasonry={false}
                thumbnailScale={appearance.thumbnailScale}
                tiltIntensity={0}
                glareIntensity={0}
                topLeft={<MediaBadge type={activeItem.type} />}
                footerMode="overlay"
              />
            );
          }}
        >
        {visibleProjects.map((item, idx) => {
          const isFeatured = featuredIds.includes(item.id);
          const isHero = heroAssetId ? heroAssetId === item.id : false;
          const activeArrange = canArrange && isArrangeMode;

          return (
            <SortableMediaGridItem
              key={item.id}
              id={item.id}
              ratio={masonryRatio({ aspectRatio: item.aspectRatio, type: item.type })}
            >
              <MediaCard
                title={item.title}
                subtitle={item.category}
                className={activeArrange ? "ring-1 ring-primary/30 hover:border-primary/60" : ""}
                showInfo={appearance.showClientInfo}
                showSubtitle={appearance.showClientInfo}
                src={item.thumbnailUrl}
                type={item.type}
                aspectRatio={item.aspectRatio}
                numericRatio={numericRatio}
                isMasonry={gridIsMasonry}
                thumbnailScale={appearance.thumbnailScale}
                onClick={activeArrange ? undefined : () => onSelectItem(item)}
                isHero={isHero}
                isFeatured={isFeatured}
                tiltIntensity={activeArrange ? 0 : 4}
                glareIntensity={activeArrange ? 0 : 0.12}
                topLeft={
                  activeArrange ? (
                    <SortableOrderBadge index={idx} />
                  ) : (
                    <>
                      <SortableDragHandle label={`Drag to reorder ${item.title}`} />
                      <MediaBadge type={item.type} />
                      {isHero && <HeroBadge />}
                    </>
                  )
                }
                topRight={
                  activeArrange ? (
                    <SortableQuickMoveButtons
                      index={idx}
                      total={filteredProjects.length}
                      onMoveUp={() => handleMoveUp(item.id)}
                      onMoveDown={() => handleMoveDown(item.id)}
                      onMoveToFront={() => handleMoveToFront(item.id)}
                      onMoveToEnd={() => handleMoveToEnd(item.id)}
                    />
                  ) : (
                    <>
                    {onSetAsHero && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSetAsHero(item);
                              }}
                              className={`size-8 rounded-full p-0 flex items-center justify-center transition-all cursor-pointer shadow-md ${
                                isHero
                                  ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-primary/30 opacity-100 ring-2 ring-primary/40"
                                  : "bg-black/50 backdrop-blur-md text-zinc-400 hover:text-primary hover:bg-white/20 border border-white/10 opacity-0 group-hover:opacity-100 max-sm:opacity-100"
                              }`}
                            >
                              <Sparkles className={`size-3.5 ${isHero ? "fill-current" : ""}`} />
                            </Button>
                          }
                        />
                        <TooltipContent>
                          {isHero ? "Currently Active Storefront Hero" : "Set as Cover Banner"}
                        </TooltipContent>
                      </Tooltip>
                    )}

                    {/* <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleFeature(item);
                            }}
                            className={`size-8 rounded-full p-0 flex items-center justify-center transition-all cursor-pointer ${
                              isFeatured
                                ? "bg-primary text-primary-foreground hover:bg-primary/90 shadow-md shadow-primary/30 opacity-100"
                                : "bg-black/50 backdrop-blur-md text-zinc-400 hover:text-white border border-white/10 opacity-0 group-hover:opacity-100"
                            }`}
                          >
                            <Star className={`size-4 ${isFeatured ? "fill-current" : ""}`} />
                          </Button>
                        }
                      />
                      <TooltipContent>
                        {isFeatured ? "Unpin from featured reel" : "Pin to featured reel"}
                      </TooltipContent>
                    </Tooltip> */}

                    {onEditItem && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                onEditItem(item);
                              }}
                              className="size-8 rounded-full p-0 bg-black/50 backdrop-blur-md text-zinc-400 hover:text-white hover:bg-white/20 border border-white/10 hover:border-white/30 flex items-center justify-center transition-all cursor-pointer opacity-0 group-hover:opacity-100 max-sm:opacity-100 shadow-md"
                            >
                              <Pencil className="size-3.5" />
                            </Button>
                          }
                        />
                        <TooltipContent>Edit {item.type === "project" ? "project" : "asset"}</TooltipContent>
                      </Tooltip>
                    )}

                    {onDeleteItem && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                setItemToDelete(item);
                              }}
                              className="size-8 rounded-full p-0 bg-black/50 backdrop-blur-md text-zinc-400 hover:text-red-400 hover:bg-red-500/20 border border-white/10 hover:border-red-500/30 flex items-center justify-center transition-all cursor-pointer opacity-0 group-hover:opacity-100 max-sm:opacity-100 shadow-md"
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          }
                        />
                        <TooltipContent>Delete {item.type === "project" ? "project" : "asset"}</TooltipContent>
                      </Tooltip>
                    )}
                    </>
                  )
                }
                // centerAction={isVideo ? <PlayButtonOverlay /> : <ZoomButtonOverlay />}
                footerMode="overlay"
              />
            </SortableMediaGridItem>
          );
        })}
        </SortableMediaGrid>

        {filteredProjects.length === 0 && (
          <div className="py-16 text-center space-y-3 bg-[#0c0c0e]/40 rounded-xl border border-white/5 my-2">
            <div className="size-12 rounded-full bg-white/5 border border-white/10 flex items-center justify-center mx-auto text-zinc-500">
              {activeTab === "films" ? (
                <Film className="size-5" />
              ) : activeTab === "stills" ? (
                <ImageIcon className="size-5" />
              ) : (
                <FolderKanban className="size-5" />
              )}
            </div>
            <div className="space-y-1">
              <p className="text-zinc-300 font-medium text-sm">
                No {activeTab} in portfolio showcase yet
              </p>
              <p className="text-zinc-500 text-xs max-w-sm mx-auto">
                {activeTab === "projects"
                  ? "Publish an approved delivery to your portfolio or create a new showcase project above."
                  : !canEdit
                  ? "Nothing here yet."
                  : `Upload standalone ${activeTab} using the upload button above to feature your work.`}
              </p>
            </div>
          </div>
        )}

        {/* Infinite Scroll Sentinel & Stats Footer */}
        {hasMore && (
          <div
            ref={sentinelRef}
            className="flex flex-col items-center justify-center pt-8 pb-4 space-y-3"
          >
            <div
              onClick={handleLoadMore}
              className="flex items-center gap-2.5 px-6 py-2.5 rounded-full bg-[#0c0c0e]/90 border border-white/10 text-white shadow-xl cursor-pointer hover:border-primary/40 transition-all duration-300"
            >
              <Loader2 className="size-4 animate-spin text-primary" />
              <TypographySpan className="text-xs font-bold uppercase tracking-wider">
                {isLoadingMore ? `Loading ${activeTab}...` : `Loading more ${activeTab}`}
              </TypographySpan>
              {remainingCount > 0 && (
                <Badge
                  variant="secondary"
                  className="text-[10px] px-2 py-0.5 rounded-full ml-1 bg-primary/15 text-primary border border-primary/30"
                >
                  +{remainingCount} more
                </Badge>
              )}
            </div>
            <TypographyMuted className="text-[11px] text-zinc-400">
              Showing {visibleProjects.length} of {filteredProjects.length} {activeTab}
            </TypographyMuted>
          </div>
        )}

        {!hasMore && filteredProjects.length > PAGE_SIZE && (
          <div className="text-center pt-6 pb-2 text-[11px] text-zinc-500 flex items-center justify-center gap-2">
            <CheckCircle2 className="size-3.5 text-emerald-400" />
            <TypographySpan>All {filteredProjects.length} {activeTab} displayed</TypographySpan>
          </div>
        )}
      </CardContent>

      <DeleteConfirmDialog
        isOpen={Boolean(itemToDelete)}
        onOpenChange={(open) => !open && setItemToDelete(null)}
        isPermanent={itemToDelete?.type === "project"}
        title={itemToDelete?.type === "project" ? "Delete Showcase Project" : "Move Asset to Trash"}
        itemName={itemToDelete?.title}
        description={
          itemToDelete?.type === "project"
            ? "Are you sure you want to permanently delete this project container from your portfolio? This action cannot be undone."
            : "This asset will be moved to your workspace Trash. It will immediately disappear from your portfolio showcase and be kept safely for 30 days before permanent deletion."
        }
        confirmText={itemToDelete?.type === "project" ? "Delete Forever" : "Move to Trash"}
        isDeleting={isDeleting}
        onConfirm={async () => {
          if (!itemToDelete || !onDeleteItem) return;
          setIsDeleting(true);
          try {
            await onDeleteItem(itemToDelete);
            setItemToDelete(null);
          } finally {
            setIsDeleting(false);
          }
        }}
      />
    </Card>
  );
}
