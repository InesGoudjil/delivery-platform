"use client";

import type { ComponentProps } from "react";
import { lazyWhenOpen } from "@/lib/lazy-when-open";
import type { AssetLightboxModal as AssetLightboxModalType } from "@/components/workspaces/asset-lightbox/asset-lightbox-modal";
import type { DownloadPackageModal as DownloadPackageModalType } from "@/components/workspaces/download-package-modal";

/**
 * The lightbox and the download modal, loaded the first time they open instead of with the
 * page. Same props as the components themselves. The lightbox also loads the video player or
 * the image viewer only for the file it shows (components/media/media-review-stage.tsx).
 */
export const AssetLightboxModal = lazyWhenOpen<ComponentProps<typeof AssetLightboxModalType>>(
  () => import("@/components/workspaces/asset-lightbox/asset-lightbox-modal").then((m) => m.AssetLightboxModal),
  (props) => props.activeItem != null,
  "AssetLightboxModal",
  // Opened on nearly every visit: its code (not the player's) is fetched once the page is idle.
  { preloadOnIdle: true }
);

export const DownloadPackageModal = lazyWhenOpen<ComponentProps<typeof DownloadPackageModalType>>(
  () => import("@/components/workspaces/download-package-modal").then((m) => m.DownloadPackageModal),
  (props) => props.isOpen,
  "DownloadPackageModal"
);
