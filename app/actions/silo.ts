"use server";

import { revalidatePath } from "next/cache";
import { requireDeliveryAccess, requireWorkspaceMember } from "@/core/security/guards";
import { SILO_UNAVAILABLE_MESSAGE } from "@/core/providers/storage/silo-glacier.provider";
import { env } from "@/lib/env";
import { createScopedLogger } from "@/lib/logger";
import { normalizeActionError } from "./safe-action";

const log = createScopedLogger({ actionGroup: "silo" });
const PLAN_ERROR = "The Silo isn't available on your plan.";

function refresh() {
  revalidatePath("/[workspaceSlug]/deliveries/[projectId]", "page");
  revalidatePath("/[workspaceSlug]/deliveries", "page");
  revalidatePath("/[workspaceSlug]/storage", "page");
  revalidatePath("/[workspaceSlug]/storage/silo", "page");
}

/** What archiving this delivery would move and what stands in the way. Workspace admins. */
export async function checkSiloArchiveAction(deliveryId: string) {
  if (!env.isSiloEnabled) return { success: false as const, error: SILO_UNAVAILABLE_MESSAGE };
  try {
    const { services, delivery } = await requireDeliveryAccess(deliveryId, "admin");
    if (!(await services.subscription.isSiloArchiveAllowed(delivery.workspaceId))) {
      return { success: false as const, error: PLAN_ERROR };
    }
    const [check, usage] = await Promise.all([
      services.silo.precheck(delivery.id),
      services.silo.usage(delivery.workspaceId),
    ]);
    return { success: true as const, ...check, freeBytes: Math.max(0, usage.capacityBytes - usage.usedBytes - usage.reservedBytes) };
  } catch (err: unknown) {
    log.error({ err, deliveryId }, "checkSiloArchiveAction error");
    return { success: false as const, error: normalizeActionError(err, "Couldn't check this project.") };
  }
}

/** Starts archiving. The scheduler moves the files; nothing is deleted until all are verified. Workspace admins. */
export async function archiveDeliveryAction(deliveryId: string) {
  if (!env.isSiloEnabled) return { success: false, error: SILO_UNAVAILABLE_MESSAGE };
  try {
    const { services, delivery, user } = await requireDeliveryAccess(deliveryId, "admin");
    if (!(await services.subscription.isSiloArchiveAllowed(delivery.workspaceId))) {
      return { success: false, error: PLAN_ERROR };
    }
    const result = await services.silo.requestArchive(delivery.id, user?.id ?? null);
    if ("error" in result) return { success: false, error: result.error };
    refresh();
    return { success: true };
  } catch (err: unknown) {
    log.error({ err, deliveryId }, "archiveDeliveryAction error");
    return { success: false, error: normalizeActionError(err, "Couldn't start the archive.") };
  }
}

/**
 * What restoring would use of the yearly allowance. Workspace admins, on any plan: a downgrade must
 * never trap what's archived.
 */
export async function checkSiloRestoreAction(deliveryId: string) {
  if (!env.isSiloEnabled) return { success: false as const, error: SILO_UNAVAILABLE_MESSAGE };
  try {
    const { services, delivery } = await requireDeliveryAccess(deliveryId, "admin");
    const [usage, list] = await Promise.all([
      services.silo.usage(delivery.workspaceId),
      services.silo.list(delivery.workspaceId),
    ]);
    return {
      success: true as const,
      bytes: Number(list.find((item) => item.delivery_id === delivery.id)?.bytes ?? 0),
      leftBytes: Math.max(0, usage.allowanceBytes - usage.restoredBytes),
    };
  } catch (err: unknown) {
    return { success: false as const, error: normalizeActionError(err, "Couldn't check this project.") };
  }
}

export async function restoreDeliveryFromSiloAction(deliveryId: string) {
  if (!env.isSiloEnabled) return { success: false, error: SILO_UNAVAILABLE_MESSAGE };
  try {
    const { services, delivery, user } = await requireDeliveryAccess(deliveryId, "admin");
    const { limits } = await services.subscription.getEntitlements(delivery.workspaceId);
    const result = await services.silo.requestRestore(delivery.id, user?.id ?? null, limits.storageBytesMax);
    if ("error" in result) return { success: false, error: result.error };
    refresh();
    return { success: true };
  } catch (err: unknown) {
    log.error({ err, deliveryId }, "restoreDeliveryFromSiloAction error");
    return { success: false, error: normalizeActionError(err, "Couldn't start the restore.") };
  }
}

/** Deletes an archived delivery and its Glacier copies for good. Its title has to be typed. Workspace admins. */
export async function deleteArchivedDeliveryAction(deliveryId: string, typedTitle: string) {
  if (!env.isSiloEnabled) return { success: false, error: SILO_UNAVAILABLE_MESSAGE };
  try {
    const { services, delivery, user } = await requireDeliveryAccess(deliveryId, "admin");
    if (String(typedTitle ?? "").trim() !== delivery.title.trim()) {
      return { success: false, error: "Type the project's name exactly to delete it." };
    }
    if (!(await services.silo.deleteArchived(delivery.id, user?.id ?? null))) {
      return { success: false, error: "This project can't be deleted right now." };
    }
    log.info({ deliveryId, workspaceId: delivery.workspaceId }, "Archived delivery deleted for good");
    refresh();
    return { success: true };
  } catch (err: unknown) {
    log.error({ err, deliveryId }, "deleteArchivedDeliveryAction error");
    return { success: false, error: normalizeActionError(err, "Couldn't delete this project.") };
  }
}

/**
 * Cancels the paid Silo add-on, or keeps it after all. Owners, on any plan and even when The Silo
 * isn't sold any more: nobody may be kept paying.
 */
export async function setSiloCancellationAction(workspaceId: string, cancel: boolean) {
  if (!env.isSiloEnabled) return { success: false as const, error: SILO_UNAVAILABLE_MESSAGE };
  try {
    const { services, user } = await requireWorkspaceMember(workspaceId, "owner");
    const { paid } = await services.silo.billing(workspaceId);
    if (!paid || !user) return { success: false as const, error: "You don't pay for Silo storage." };
    const { endsAt } = await services.stripe.setSiloCancellation({
      workspaceId, userId: user.id, subscriptionId: paid.subscriptionId, cancel: cancel === true,
    });
    log.info({ workspaceId, cancel: cancel === true }, "Silo add-on cancellation changed");
    refresh();
    return { success: true as const, endsAt };
  } catch (err: unknown) {
    log.error({ err, workspaceId }, "setSiloCancellationAction error");
    return { success: false as const, error: normalizeActionError(err, "Couldn't change your Silo storage.") };
  }
}

/** Whether a project is in The Silo now, for pages that follow its way in or out. Any member. */
export async function getSiloStateAction(deliveryId: string) {
  try {
    const { delivery } = await requireDeliveryAccess(deliveryId, "viewer");
    return { success: true as const, siloStatus: delivery.siloStatus ?? null };
  } catch (err: unknown) {
    return { success: false as const, error: normalizeActionError(err, "Couldn't check this project.") };
  }
}
