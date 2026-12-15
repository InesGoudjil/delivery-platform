"use server";

import { normalizeActionError } from "../safe-action";
import { getServerServices } from "@/core/server";
import { requireWorkspaceMember } from "@/core/security/guards";
import { log, revalidateAssetPaths } from "./helpers";

/**
 * Sets a specific asset version as the active version for an asset.
 */
export async function setActiveVersionAction(
  assetId: string,
  versionId: string,
  options?: { deliveryId?: string; workspaceSlug?: string }
) {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();

    if (!user) {
      return { success: false, error: "Unauthorized. Please log in." };
    }

    const asset = await services.asset.getAssetById(assetId);
    if (!asset) {
      return { success: false, error: "Asset not found." };
    }

    await requireWorkspaceMember(asset.workspaceId, "editor");

    await services.asset.setActiveVersion(assetId, versionId);

    const deliveryIdToRevalidate = asset.deliveryId || options?.deliveryId;
    let shareToken: string | undefined;
    if (deliveryIdToRevalidate) {
      try {
        const delivery = await services.delivery.getDeliveryById(deliveryIdToRevalidate);
        shareToken = delivery?.shareToken;
      } catch {
        // Non-critical
      }
    }

    revalidateAssetPaths({
      workspaceSlug: options?.workspaceSlug,
      deliveryId: deliveryIdToRevalidate,
      shareToken,
    });

    return { success: true };
  } catch (error: any) {
    log.error({ err: error, assetId, versionId }, "setActiveVersionAction error");
    return {
      success: false,
      error: normalizeActionError(error, "Failed to set active version."),
    };
  }
}

/**
 * Permanently deletes a single version of an asset (when at least one other version remains).
 * If the deleted version was active, the highest remaining version becomes active.
 * Stored media files for the deleted version are cleaned up only after the database confirms deletion.
 */
export async function deleteAssetVersionAction(
  assetId: string,
  versionId: string,
  options?: { deliveryId?: string; workspaceSlug?: string }
): Promise<
  | { success: true; deletedVersionId: string; activeVersionId: string }
  | { success: false; error: string }
> {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();

    if (!user) {
      return { success: false, error: "Unauthorized. Please log in." };
    }

    const asset = await services.asset.getAssetById(assetId);
    if (!asset) {
      return { success: false, error: "Asset not found." };
    }
    if (asset.inSilo) {
      return { success: false, error: "This file is in The Silo. Restore its project first." };
    }

    // Matches the RLS policy on asset_versions DELETE (admin or owner).
    await requireWorkspaceMember(asset.workspaceId, "admin");

    const versions = await services.asset.listVersions(asset.id);
    const target = versions.find((v) => v.id === versionId);
    if (!target) {
      return { success: false, error: "That version doesn't belong to this file." };
    }

    const remaining = versions.filter((v) => v.id !== versionId);
    if (remaining.length === 0) {
      return {
        success: false,
        error: "You can't delete the only version of a file. Delete the whole file instead.",
      };
    }

    // Delete the DB row first; if RLS refuses it, deleteVersion throws and nothing else runs.
    await services.asset.deleteVersion(target.id);

    const existingActive = remaining.find((v) => v.isActiveVersion);
    const nextActive =
      existingActive ?? [...remaining].sort((a, b) => b.versionNumber - a.versionNumber)[0];

    if (!existingActive) {
      await services.asset.setActiveVersion(asset.id, nextActive.id);
    }

    // Avoid deleting a thumbnail if another remaining version still references it.
    const sharedThumbnail =
      Boolean(target.thumbnailUrl) && remaining.some((v) => v.thumbnailUrl === target.thumbnailUrl);
    const versionToClean = sharedThumbnail ? { ...target, thumbnailUrl: null } : target;

    try {
      await services.upload.deleteStoredFiles(asset, [versionToClean]);
    } catch (storageErr) {
      log.warn({ err: storageErr, assetId: asset.id, versionId: target.id }, "Version storage cleanup notice");
    }

    const deliveryIdToRevalidate = asset.deliveryId || options?.deliveryId;
    let shareToken: string | undefined;
    if (deliveryIdToRevalidate) {
      try {
        const delivery = await services.delivery.getDeliveryById(deliveryIdToRevalidate);
        shareToken = delivery?.shareToken;
      } catch {
        // Non-critical
      }
    }

    revalidateAssetPaths({
      workspaceSlug: options?.workspaceSlug,
      deliveryId: deliveryIdToRevalidate,
      shareToken,
    });

    return {
      success: true,
      deletedVersionId: target.id,
      activeVersionId: nextActive.id,
    };
  } catch (error: any) {
    log.error({ err: error, assetId, versionId }, "deleteAssetVersionAction error");
    return {
      success: false,
      error: normalizeActionError(error, "Failed to delete version."),
    };
  }
}
