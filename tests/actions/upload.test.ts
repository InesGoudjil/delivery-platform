import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import {
  requestAssetUploadAction,
  confirmUploadCompletedAction,
  discardUploadAction,
  requestDeliveryCoverUploadAction,
  confirmDeliveryCoverUploadAction,
  requestBrandingImageUploadAction,
  confirmBrandingImageUploadAction,
} from "@/app/actions/upload";
import { updateDeliveryAppearanceAction } from "@/app/actions/deliveries";
import { POST as streamWebhook } from "@/app/api/webhooks/cloudflare-stream/route";
import * as guards from "@/core/security/guards";
import * as serverModule from "@/core/server";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

const WS = "10000000-0000-4000-8000-00000000000a";
const ASSET = "40000000-0000-4000-8000-0000000000a1";
const VERSION = "50000000-0000-4000-8000-0000000000a1";
const UID = "0123456789abcdef0123456789abcdef";

describe("app/actions/upload", () => {
  let admin: any;
  let userServices: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    admin = {
      upload: {
        requestAssetUpload: vi.fn(async () => ({
          asset: { id: ASSET },
          assetVersion: { id: VERSION },
          directUpload: { uploadUrl: "https://r2.example/put", providerUid: "k", uploadType: "presigned_put" },
        })),
        discardUpload: vi.fn(async () => true),
        confirmUploadCompleted: vi.fn(async () => ({ id: VERSION, isActiveVersion: true })),
      },
    };
    userServices = {
      asset: {
        getVersionById: vi.fn(async () => ({ id: VERSION, assetId: ASSET })),
        getAssetById: vi.fn(async () => ({ id: ASSET, workspaceId: WS, deliveryId: null })),
      },
      delivery: { getDeliveryById: vi.fn() },
    };
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(admin);
    vi.spyOn(guards, "requireWorkspaceMember").mockResolvedValue({ workspace: { id: WS }, role: "editor" } as any);
    vi.spyOn(guards, "requireUser").mockResolvedValue({ user: { id: "user_1" }, services: userServices } as any);
  });

  const request = {
    workspaceId: WS,
    projectId: "",
    title: "Cut",
    filename: "cut.mp4",
    fileSizeBytes: 1024,
    contentType: "video/mp4",
    assetType: "video" as const,
    placement: "portfolio" as const,
  };

  it("checks the editor role, then lets the server decide the upload; client-chosen fields don't get through", async () => {
    const result = await requestAssetUploadAction({ ...request, metadata: { isPublic: "true", assetId: "x" }, isPublic: true } as any);

    expect(result.success).toBe(true);
    expect(guards.requireWorkspaceMember).toHaveBeenCalledWith(WS, "editor");
    const dto = admin.upload.requestAssetUpload.mock.calls[0][0];
    expect(dto).toMatchObject({ workspaceId: WS, placement: "portfolio", contentType: "video/mp4", fileSizeBytes: 1024 });
    expect(dto).not.toHaveProperty("metadata");
    expect(dto).not.toHaveProperty("isPublic");
  });

  it("passes the thumbnail size through and returns the second upload target", async () => {
    const thumbnailUpload = { uploadUrl: "https://r2.example/thumb", providerUid: "t", uploadType: "presigned_put", headers: {} };
    admin.upload.requestAssetUpload.mockResolvedValueOnce({
      asset: { id: ASSET },
      assetVersion: { id: VERSION },
      directUpload: { uploadUrl: "https://r2.example/put", providerUid: "k", uploadType: "presigned_put" },
      thumbnailUpload,
    });
    const photo = { ...request, filename: "still.jpg", contentType: "image/jpeg", assetType: "photo_gallery" as const, thumbnailSizeBytes: 150_000 };
    const result: any = await requestAssetUploadAction(photo);

    expect(result.thumbnailUpload).toEqual(thumbnailUpload);
    expect(admin.upload.requestAssetUpload.mock.calls[0][0]).toMatchObject({ thumbnailSizeBytes: 150_000 });
  });

  it("refuses a thumbnail over 5 MB or an empty one before doing anything", async () => {
    const photo = { ...request, filename: "still.jpg", contentType: "image/jpeg", assetType: "photo_gallery" as const };
    expect(await requestAssetUploadAction({ ...photo, thumbnailSizeBytes: 6 * 1024 * 1024 })).toMatchObject({ success: false });
    expect(await requestAssetUploadAction({ ...photo, thumbnailSizeBytes: 0 })).toMatchObject({ success: false });
    expect(admin.upload.requestAssetUpload).not.toHaveBeenCalled();
  });

  describe("discarding a failed upload", () => {
    it("is for editors of the file's own workspace", async () => {
      expect(await discardUploadAction({ assetVersionId: VERSION })).toEqual({ success: true, discarded: true });
      expect(guards.requireWorkspaceMember).toHaveBeenCalledWith(WS, "editor");
      expect(admin.upload.discardUpload).toHaveBeenCalledWith(VERSION);
    });

    it("does nothing for anyone else", async () => {
      vi.mocked(guards.requireWorkspaceMember).mockRejectedValueOnce(new Error("Forbidden"));
      expect((await discardUploadAction({ assetVersionId: VERSION })).success).toBe(false);
      vi.mocked(guards.requireUser).mockRejectedValueOnce(new Error("Unauthorized"));
      expect((await discardUploadAction({ assetVersionId: VERSION })).success).toBe(false);
      expect((await discardUploadAction({ assetVersionId: "x" })).success).toBe(false);
      expect(admin.upload.discardUpload).not.toHaveBeenCalled();
    });

    it("is done when there's nothing left, or nothing the caller may see", async () => {
      userServices.asset.getVersionById.mockResolvedValueOnce(null);
      expect(await discardUploadAction({ assetVersionId: VERSION })).toEqual({ success: true, discarded: false });
      expect(admin.upload.discardUpload).not.toHaveBeenCalled();
    });
  });

  it("does nothing for callers who aren't editors, or for invalid input", async () => {
    vi.mocked(guards.requireWorkspaceMember).mockRejectedValueOnce(new Error('Forbidden: Requires at least "editor" role permissions.'));
    expect(await requestAssetUploadAction(request)).toMatchObject({ success: false });

    expect(await requestAssetUploadAction({ ...request, assetId: "../../other" })).toMatchObject({ success: false });
    expect(await requestAssetUploadAction({ ...request, fileSizeBytes: 6 * 1024 ** 3 })).toMatchObject({ success: false });
    expect(admin.upload.requestAssetUpload).not.toHaveBeenCalled();
  });

  it("confirms with the version id only, after checking the editor role on the file's own workspace", async () => {
    const result = await confirmUploadCompletedAction({
      assetVersionId: VERSION,
      providerUid: "private/workspaces/10000000-0000-4000-8000-00000000000b/deliveries/x/secret.mp4",
      fileSizeBytes: 1,
    } as any);

    expect(result.success).toBe(true);
    expect(guards.requireWorkspaceMember).toHaveBeenCalledWith(WS, "editor");
    expect(admin.upload.confirmUploadCompleted).toHaveBeenCalledWith({ assetVersionId: VERSION });
  });

  it("doesn't confirm a version the caller can't see, or without the editor role", async () => {
    userServices.asset.getVersionById.mockResolvedValueOnce(null);
    expect(await confirmUploadCompletedAction({ assetVersionId: VERSION })).toMatchObject({ success: false });

    vi.mocked(guards.requireWorkspaceMember).mockRejectedValueOnce(new Error("Forbidden"));
    expect(await confirmUploadCompletedAction({ assetVersionId: VERSION })).toMatchObject({ success: false });

    expect(admin.upload.confirmUploadCompleted).not.toHaveBeenCalled();
  });
});

describe("app/actions/upload: delivery covers", () => {
  const DEL = "30000000-0000-4000-8000-00000000000a";
  const OTHER_WS = "10000000-0000-4000-8000-00000000000b";
  const COVER = `private/workspaces/${WS}/deliveries/${DEL}/cover/60000000-0000-4000-8000-0000000000c1/1-Banner.jpg`;
  const OLD_COVER = `private/workspaces/${WS}/deliveries/${DEL}/cover/60000000-0000-4000-8000-0000000000c0/1-Old.jpg`;
  const coverRequest = { deliveryId: DEL, filename: "Banner.jpg", fileSizeBytes: 2048, contentType: "image/jpeg" };

  let services: any;
  let delivery: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    delivery = { id: DEL, workspaceId: WS, shareToken: "tok", appearance: { cardSize: "L", coverThumbnailUrl: OLD_COVER } };
    services = {
      upload: {
        requestDeliveryCoverUpload: vi.fn(async () => ({
          directUpload: { uploadUrl: "https://r2.example/put", providerUid: COVER, uploadType: "presigned_put" },
          location: COVER,
        })),
        confirmDeliveryCoverUpload: vi.fn(async () => COVER),
        deleteDeliveryCover: vi.fn(async () => true),
      },
      delivery: { updateDelivery: vi.fn(async (_id: string, data: any) => ({ ...delivery, ...data })) },
      storage: { getSecurePlaybackUrl: vi.fn(async (key: string) => `https://r2.example/${key}?X-Amz-Signature=x`) },
      subscription: { isWatermarkAllowed: vi.fn(async () => true) },
    };
    vi.spyOn(guards, "requireDeliveryAccess").mockResolvedValue({
      services,
      delivery,
      workspace: { id: WS },
      role: "editor",
      user: { id: "user_1" },
    } as any);
  });

  it("checks the editor role on the delivery and uploads into the delivery's own workspace", async () => {
    const result = await requestDeliveryCoverUploadAction({ ...coverRequest, workspaceId: OTHER_WS, isPublic: true } as any);

    expect(result).toMatchObject({ success: true, location: COVER });
    expect(guards.requireDeliveryAccess).toHaveBeenCalledWith(DEL, "editor");
    expect(services.upload.requestDeliveryCoverUpload).toHaveBeenCalledWith({
      workspaceId: WS,
      deliveryId: DEL,
      filename: "Banner.jpg",
      fileSizeBytes: 2048,
      contentType: "image/jpeg",
    });
  });

  it("does nothing for callers who aren't editors, or for invalid input", async () => {
    vi.mocked(guards.requireDeliveryAccess).mockRejectedValueOnce(new Error("Forbidden"));
    expect(await requestDeliveryCoverUploadAction(coverRequest)).toMatchObject({ success: false });
    vi.mocked(guards.requireDeliveryAccess).mockRejectedValueOnce(new Error("Forbidden"));
    expect(await confirmDeliveryCoverUploadAction({ deliveryId: DEL, location: COVER })).toMatchObject({ success: false });

    expect(await requestDeliveryCoverUploadAction({ ...coverRequest, deliveryId: "del_1" })).toMatchObject({ success: false });
    expect(await requestDeliveryCoverUploadAction({ ...coverRequest, fileSizeBytes: 11 * 1024 * 1024 })).toMatchObject({
      success: false,
    });
    expect(await confirmDeliveryCoverUploadAction({ deliveryId: DEL, location: "  " })).toMatchObject({ success: false });

    expect(services.upload.requestDeliveryCoverUpload).not.toHaveBeenCalled();
    expect(services.upload.confirmDeliveryCoverUpload).not.toHaveBeenCalled();
    expect(services.delivery.updateDelivery).not.toHaveBeenCalled();
  });

  it("stores the checked cover, keeps the other settings, deletes the cover it replaces and returns a signed URL", async () => {
    const result = await confirmDeliveryCoverUploadAction({ deliveryId: DEL, location: COVER });

    expect(result).toEqual({ success: true, coverUrl: `https://r2.example/${COVER}?X-Amz-Signature=x` });
    expect(services.upload.confirmDeliveryCoverUpload).toHaveBeenCalledWith({ workspaceId: WS, deliveryId: DEL, location: COVER });
    expect(services.delivery.updateDelivery).toHaveBeenCalledWith(DEL, {
      appearance: { cardSize: "L", coverThumbnailUrl: COVER },
    });
    expect(services.upload.deleteDeliveryCover).toHaveBeenCalledWith(WS, DEL, OLD_COVER);
  });

  it("adds a cover to a delivery without appearance settings, leaving the others unset", async () => {
    delivery.appearance = null;
    expect(await confirmDeliveryCoverUploadAction({ deliveryId: DEL, location: COVER })).toMatchObject({ success: true });
    expect(services.delivery.updateDelivery).toHaveBeenCalledWith(DEL, { appearance: { coverThumbnailUrl: COVER } });
    expect(services.upload.deleteDeliveryCover).not.toHaveBeenCalled();
  });

  it("saves nothing when the uploaded cover is refused", async () => {
    services.upload.confirmDeliveryCoverUpload.mockRejectedValueOnce(new Error("This file isn't a valid image."));

    expect(await confirmDeliveryCoverUploadAction({ deliveryId: DEL, location: COVER })).toEqual({
      success: false,
      error: "This file isn't a valid image.",
    });
    expect(services.delivery.updateDelivery).not.toHaveBeenCalled();
    expect(services.upload.deleteDeliveryCover).not.toHaveBeenCalled();
  });

  it("doesn't let the appearance settings set a cover (no more data URLs in the delivery row)", async () => {
    const result = await updateDeliveryAppearanceAction(DEL, {
      cardSize: "S",
      coverThumbnailUrl: "data:image/jpeg;base64,/9j/4AAQ",
    });

    expect(result).toMatchObject({ success: true });
    expect(services.delivery.updateDelivery.mock.calls[0][1].appearance).toMatchObject({
      cardSize: "S",
      coverThumbnailUrl: OLD_COVER,
    });
  });
});

describe("app/actions/upload: logo and profile photo", () => {
  const USER = "70000000-0000-4000-8000-0000000000a1";
  const LOGO = `public/workspaces/${WS}/branding/logo/60000000-0000-4000-8000-0000000000d1/1-brand-logo.jpg`;
  const OLD_LOGO = `public/workspaces/${WS}/branding/logo/60000000-0000-4000-8000-0000000000d0/1-old-logo.jpg`;
  const PHOTO = `public/workspaces/${WS}/branding/avatars/${USER}/2-profile-avatar.jpg`;
  const OLD_PHOTO = `public/workspaces/${WS}/branding/avatars/${USER}/1-profile-avatar.jpg`;
  const imageRequest = { workspaceId: WS, filename: "brand-logo.jpg", fileSizeBytes: 2048, contentType: "image/jpeg" };

  let services: any;

  beforeEach(() => {
    vi.restoreAllMocks();
    services = {
      upload: {
        requestBrandingImageUpload: vi.fn(async () => ({
          directUpload: { uploadUrl: "https://r2.example/put", providerUid: LOGO, uploadType: "presigned_put" },
          location: LOGO,
        })),
        confirmBrandingImageUpload: vi.fn(async ({ kind }: any) => (kind === "logo" ? LOGO : PHOTO)),
        deleteProfilePhoto: vi.fn(async () => true),
      },
      subscription: { isBrandingAllowed: vi.fn(async () => true) },
      workspace: { updateWorkspaceBranding: vi.fn(async () => ({})) },
      profile: {
        getProfile: vi.fn(async () => ({ id: USER, avatarUrl: OLD_PHOTO })),
        updateProfile: vi.fn(async () => ({})),
      },
    };
    vi.spyOn(guards, "requireWorkspaceMember").mockResolvedValue({
      services,
      workspace: { id: WS, slug: "studio", logoUrl: OLD_LOGO },
      user: { id: USER },
      role: "admin",
    } as any);
  });

  it("lets any member upload their own photo, the signed-in member only; client-chosen ids don't get through", async () => {
    const result = await requestBrandingImageUploadAction({ ...imageRequest, kind: "avatar", userId: "someone-else", isPublic: false } as any);

    expect(result).toMatchObject({ success: true, location: LOGO });
    expect(guards.requireWorkspaceMember).toHaveBeenCalledWith(WS, "viewer");
    expect(services.upload.requestBrandingImageUpload).toHaveBeenCalledWith({
      workspaceId: WS,
      userId: USER,
      kind: "avatar",
      filename: "brand-logo.jpg",
      fileSizeBytes: 2048,
      contentType: "image/jpeg",
    });
    // A profile photo doesn't need the branding plan.
    expect(services.subscription.isBrandingAllowed).not.toHaveBeenCalled();
  });

  it("keeps the logo for admins", async () => {
    await requestBrandingImageUploadAction({ ...imageRequest, kind: "logo" });
    await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "logo", location: LOGO });
    expect(vi.mocked(guards.requireWorkspaceMember).mock.calls).toEqual([
      [WS, "admin"],
      [WS, "admin"],
    ]);
  });

  it("refuses a logo on a plan without custom branding, before anything is uploaded or saved", async () => {
    services.subscription.isBrandingAllowed.mockResolvedValue(false);

    expect(await requestBrandingImageUploadAction({ ...imageRequest, kind: "logo" })).toMatchObject({
      success: false,
      error: expect.stringContaining("Pro and Studio plans"),
    });
    expect(await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "logo", location: LOGO })).toMatchObject({ success: false });

    expect(services.upload.requestBrandingImageUpload).not.toHaveBeenCalled();
    expect(services.upload.confirmBrandingImageUpload).not.toHaveBeenCalled();
    expect(services.workspace.updateWorkspaceBranding).not.toHaveBeenCalled();
  });

  it("does nothing for callers who aren't admins, or for invalid input", async () => {
    vi.mocked(guards.requireWorkspaceMember).mockRejectedValueOnce(new Error('Forbidden: Requires at least "admin" role permissions.'));
    expect(await requestBrandingImageUploadAction({ ...imageRequest, kind: "logo" })).toMatchObject({ success: false });
    vi.mocked(guards.requireWorkspaceMember).mockRejectedValueOnce(new Error("Forbidden"));
    expect(await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "avatar", location: PHOTO })).toMatchObject({ success: false });

    expect(await requestBrandingImageUploadAction({ ...imageRequest, kind: "cover" } as any)).toMatchObject({ success: false });
    expect(await requestBrandingImageUploadAction({ ...imageRequest, kind: "logo", workspaceId: "studio" })).toMatchObject({ success: false });
    expect(await requestBrandingImageUploadAction({ ...imageRequest, kind: "logo", fileSizeBytes: 6 * 1024 * 1024 })).toMatchObject({
      success: false,
    });
    expect(await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "logo", location: "" })).toMatchObject({ success: false });

    expect(services.upload.requestBrandingImageUpload).not.toHaveBeenCalled();
    expect(services.upload.confirmBrandingImageUpload).not.toHaveBeenCalled();
    expect(services.workspace.updateWorkspaceBranding).not.toHaveBeenCalled();
    expect(services.profile.updateProfile).not.toHaveBeenCalled();
  });

  it("saves the checked logo on the workspace and keeps the old one (emails already sent show it)", async () => {
    const result = await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "logo", location: LOGO });

    expect(result).toEqual({ success: true, value: LOGO, url: `/api/media/${LOGO}` });
    expect(services.upload.confirmBrandingImageUpload).toHaveBeenCalledWith({ workspaceId: WS, userId: USER, kind: "logo", location: LOGO });
    expect(services.workspace.updateWorkspaceBranding).toHaveBeenCalledWith(WS, { logoUrl: LOGO });
    expect(services.profile.updateProfile).not.toHaveBeenCalled();
    expect(services.upload.deleteProfilePhoto).not.toHaveBeenCalled();
  });

  it("saves the checked photo on the caller's own profile and deletes the photo it replaces", async () => {
    const result = await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "avatar", location: PHOTO });

    expect(result).toMatchObject({ success: true, value: PHOTO });
    expect(services.profile.updateProfile).toHaveBeenCalledWith(USER, { avatarUrl: PHOTO });
    expect(services.upload.deleteProfilePhoto).toHaveBeenCalledWith(USER, OLD_PHOTO);
    expect(services.workspace.updateWorkspaceBranding).not.toHaveBeenCalled();
  });

  it("saves nothing when the uploaded image is refused", async () => {
    services.upload.confirmBrandingImageUpload.mockRejectedValueOnce(new Error("This file isn't a valid image."));

    expect(await confirmBrandingImageUploadAction({ workspaceId: WS, kind: "avatar", location: PHOTO })).toEqual({
      success: false,
      error: "This file isn't a valid image.",
    });
    expect(services.profile.updateProfile).not.toHaveBeenCalled();
    expect(services.upload.deleteProfilePhoto).not.toHaveBeenCalled();
  });
});

describe("Cloudflare Stream webhook route", () => {
  const post = (body: unknown) =>
    streamWebhook(
      new NextRequest("http://localhost/api/webhooks/cloudflare-stream", {
        method: "POST",
        body: JSON.stringify(body),
        headers: { "webhook-signature": "time=1,sig1=00" },
      })
    );

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("refuses requests it can't verify, without touching any version", async () => {
    for (const storage of [{ verifyWebhookSignature: () => false }, {}]) {
      const handleTranscodeWebhook = vi.fn();
      vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue({
        storage,
        upload: { handleTranscodeWebhook },
      } as any);
      const response = await post({ uid: UID, meta: { assetVersionId: VERSION } });
      expect(response.status).toBe(401);
      expect(handleTranscodeWebhook).not.toHaveBeenCalled();
    }
  });

  it("hands a signed payload to the upload service running with the service role", async () => {
    const verifyWebhookSignature = vi.fn(() => true);
    const handleTranscodeWebhook = vi.fn(async () => ({ updated: 1 }));
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue({
      storage: { verifyWebhookSignature },
      upload: { handleTranscodeWebhook },
    } as any);

    const response = await post({ uid: UID, readyToStream: true });
    expect(response.status).toBe(200);
    expect(verifyWebhookSignature).toHaveBeenCalledWith(
      JSON.stringify({ uid: UID, readyToStream: true }),
      expect.objectContaining({ "webhook-signature": "time=1,sig1=00" })
    );
    expect(handleTranscodeWebhook).toHaveBeenCalledWith({ uid: UID, readyToStream: true });
  });
});
