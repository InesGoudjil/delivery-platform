import { Asset, AssetVersion, AssetType, TranscodingStatus } from "@/core/entities/asset";
import {
  IAssetRepository,
  IAssetVersionRepository,
  CreateAssetDTO,
  CreateAssetVersionDTO,
  ListDeliveryAssetsOptions,
  PaginatedAssetsResult,
  WorkspaceStorageBreakdown,
} from "@/core/repositories/i-asset-repository";

export class AssetService {
  constructor(
    private readonly assetRepo: IAssetRepository,
    private readonly assetVersionRepo: IAssetVersionRepository
  ) {}

  async createAsset(params: CreateAssetDTO): Promise<Asset> {
    return this.assetRepo.create(params);
  }

  async findAssetByStreamUid(uid: string): Promise<Asset | null> {
    return this.assetRepo.findByStreamUid(uid);
  }

  async getAssetById(id: string): Promise<Asset | null> {
    return this.assetRepo.findById(id);
  }

  async listDeliveryAssets(deliveryId: string, options?: ListDeliveryAssetsOptions): Promise<Asset[]> {
    return this.assetRepo.listByDeliveryId(deliveryId, options);
  }

  async listDeliveryAssetsPaginated(
    deliveryId: string,
    options?: ListDeliveryAssetsOptions
  ): Promise<PaginatedAssetsResult> {
    return this.assetRepo.listByDeliveryIdPaginated(deliveryId, options);
  }

  async countDeliveryAssets(
    deliveryId: string,
    options?: { type?: string; isApproved?: boolean }
  ): Promise<number> {
    return this.assetRepo.countByDeliveryId(deliveryId, options);
  }

  // Alias for backward-compatibility
  async listAssets(deliveryId: string, options?: ListDeliveryAssetsOptions): Promise<Asset[]> {
    return this.listDeliveryAssets(deliveryId, options);
  }

  async listProjectAssets(deliveryId: string, options?: ListDeliveryAssetsOptions): Promise<Asset[]> {
    return this.listDeliveryAssets(deliveryId, options);
  }

  async listWorkspaceAssets(workspaceId: string): Promise<Asset[]> {
    return this.assetRepo.listByWorkspaceId(workspaceId);
  }

  async getWorkspaceStorageBreakdown(workspaceId: string): Promise<WorkspaceStorageBreakdown> {
    if (this.assetRepo.getWorkspaceStorageBreakdown) {
      return this.assetRepo.getWorkspaceStorageBreakdown(workspaceId);
    }
    const assets = await this.assetRepo.listByWorkspaceId(workspaceId);
    return {
      totalAssets: assets.length,
      totalStillBytes: 0,
      totalVideoBytes: 0,
      totalStreamBytes: 0,
      totalUsedBytes: 0,
    };
  }

  /** The workspace's standalone portfolio pieces (explicitly marked; see assets.is_portfolio). */
  async listPortfolioAssets(workspaceId: string): Promise<Asset[]> {
    return this.assetRepo.listPortfolioAssets(workspaceId);
  }

  /** Files outside any delivery. Not the same as portfolio pieces: use listPortfolioAssets for those. */
  async listUnassignedAssets(workspaceId: string): Promise<Asset[]> {
    return this.assetRepo.listUnassignedByWorkspaceId(workspaceId);
  }

  async assignAssetToDelivery(assetId: string, deliveryId: string | null): Promise<Asset> {
    return this.assetRepo.assignToDelivery(assetId, deliveryId);
  }

  async detachAllFromDelivery(deliveryId: string): Promise<void> {
    return this.assetRepo.detachAllFromDelivery(deliveryId);
  }

  async toggleApproval(assetId: string, isApproved: boolean): Promise<Asset> {
    return this.assetRepo.toggleApproval(assetId, isApproved);
  }

  async reorderAssets(
    scope: { workspaceId: string; deliveryId: string | null },
    orderedIds: string[]
  ): Promise<void> {
    return this.assetRepo.reorderAssets(scope, orderedIds);
  }

  async getVersionById(versionId: string): Promise<AssetVersion | null> {
    return this.assetVersionRepo.findById(versionId);
  }

  async getActiveVersion(assetId: string): Promise<AssetVersion | null> {
    return this.assetVersionRepo.findActiveVersion(assetId);
  }

  /** The active version of each file in one round trip, by file id (files without one are left out). */
  async getActiveVersions(assetIds: string[]): Promise<Map<string, AssetVersion>> {
    if (assetIds.length === 0) return new Map();
    return this.assetVersionRepo.findActiveVersionsByAssetIds(assetIds);
  }

  async listVersions(assetId: string): Promise<AssetVersion[]> {
    return this.assetVersionRepo.listByAssetId(assetId);
  }


  async renameVersion(versionId: string, label: string): Promise<AssetVersion> {
    return this.assetVersionRepo.updateLabel(versionId, label);
  }

  async deleteVersion(versionId: string): Promise<void> {
    return this.assetVersionRepo.delete(versionId);
  }

  async setActiveVersion(assetId: string, versionId: string): Promise<void> {
    return this.assetVersionRepo.setActiveVersion(assetId, versionId);
  }


  async updateAsset(id: string, data: Partial<Asset>): Promise<Asset> {
    return this.assetRepo.update(id, data);
  }


  async archiveAsset(id: string): Promise<Asset> {
    return this.assetRepo.archive(id);
  }

  async restoreAsset(id: string): Promise<Asset> {
    return this.assetRepo.restore(id);
  }

  async listTrashAssets(workspaceId: string): Promise<Asset[]> {
    return this.assetRepo.listArchivedByWorkspaceId(workspaceId);
  }

  async deleteAsset(id: string): Promise<void> {
    return this.assetRepo.delete(id);
  }
}
