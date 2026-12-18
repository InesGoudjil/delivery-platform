"use server";

import { revalidatePath } from "next/cache";
import { getServerServices } from "@/core/server";
import { requireWorkspaceMember } from "@/core/security/guards";
import {
  createTeamWorkspaceSchema,
  safeValidate,
} from "@/lib/validations";

export interface WorkspaceActionResult<T = any> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface WorkspaceData {
  id: string;
  brandName: string;
  slug: string;
  logoUrl?: string | null;
  accentColor?: string | null;
  ownerId?: string;
  storageUsedBytes?: number;
}

/**
 * Checks whether the current user is allowed to create another workspace.
 * Requires owning a workspace on an active plan with team seats (70mm, Enterprise).
 */
export async function checkTeamWorkspaceEligibilityAction(): Promise<WorkspaceActionResult<{
  eligible: boolean;
  blocker?: "plan" | "limit";
  reason?: string;
}>> {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) {
      return { success: false, error: "Please log in to continue." };
    }

    const eligibility = await services.workspace.checkTeamWorkspaceEligibility(user.id);
    return { success: true, data: eligibility };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to check workspace eligibility." };
  }
}

/**
 * Creates another workspace, on the free plan.
 * Gated by checking that the user possesses a subscription with team seats (Studio plan).
 */
export async function createTeamWorkspaceAction(formData: FormData): Promise<WorkspaceActionResult<{ slug: string }>> {
  try {
    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) {
      return { success: false, error: "Please log in to create a workspace." };
    }

    const rawInput = {
      brandName: formData.get("brandName"),
      slug: formData.get("slug") || undefined,
      accentColor: formData.get("accentColor") || undefined,
      defaultLanguage: formData.get("defaultLanguage") || undefined,
    };

    const validated = safeValidate(createTeamWorkspaceSchema, rawInput);
    if (!validated.success) {
      return { success: false, error: validated.error };
    }

    const { brandName, slug: rawSlug, accentColor, defaultLanguage } = validated.data;

    // Verify subscription eligibility
    const eligibility = await services.workspace.checkTeamWorkspaceEligibility(user.id);
    if (!eligibility.eligible) {
      return {
        success: false,
        error: eligibility.reason || "Creating another workspace requires a subscription with team seats. Please upgrade your plan.",
      };
    }

    // Create team workspace via service
    const newWorkspace = await services.workspace.createTeamWorkspace(
      user.id,
      brandName,
      rawSlug,
      accentColor,
      defaultLanguage
    );

    revalidatePath("/", "layout");
    revalidatePath("/new-workspace");
    revalidatePath(`/${newWorkspace.slug}`);

    return { success: true, data: { slug: newWorkspace.slug } };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to create the workspace." };
  }
}

/**
 * Retrieves workspace details (name, slug, logo, accent, storage)
 * for SWR hydration, live caching, and multi-component synchronization.
 */
export async function getWorkspaceDataAction(
  slug: string
): Promise<WorkspaceActionResult<WorkspaceData>> {
  try {
    if (!slug?.trim()) {
      return { success: false, error: "Workspace slug is required." };
    }

    const services = await getServerServices();
    const user = await services.auth.getCurrentUser();
    if (!user) {
      return { success: false, error: "Unauthorized: Please log in." };
    }

    const workspace = await services.workspace.getWorkspaceBySlug(slug.trim());
    if (!workspace) {
      return { success: false, error: "Workspace not found." };
    }

    const isOwner = workspace.ownerId === user.id;
    const isMember = await services.member.isMember(workspace.id, user.id);
    if (!isOwner && !isMember) {
      return { success: false, error: "Permission denied: Not a member of this workspace." };
    }

    return {
      success: true,
      data: {
        id: workspace.id,
        brandName: workspace.brandName,
        slug: workspace.slug,
        logoUrl: workspace.logoUrl,
        accentColor: workspace.accentColor,
        ownerId: workspace.ownerId,
        storageUsedBytes: workspace.storageUsedBytes,
      },
    };
  } catch (err: any) {
    return { success: false, error: err.message || "Failed to load workspace data." };
  }
}

/** How long after signing in someone may delete a workspace. */
const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

/**
 * Deletes a workspace: its subscriptions are cancelled, it's hidden at once, and erased after 30
 * days. Only the owner in owner_id, recently signed in, who typed its name.
 */
export async function deleteWorkspaceAction(
  workspaceId: string,
  typedName: string
): Promise<{ success: true } | { success: false; error: string; signInAgain?: boolean }> {
  try {
    const { services, user, workspace } = await requireWorkspaceMember(String(workspaceId ?? ""), "owner");
    if (workspace.ownerId !== user.id) {
      return { success: false, error: "Only the person who owns this workspace can delete it." };
    }
    if (String(typedName ?? "").trim() !== workspace.brandName.trim()) {
      return { success: false, error: "The name doesn't match." };
    }
    const signedInAt = Date.parse(user.last_sign_in_at ?? "");
    if (!(Date.now() - signedInAt <= RECENT_SIGN_IN_MS)) {
      return { success: false, error: "For your security, sign in again, then delete the workspace.", signInAgain: true };
    }
    await services.workspaceDeletion.request(workspace.id, user.id);
    revalidatePath("/", "layout");
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err.message || "The workspace could not be deleted." };
  }
}
