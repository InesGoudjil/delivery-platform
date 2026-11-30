import { z } from "zod";

export const stripeCheckoutSchema = z.object({
  workspaceId: z.string().trim().min(1, "workspaceId is required"),
  workspaceSlug: z.string().trim().optional(),
  planId: z.string().trim().optional(),
  type: z.enum(["subscription", "storage_addon", "silo"]).default("subscription"),
  /** Silo storage in TB, as the new total. */
  tb: z.number().int().min(1).max(50).optional(),
  /** The user confirmed switching the subscription the workspace already pays for. */
  confirmed: z.boolean().optional(),
});

export type StripeCheckoutInput = z.infer<typeof stripeCheckoutSchema>;

export const stripePortalSchema = z.object({
  workspaceId: z.string().trim().min(1, "workspaceId is required"),
  workspaceSlug: z.string().trim().optional(),
});

export type StripePortalInput = z.infer<typeof stripePortalSchema>;
