export type AssetType = "video" | "photo_gallery";
export type TranscodingStatus = "pending" | "processing" | "ready" | "failed";

export interface Asset {
  id: string;
  workspaceId: string;
  deliveryId?: string | null;
  title: string;
  type: AssetType;
  sortOrder: number;
  isArchived: boolean;
  /** In The Silo: archived too, but not in Trash. */
  inSilo?: boolean;
  isApproved: boolean;
  /** A standalone piece on the public portfolio (explicit; "not in a delivery" doesn't mean public). */
  isPortfolio: boolean;
  aspectRatio: string;
  category: string;
  viewsCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssetVersion {
  id: string;
  assetId: string;
  versionNumber: number;
  label: string;
  rawFileUrl: string;
  hlsManifestUrl?: string | null;
  thumbnailUrl?: string | null;
  fileSizeBytes: number;
  durationSeconds?: number | null;
  /** Pixel size as displayed (both set or both null): what the uploader or Stream read from the file. */
  width?: number | null;
  height?: number | null;
  transcodingStatus: TranscodingStatus;
  isActiveVersion: boolean;
  siloArchiveKey?: string | null;
  siloStorageClass?: string | null;
  createdAt: string;
}
