"use client";

import { useEffect, useRef } from "react";
import { FileVideo, Loader2 } from "lucide-react";
import { parseAspectRatio } from "@/lib/media";
import { MediaGrid, MediaGridItem, masonryRatio } from "@/components/workspaces/media-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  TypographyH2,
  TypographyH4,
  TypographyKicker,
  TypographyLead,
} from "@/components/ui/typography";
import { DeliveryAssetCard, isPhotoAsset } from "./delivery-asset-card";
import type { DeliveryAssetItem, DeliveryAppearance, AssetFilterTab } from "./types";

interface DeliveryAssetGridProps {
  filteredAssets: DeliveryAssetItem[];
  activeTab: AssetFilterTab;
  onTabChange: (tab: AssetFilterTab) => void;
  workspaceBrandName: string;
  appearance?: DeliveryAppearance | null;
  isDeliveryWatermarked?: boolean;
  isGlobalDownloadUnlocked: boolean;
  approvingAssetId: string | null;
  onSelectAsset: (asset: DeliveryAssetItem) => void;
  /** Left out when this visitor's link can't approve. */
  onToggleApproval?: (assetId: string) => void;
  onDownloadAsset: (asset: DeliveryAssetItem) => void;
  /** Files in each tab for the whole delivery (the grid may hold only the first pages). */
  tabCounts?: Record<AssetFilterTab, number>;
  /** The server has more files for this tab: they load as the list end nears the screen. */
  hasMore?: boolean;
  isLoadingMore?: boolean;
  /** The last page failed: wait for a click instead of retrying on every scroll. */
  loadMoreFailed?: boolean;
  onLoadMore?: () => void;
}

/** Starts loading the next page about a screen before the end of the list comes into view. */
function LoadMoreSentinel({ onVisible, disabled }: { onVisible: () => void; disabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const callback = useRef(onVisible);
  useEffect(() => {
    callback.current = onVisible;
  }, [onVisible]);

  useEffect(() => {
    const node = ref.current;
    if (!node || disabled || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) callback.current();
      },
      { rootMargin: "800px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [disabled]);

  return <div ref={ref} aria-hidden className="h-px w-full" />;
}

const TAB_LABELS: Record<AssetFilterTab, string> = { all: "ALL", video: "VIDEOS", photo: "PHOTOS" };

export function DeliveryAssetGrid({
  filteredAssets,
  activeTab,
  onTabChange,
  workspaceBrandName,
  appearance,
  isDeliveryWatermarked = true,
  isGlobalDownloadUnlocked,
  approvingAssetId,
  onSelectAsset,
  onToggleApproval,
  onDownloadAsset,
  tabCounts,
  hasMore = false,
  isLoadingMore = false,
  loadMoreFailed = false,
  onLoadMore,
}: DeliveryAssetGridProps) {
  const app = appearance || {
    cardSize: "M",
    aspectRatioSetting: "masonry",
    thumbnailScale: "Fill",
    showCardInfo: true,
    watermarkMedia: true,
  };
  const cardSize = app.cardSize || "M";
  const aspectRatioSetting = app.aspectRatioSetting || "masonry";
  const isMasonry = aspectRatioSetting === "masonry";
  const thumbnailScale = app.thumbnailScale || "Fill";
  const showCardInfo = app.showCardInfo ?? true;
  const numericRatio = isMasonry
    ? undefined
    : aspectRatioSetting === "16:9"
    ? 16 / 9
    : aspectRatioSetting === "1:1"
    ? 1
    : aspectRatioSetting === "9:16"
    ? 9 / 16
    : parseAspectRatio(aspectRatioSetting).numeric;

  return (
    <div className="space-y-5 pt-4">
      {/* Title & Category Info */}
      <div className="space-y-1">
        <TypographyKicker className="text-xs sm:text-sm font-semibold text-primary font-sans tracking-wide">
          Asset library
        </TypographyKicker>
        <TypographyH2 className="font-heading font-black text-2xl sm:text-4xl text-[#f6f3ec] uppercase tracking-tight">
          PROJECT FILES
        </TypographyH2>
      </div>

      {/* Filter Tabs */}
      <div className="inline-flex items-center bg-[#141416] border border-white/10 rounded-full p-1 shadow-inner gap-1">
        {(["all", "video", "photo"] as const).map((tab) => (
          <Button
            key={tab}
            type="button"
            variant={activeTab === tab ? "default" : "ghost"}
            size="xs"
            onClick={() => onTabChange(tab)}
            className={`h-7 px-5 rounded-full text-xs font-bold uppercase tracking-wider transition-all cursor-pointer ${
              activeTab === tab
                ? "bg-white text-black hover:bg-white/90 shadow-md"
                : "text-[#aeaeb4] hover:text-white hover:bg-white/5"
            }`}
          >
            {TAB_LABELS[tab]}
            {tabCounts && <span className="ml-1.5 tabular-nums opacity-60">{tabCounts[tab]}</span>}
          </Button>
        ))}
      </div>

      {/* Grid or Empty State (while a tab's first page loads, a spinner instead) */}
      {filteredAssets.length === 0 && hasMore ? (
        <div className="flex justify-center py-16" role="status" aria-label="Loading files">
          <Loader2 className="w-6 h-6 animate-spin text-[#aeaeb4]" />
        </div>
      ) : filteredAssets.length === 0 ? (
        <Card className="bg-[#111115] border border-white/10 rounded-3xl p-12 text-center">
          <CardContent className="space-y-4 p-0">
            <FileVideo className="w-12 h-12 text-primary mx-auto opacity-70" />
            <div className="space-y-1">
              <TypographyH4 className="font-heading font-bold text-lg text-white">
                No Files in this Category
              </TypographyH4>
              <TypographyLead className="text-xs text-[#aeaeb4] max-w-md mx-auto">
                Switch tabs or check back once additional files have been processed.
              </TypographyLead>
            </div>
          </CardContent>
        </Card>
      ) : (
        <MediaGrid isMasonry={isMasonry} cardSize={cardSize} className="pt-1">
          {filteredAssets.map((asset) => (
            <MediaGridItem
              key={asset.id}
              ratio={masonryRatio({ aspectRatio: asset.aspectRatio, type: isPhotoAsset(asset) ? "photo" : "video" })}
            >
              <DeliveryAssetCard
                asset={asset}
                workspaceBrandName={workspaceBrandName}
                appearance={appearance}
                isDeliveryWatermarked={isDeliveryWatermarked}
                isGlobalDownloadUnlocked={isGlobalDownloadUnlocked}
                isApproving={approvingAssetId === asset.id}
                numericRatio={numericRatio}
                isMasonry={isMasonry}
                thumbnailScale={thumbnailScale}
                showCardInfo={showCardInfo}
                onSelect={onSelectAsset}
                onToggleApproval={onToggleApproval}
                onDownload={onDownloadAsset}
              />
            </MediaGridItem>
          ))}
        </MediaGrid>
      )}

      {/* More files: loaded as the end of the grid nears the screen, or with the button */}
      {hasMore && filteredAssets.length > 0 && onLoadMore && (
        <div className="flex flex-col items-center gap-3 pt-2 pb-4">
          <LoadMoreSentinel onVisible={onLoadMore} disabled={isLoadingMore || loadMoreFailed} />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onLoadMore}
            disabled={isLoadingMore}
            className="rounded-full border border-white/10 px-6 text-xs font-bold uppercase tracking-wider text-[#aeaeb4] hover:text-white hover:bg-white/5"
          >
            {isLoadingMore ? (
              <>
                <Loader2 className="w-3.5 h-3.5 mr-2 animate-spin" />
                Loading files
              </>
            ) : loadMoreFailed ? (
              "Try again"
            ) : (
              "Load more"
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
