import { Asset, AssetVersion, AssetType, TranscodingStatus } from "../entities/asset";

export interface CreateAssetDTO {
  workspaceId: string;
  deliveryId?: string | null;
  title: string;
  type?: AssetType;
  sortOrder?: number;
  isArchived?: boolean;
  isApproved?: boolean;
  aspectRatio?: string;
  category?: string;
  /** Shown on the studio's public portfolio as a standalone piece. Never true for delivery files. */
  isPortfolio?: boolean;
}

/**
 * A new file version. The media columns (raw file, streaming copy, thumbnail, size, status,
 * duration) are written only by the service role, after the server decided or checked them;
 * signed-in API users can't write them (20261111120300_protect_file_locations.sql).
 */
export interface CreateAssetVersionDTO {
  assetId: string;
  versionNumber: number;
  label?: string;
  rawFileUrl: string;
  hlsManifestUrl?: string | null;
  thumbnailUrl?: string | null;
  fileSizeBytes?: number;
  durationSeconds?: number | null;
  /** Pixel size as displayed, when the uploader could read it (both or neither). */
  width?: number | null;
  height?: number | null;
  transcodingStatus?: TranscodingStatus;
  /** Default false: a new version becomes active when its upload is confirmed (setActiveVersion). */
  isActiveVersion?: boolean;
}

export interface ListDeliveryAssetsOptions {
  limit?: number;
  offset?: number;
  type?: string;
  isApproved?: boolean;
  /** Only files of this workspace. Pass the delivery's own workspace when listing a client room. */
  workspaceId?: string;
}

export interface PaginatedAssetsResult {
  assets: Asset[];
  totalCount: number;
}

export interface WorkspaceStorageBreakdown {
  totalAssets: number;
  totalStillBytes: number;
  totalVideoBytes: number;
  totalStreamBytes: number;
  totalUsedBytes: number;
}

export interface IAssetRepository {
  findById(id: string): Promise<Asset | null>;
  listByWorkspaceId(workspaceId: string, includeArchived?: boolean): Promise<Asset[]>;
  getWorkspaceStorageBreakdown?(workspaceId: string): Promise<WorkspaceStorageBreakdown>;
  listUnassignedByWorkspaceId(workspaceId: string): Promise<Asset[]>;
  listByDeliveryId(deliveryId: string, options?: ListDeliveryAssetsOptions): Promise<Asset[]>;
  listByDeliveryIdPaginated(deliveryId: string, options?: ListDeliveryAssetsOptions): Promise<PaginatedAssetsResult>;
  countByDeliveryId(deliveryId: string, options?: { type?: string; isApproved?: boolean; workspaceId?: string }): Promise<number>;
  listArchivedByWorkspaceId(workspaceId: string): Promise<Asset[]>;
  listByIds(ids: string[]): Promise<Asset[]>;
  /** The workspace's standalone portfolio pieces (explicitly marked, not in Trash, not in a delivery). */
  listPortfolioAssets(workspaceId: string): Promise<Asset[]>;
  /** The file whose server-written media columns point at this Stream UID. */
  findByStreamUid(uid: string): Promise<Asset | null>;
  create(dto: CreateAssetDTO): Promise<Asset>;
  assignToDelivery(assetId: string, deliveryId: string | null): Promise<Asset>;
  detachAllFromDelivery(deliveryId: string): Promise<void>;
  /** Changes approval of a file in the given delivery and workspace; throws if the file isn't there. */
  toggleApproval(assetId: string, isApproved: boolean, scope?: { deliveryId: string; workspaceId: string }): Promise<Asset>;
  archive(id: string): Promise<Asset>;
  restore(id: string): Promise<Asset>;
  update(id: string, data: Partial<Asset>): Promise<Asset>;
  /** Persists a new display order for delivery assets (deliveryId set) or standalone portfolio assets (deliveryId null). */
  reorderAssets(scope: { workspaceId: string; deliveryId: string | null }, orderedIds: string[]): Promise<void>;
  /** Sets the aspect ratio only when none is stored (the uploader couldn't read the shape). True if it did. */
  setAspectRatioIfUnset(assetId: string, aspectRatio: string): Promise<boolean>;
  delete(id: string): Promise<void>;
}

export interface IAssetVersionRepository {
  findById(id: string): Promise<AssetVersion | null>;
  listByAssetId(assetId: string): Promise<AssetVersion[]>;
  /** Every version of these files in one round trip, newest first within each file. */
  listByAssetIds(assetIds: string[]): Promise<AssetVersion[]>;
  findActiveVersion(assetId: string): Promise<AssetVersion | null>;
  /** The active version of each of these files in one round trip, by file id (files without one are left out). */
  findActiveVersionsByAssetIds(assetIds: string[]): Promise<Map<string, AssetVersion>>;
  create(dto: CreateAssetVersionDTO): Promise<AssetVersion>;
  update(id: string, data: Partial<AssetVersion>): Promise<AssetVersion>;
  updateLabel(versionId: string, label: string): Promise<AssetVersion>;
  /** Makes the version the file's only active one; throws when it isn't one of the file's versions. */
  setActiveVersion(assetId: string, versionId: string): Promise<void>;
  /** Versions whose raw file or streaming copy mentions this Stream UID (re-check the exact UID). */
  listByStreamUid(uid: string): Promise<AssetVersion[]>;
  delete(id: string): Promise<void>;
  /** Deletes the version only while it's still in this state and not active. False when it wasn't. */
  deleteUnconfirmed(id: string, state: "pending" | "failed"): Promise<boolean>;
}
