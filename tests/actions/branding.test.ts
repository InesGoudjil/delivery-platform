import { beforeEach, describe, expect, it, vi } from "vitest";
import { updateBrandingAction } from "@/app/actions/portfolio";
import * as guards from "@/core/security/guards";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

const WS = "10000000-0000-4000-8000-00000000000a";
const PORTFOLIO = "20000000-0000-4000-8000-00000000000a";
const USER = "70000000-0000-4000-8000-0000000000a1";
const PHOTO = `public/workspaces/${WS}/branding/avatars/${USER}/1-profile-avatar.jpg`;
const DATA_URL = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD";

/**
 * The branding settings' save: logos and photos are uploaded to storage (confirmBrandingImageUploadAction)
 * and can only be removed here, so no image data is ever written to the workspace or the profile.
 */
describe("updateBrandingAction: logo and profile photo", () => {
  let services: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    services = {
      subscription: { isBrandingAllowed: vi.fn(async () => true), canDeliverWhatsApp: vi.fn(async () => true) },
      workspace: { updateWorkspaceBranding: vi.fn(async () => ({})) },
      profile: {
        getProfile: vi.fn(async () => ({ id: USER, avatarUrl: PHOTO })),
        updateProfile: vi.fn(async () => ({})),
      },
      upload: { deleteProfilePhoto: vi.fn(async () => true) },
      portfolio: { updatePortfolio: vi.fn(async () => ({ id: PORTFOLIO })), getPortfolioById: vi.fn() },
    };
    vi.spyOn(guards, "requireWorkspaceMember").mockResolvedValue({
      services,
      workspace: { id: WS, slug: "studio" },
      user: { id: USER },
      role: "admin",
    } as any);
  });

  it("refuses image data and outside URLs for the logo or the photo, saving nothing", async () => {
    for (const data of [{ logoUrl: DATA_URL }, { avatarUrl: DATA_URL }, { avatarUrl: "https://images.example/me.jpg" }]) {
      const result = await updateBrandingAction(WS, PORTFOLIO, { brandName: "Studio", ...data } as any);
      expect(result).toMatchObject({ success: false, error: expect.stringContaining("Upload logos and photos") });
    }
    expect(services.workspace.updateWorkspaceBranding).not.toHaveBeenCalled();
    expect(services.profile.updateProfile).not.toHaveBeenCalled();
  });

  it("removes the photo from the caller's profile and deletes it from storage", async () => {
    const result = await updateBrandingAction(WS, PORTFOLIO, { avatarUrl: null, slug: "studio" });

    expect(result).toMatchObject({ success: true });
    expect(services.profile.updateProfile).toHaveBeenCalledWith(USER, { avatarUrl: null });
    expect(services.upload.deleteProfilePhoto).toHaveBeenCalledWith(USER, PHOTO);
  });

  it("removes the logo from the workspace", async () => {
    expect(await updateBrandingAction(WS, PORTFOLIO, { logoUrl: null, slug: "studio" })).toMatchObject({ success: true });
    expect(services.workspace.updateWorkspaceBranding).toHaveBeenCalledWith(WS, { logoUrl: null });
  });

  it("saves the other settings without touching the logo or the photo", async () => {
    const result = await updateBrandingAction(WS, PORTFOLIO, { brandName: "Studio", accentColor: "#f5551d", bio: "Films." });

    expect(result).toMatchObject({ success: true });
    expect(services.workspace.updateWorkspaceBranding).toHaveBeenCalledWith(WS, { brandName: "Studio", accentColor: "#f5551d" });
    expect(services.profile.updateProfile).not.toHaveBeenCalled();
    expect(services.upload.deleteProfilePhoto).not.toHaveBeenCalled();
  });
});
