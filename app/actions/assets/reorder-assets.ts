"use server";

import { revalidatePath } from "next/cache";
import { normalizeActionError } from "../safe-action";
import { requireUser, requireWorkspaceMember } from "@/core/security/guards";
import { reorderDeliveryAssetsSchema, safeValidate } from "@/lib/validations";
import { revalidateAssetPaths } from "./helpers";

/**
 * Persists a custom asset order within a delivery.
 * Accepts either all delivery asset IDs or the loaded prefix (when paginated);
 * any remaining delivery assets keep their relative order strictly after the supplied IDs.
 */
export async function reorderDeliveryAssetsAction(
  deliveryId: string,
  assetIds: string[],
  workspaceSlug?: string
) {
  try {
    const validated = safeValidate(reorderDeliveryAssetsSchema, {
      deliveryId,
      assetIds,
      workspaceSlug,
    });
    if (!validated.success) {
      return { success: false, error: validated.error };
    }

    const { services } = await requireUser();

    const delivery = await services.delivery.getDeliveryById(validated.data.deliveryId);
    if (!delivery) {
      return { success: false, error: "Delivery not found." };
    }

    await requireWorkspaceMember(delivery.workspaceId, "editor");

    await services.asset.reorderAssets(
      { workspaceId: delivery.workspaceId, deliveryId: delivery.id },
      validated.data.assetIds
    );

    revalidateAssetPaths({
      deliveryId: delivery.id,
      workspaceSlug: validated.data.workspaceSlug,
    });
    if (delivery.shareToken) {
      revalidatePath(`/deliver/${delivery.shareToken}`);
    }
    revalidatePath("/deliver/[shareToken]", "page");

    return { success: true };
  } catch (error: unknown) {
    return { success: false, error: normalizeActionError(error, "Failed to reorder delivery assets.") };
  }
}
