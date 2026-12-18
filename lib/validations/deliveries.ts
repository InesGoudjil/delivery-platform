import { z } from "zod";
import { emailSchema } from "./common";
import { MAX_PASSCODE_LENGTH, MIN_PASSCODE_LENGTH, passcodeProblem } from "@/lib/security/passphrase";
import type { DeliveryStatus } from "@/core/entities/delivery";

export const deliveryStatusSchema = z.enum(["draft", "in_review", "approved", "archived"]);

export const verifyDeliveryPasscodeSchema = z.object({
  shareToken: z.string().trim().min(1, "Share token is required").max(128),
  passcode: z.string().max(MAX_PASSCODE_LENGTH).default(""),
});

export type VerifyDeliveryPasscodeInput = z.infer<typeof verifyDeliveryPasscodeSchema>;

export const createDeliverySchema = z.object({
  workspaceId: z.string().trim().min(1, "Workspace ID is required"),
  title: z
    .string()
    .trim()
    .min(1, "Delivery project title is required")
    .max(255, "Title cannot exceed 255 characters")
    .default("Untitled Delivery"),
  description: z.string().trim().max(5000).optional(),
  clientNameOrId: z.string().trim().max(255).optional(),
  clientEmail: z.string().trim().email("Invalid email address").optional().or(z.literal("")).nullable(),
  clientPhone: z.string().trim().max(50, "Phone number is too long").optional().or(z.literal("")).nullable(),
});

export type CreateDeliveryInput = z.infer<typeof createDeliverySchema>;

export const updateDeliveryDetailsSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(255).optional(),
  description: z.string().trim().max(5000).optional(),
  clientName: z.string().trim().max(255).optional(),
  clientEmail: z.string().trim().email("Invalid email address").optional().or(z.literal("")).nullable(),
  clientPhone: z.string().trim().max(50, "Phone number is too long").optional().or(z.literal("")).nullable(),
  status: deliveryStatusSchema.optional(),
  location: z.string().trim().max(255).optional(),
  deliveryDate: z.string().trim().max(100).optional(),
});

export type UpdateDeliveryDetailsInput = z.infer<typeof updateDeliveryDetailsSchema>;

export const deliveryAppearanceSchema = z
  .object({
    cardSize: z.enum(["S", "M", "L"]).optional(),
    aspectRatioSetting: z.string().optional(),
    thumbnailScale: z.string().optional(),
    showCardInfo: z.boolean().optional(),
    watermarkMedia: z.boolean().optional(),
    coverThumbnailUrl: z.string().nullable().optional(),
  })
  .passthrough();

export type DeliveryAppearanceInput = z.infer<typeof deliveryAppearanceSchema>;

export const updateDeliverySecuritySchema = z.object({
  // "" or null removes the passcode; anything else must pass the length rule.
  passphrase: z
    .string()
    .trim()
    .refine((value) => value.length === 0 || passcodeProblem(value) === null, {
      message: `Passcodes need ${MIN_PASSCODE_LENGTH} to ${MAX_PASSCODE_LENGTH} characters.`,
    })
    .nullable()
    .optional(),
  isDownloadAllowed: z.boolean().optional(),
  isCommentAllowed: z.boolean().optional(),
  notifyOnDownload: z.boolean().optional(),
  expiresAt: z.string().nullable().optional(),
});

export type UpdateDeliverySecurityInput = z.infer<typeof updateDeliverySecuritySchema>;

export const sendDeliveryEmailSchema = z.object({
  deliveryId: z.string().trim().min(1, "Delivery ID is required"),
  recipientEmail: emailSchema,
  customMessage: z.string().trim().max(3000).optional(),
});

export type SendDeliveryEmailInput = z.infer<typeof sendDeliveryEmailSchema>;

export const loadMoreDeliveryAssetsSchema = z
  .object({
    deliveryId: z.string().optional(),
    shareToken: z.string().optional(),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(24),
    filter: z.enum(["ALL", "VIDEOS", "PHOTOS"]).default("ALL"),
  })
  .refine((data) => Boolean(data.deliveryId || data.shareToken), {
    message: "Either deliveryId or shareToken is required",
  });

export type LoadMoreDeliveryAssetsInput = z.infer<typeof loadMoreDeliveryAssetsSchema>;

/** The client room's next page of files (lib/client-room/content.ts ROOM_PAGE_SIZE per page). */
export const loadMoreRoomAssetsSchema = z.object({
  shareToken: z.string().min(1).max(200),
  page: z.coerce.number().int().min(1).max(10_000),
  filter: z.enum(["ALL", "VIDEOS", "PHOTOS"]).default("ALL"),
});

export type LoadMoreRoomAssetsInput = z.infer<typeof loadMoreRoomAssetsSchema>;

export const getDeliveryDownloadManifestSchema = z
  .object({
    deliveryId: z.string().optional(),
    shareToken: z.string().optional(),
  })
  .refine((data) => Boolean(data.deliveryId || data.shareToken), {
    message: "Either deliveryId or shareToken is required",
  });

export type GetDeliveryDownloadManifestInput = z.infer<typeof getDeliveryDownloadManifestSchema>;

export const recordClientDownloadSchema = z.object({
  shareToken: z.string().trim().min(1, "Share token is required").max(128),
  assetId: z.string().trim().uuid().optional(),
  downloadedCount: z.number().int().nonnegative().max(10000).optional(),
});

export type RecordClientDownloadInput = z.infer<typeof recordClientDownloadSchema>;
