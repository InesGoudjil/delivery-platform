"use client";

import { Check, Download, Loader2 } from "lucide-react";
import { resolveThumbnailUrl } from "@/lib/media";
import {
  MediaCard,
  MediaBadge,
  VersionBadge,
  PlayButtonOverlay,
  MediaIconButton,
} from "@/components/workspaces/media-card";
import { Badge } from "@/components/ui/badge";
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip";
import type { DeliveryAssetItem, DeliveryAppearance } from "./types";

/** Asset types shown as photos; everything else is a video. */
export function isPhotoAsset(asset: Pick<DeliveryAssetItem, "type">): boolean {
  return (
    asset.type === "photo_gallery" ||
    asset.type === "image" ||
    asset.type === "photo" ||
    asset.type === "still"
  );
}

interface DeliveryAssetCardProps {
  asset: DeliveryAssetItem;
  workspaceBrandName: string;
  appearance?: DeliveryAppearance | null;
  isDeliveryWatermarked?: boolean;
  isGlobalDownloadUnlocked: boolean;
  isApproving: boolean;
  numericRatio?: number;
  isMasonry?: boolean;
  thumbnailScale?: "Fit" | "Fill";
  showCardInfo?: boolean;
  onSelect: (asset: DeliveryAssetItem) => void;
  /** Left out when this visitor's link can't approve: the card shows the status only. */
  onToggleApproval?: (assetId: string) => void;
  onDownload: (asset: DeliveryAssetItem) => void;
}

export function DeliveryAssetCard({
  asset,
  workspaceBrandName,
  appearance,
  isDeliveryWatermarked = true,
  isGlobalDownloadUnlocked,
  isApproving,
  numericRatio,
  isMasonry = true,
  thumbnailScale = "Fill",
  showCardInfo = true,
  onSelect,
  onToggleApproval,
  onDownload,
}: DeliveryAssetCardProps) {
  const ver = asset.activeVersion || asset.versions[0] || null;
  const isPhoto = isPhotoAsset(asset);

  // No thumbnail (e.g. a video without one): the card's own "No preview" tile, not a demo photo.
  const poster = resolveThumbnailUrl(ver?.thumbnailUrl, ver?.rawFileUrl, isPhoto) || "";

  const durationSec = ver?.durationSeconds ? Math.round(ver.durationSeconds) : null;
  const durationLabel = isPhoto
    ? null
    : durationSec
    ? `${Math.floor(durationSec / 60)
        .toString()
        .padStart(1, "0")}:${(durationSec % 60).toString().padStart(2, "0")}`
    : "VIDEO";

  const isWatermarkedSetting = appearance?.watermarkMedia ?? isDeliveryWatermarked;
  const showWatermarkOnAsset = isWatermarkedSetting && !asset.isApproved;

  const subtitleText = isPhoto
    ? (asset.isApproved ? "Approved • High-Res Still" : "High-Res Still • In Review")
    : `${durationLabel || "Video"}${ver?.versionNumber ? ` • v${ver.versionNumber}` : ""} • ${asset.isApproved ? "Approved" : "In Review"}`;

  return (
    <MediaCard
      title={asset.title}
      subtitle={subtitleText}
      src={poster}
      type={isPhoto ? "photo" : "video"}
      aspectRatio={asset.aspectRatio}
      numericRatio={numericRatio}
      isMasonry={isMasonry}
      thumbnailScale={thumbnailScale}
      onClick={() => onSelect(asset)}
      showInfo={showCardInfo}
      showTitle={showCardInfo}
      showSubtitle={showCardInfo}
      textAlign="center"
      footerMode="overlay"
      centerAction={isPhoto ? null : <PlayButtonOverlay />}
      watermarkMedia={
        showWatermarkOnAsset
          ? {
              enabled: true,
              text: workspaceBrandName || "STUDIO PREVIEW",
              variant: "card",
            }
          : undefined
      }
      tiltIntensity={4}
      glareIntensity={0.12}
      topLeft={
        <>
          <MediaBadge type={isPhoto ? "photo" : "video"} />
          {asset.versions && asset.versions.length > 1 && (
            <VersionBadge
              versionNumber={ver?.versionNumber || 1}
              totalVersions={asset.versions.length}
            />
          )}
          <Badge
            variant={asset.isApproved ? "sage" : "outline"}
            onClick={
              onToggleApproval
                ? (e) => {
                    e.stopPropagation();
                    onToggleApproval(asset.id);
                  }
                : undefined
            }
            className={`text-[9px] px-2 py-0.5 font-bold uppercase rounded-md shadow-md border ${
              onToggleApproval ? "cursor-pointer active:scale-95" : ""
            } touch-manipulation transition-all ${
              asset.isApproved
                ? `bg-emerald-400 border-emerald-300 text-black ${onToggleApproval ? "hover:bg-amber-400" : ""}`
                : `bg-black/75 border-amber-500/40 text-amber-300 backdrop-blur-md ${onToggleApproval ? "hover:bg-amber-400 hover:text-black" : ""}`
            }`}
          >
            {asset.isApproved ? "✓ Approved" : "In Review"}
          </Badge>
        </>
      }
      topRight={
        <div className="flex items-center gap-1.5 p-0.5">
          {isGlobalDownloadUnlocked && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <MediaIconButton
                    onClick={(e) => {
                      e.stopPropagation();
                      onDownload(asset);
                    }}
                    aria-label={`Download ${asset.title}`}
                    className="size-9 sm:size-7.5 rounded-full"
                  >
                    <Download className="size-4 sm:size-3.5" />
                  </MediaIconButton>
                }
              />
              <TooltipContent side="top">
                Download {asset.title}
              </TooltipContent>
            </Tooltip>
          )}

          {onToggleApproval && (
          <Tooltip>
            <TooltipTrigger
              render={
                <MediaIconButton
                  disabled={isApproving}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleApproval(asset.id);
                  }}
                  tone={asset.isApproved ? "approved" : "approve"}
                  aria-label={asset.isApproved ? `Unapprove ${asset.title}` : `Approve ${asset.title}`}
                  className="size-9 sm:size-7.5 rounded-full"
                >
                  {isApproving ? (
                    <Loader2 className="size-4 sm:size-3.5 animate-spin" />
                  ) : (
                    <Check className="size-4 sm:size-3.5 stroke-[3]" />
                  )}
                </MediaIconButton>
              }
            />
            <TooltipContent side="top">
              {asset.isApproved
                ? "Approved — click to unapprove"
                : "Click to approve cut"}
            </TooltipContent>
          </Tooltip>
          )}
        </div>
      }
      bottomRight={
        !showCardInfo && !isPhoto && durationLabel ? (
          <div className="px-2 py-0.5 rounded-md bg-black/60 backdrop-blur-md text-[11px] font-semibold text-white border border-white/10 z-10 pointer-events-none">
            {durationLabel}
          </div>
        ) : null
      }
    />
  );
}
