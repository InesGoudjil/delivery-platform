import { z } from "zod";
import { hexColorSchema } from "./common";

export const updatePortfolioSchema = z.object({
  title: z.string().trim().min(1, "Title cannot be empty").max(255).optional(),
  bio: z.string().trim().max(3000, "Bio cannot exceed 3000 characters").nullable().optional(),
  coverAssetUrl: z.string().trim().nullable().optional(),
  socialLinks: z.record(z.string(), z.string().optional()).optional(),
  isPublished: z.boolean().optional(),
  appearance: z.any().optional(),
  experience: z.array(z.any()).optional(),
  whatsappNumber: z.string().trim().max(50).nullable().optional(),
  stats: z.any().optional(),
  layoutTemplate: z.string().optional(),
});

export type UpdatePortfolioInput = z.infer<typeof updatePortfolioSchema>;

/**
 * A new logo or profile photo is uploaded to storage and saved by confirmBrandingImageUploadAction
 * (app/actions/upload.ts), after the server has checked the image. Here they can only be removed
 * (null): no image data or outside URLs end up in workspaces.logo_url or user_profiles.avatar_url.
 */
const removeImageOnly = z.null("Upload logos and photos from the branding settings.");

export const updateBrandingSchema = z.object({
  brandName: z.string().trim().min(1, "Studio brand name cannot be empty").max(100).optional(),
  accentColor: hexColorSchema.optional(),
  logoUrl: removeImageOnly.optional(),
  avatarUrl: removeImageOnly.optional(),
  bio: z.string().trim().max(3000).nullable().optional(),
  coverAssetUrl: z.string().trim().nullable().optional(),
  heroCover: z.any().optional(),
  whatsappNumber: z.string().trim().max(50).nullable().optional(),
  experience: z.array(z.any()).optional(),
  stats: z.any().optional(),
  slug: z.string().trim().optional(),
});

export type UpdateBrandingInput = z.infer<typeof updateBrandingSchema>;

export const toggleFeaturedItemSchema = z.object({
  portfolioId: z.string().trim().min(1, "Portfolio ID is required"),
  itemId: z.string().trim().min(1, "Item ID is required"),
  itemType: z.enum(["project", "asset"]),
  isFeatured: z.boolean(),
});

export type ToggleFeaturedItemInput = z.infer<typeof toggleFeaturedItemSchema>;

export const reorderFeaturedItemsSchema = z.object({
  portfolioId: z.string().trim().min(1, "Portfolio ID is required"),
  itemIds: z.array(z.string().trim()),
});

export type ReorderFeaturedItemsInput = z.infer<typeof reorderFeaturedItemsSchema>;

export const reorderPortfolioItemsSchema = z.object({
  portfolioId: z.string().trim().min(1, "Portfolio ID is required"),
  kind: z.enum(["projects", "assets"]),
  itemIds: z.array(z.string().trim().min(1)).min(1, "At least one item ID is required").max(2000),
});

export type ReorderPortfolioItemsInput = z.infer<typeof reorderPortfolioItemsSchema>;
