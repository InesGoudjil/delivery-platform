import { describe, expect, it } from "vitest";
import {
  isDeliveryCoverKey,
  isProfilePhotoKey,
  isR2KeyInWorkspace,
  isWorkspaceLogoKey,
  parseStoredMedia,
  r2KeyWorkspaceId,
  streamUidOf,
} from "@/lib/storage/keys";

const WS = "2f1a3dfe-1111-4222-8333-444455556666";
const OTHER = "9b9b9b9b-1111-4222-8333-444455556666";
const DEL = "3c3c3c3c-1111-4222-8333-444455556666";
const UID = "0123456789abcdef0123456789abcdef";

describe("parseStoredMedia", () => {
  it("reads private and public R2 keys, with their workspace and delivery", () => {
    expect(parseStoredMedia(`private/workspaces/${WS}/deliveries/${DEL}/assets/a/v1/1-cut.mp4`)).toEqual({
      kind: "r2",
      key: `private/workspaces/${WS}/deliveries/${DEL}/assets/a/v1/1-cut.mp4`,
      visibility: "private",
      workspaceId: WS,
      deliveryId: DEL,
    });
    expect(parseStoredMedia(`public/workspaces/${WS}/portfolio/covers/1-x.jpg`)).toMatchObject({
      kind: "r2",
      visibility: "public",
      workspaceId: WS,
      deliveryId: null,
    });
  });

  it("treats legacy keys under a delivery as private", () => {
    expect(parseStoredMedia(`workspaces/${WS}/deliveries/${DEL}/raw/1-x.mov`)).toMatchObject({ visibility: "private" });
    expect(parseStoredMedia(`workspaces/${WS}/branding/logo.png`)).toMatchObject({ visibility: "public" });
  });

  it("finds keys inside /api/media paths, public-bucket URLs and presigned URLs", () => {
    const key = `private/workspaces/${WS}/deliveries/${DEL}/raw/1-x.mov`;
    expect(parseStoredMedia(`/api/media/${key}?download=true`)).toMatchObject({ kind: "r2", key });
    expect(parseStoredMedia(`https://acct.r2.cloudflarestorage.com/bucket/${key}?X-Amz-Signature=abc`)).toMatchObject({
      kind: "r2",
      key,
    });
    expect(parseStoredMedia(`https://media.example.com/public/workspaces/${WS}/portfolio/a.jpg`)).toMatchObject({
      kind: "r2",
      workspaceId: WS,
    });
  });

  it("reads Cloudflare Stream UIDs and URLs", () => {
    expect(parseStoredMedia(UID)).toEqual({ kind: "stream", uid: UID });
    expect(parseStoredMedia(`/api/media/${UID}`)).toEqual({ kind: "stream", uid: UID });
    expect(streamUidOf(`https://videodelivery.net/${UID}/manifest/video.m3u8`)).toBe(UID);
    expect(streamUidOf(`https://customer-abc.cloudflarestream.com/${UID}/thumbnails/thumbnail.jpg`)).toBe(UID);
    expect(streamUidOf(`https://evil.example/${UID}/manifest/video.m3u8`)).toBeNull();
  });

  it("refuses keys that try to step outside their prefix", () => {
    expect(parseStoredMedia(`private/workspaces/${WS}/../${OTHER}/deliveries/x/a.mp4`)).toMatchObject({ kind: "other" });
    expect(parseStoredMedia(`private/workspaces/${WS}//a.mp4`)).toMatchObject({ kind: "other" });
    expect(parseStoredMedia(`private/workspaces/${WS}/%2e%2e/${OTHER}/a.mp4`)).toMatchObject({ kind: "other" });
  });

  it("returns null for empty values and 'other' for anything unrecognised", () => {
    expect(parseStoredMedia("")).toBeNull();
    expect(parseStoredMedia(null)).toBeNull();
    expect(parseStoredMedia("/images/demo.webp")).toEqual({ kind: "other", value: "/images/demo.webp" });
  });
});

describe("workspace ownership", () => {
  it("matches only keys under the workspace's own prefix", () => {
    const key = `private/workspaces/${WS}/deliveries/${DEL}/raw/1-x.mov`;
    expect(isR2KeyInWorkspace(key, WS)).toBe(true);
    expect(isR2KeyInWorkspace(key, WS.toUpperCase())).toBe(true);
    expect(isR2KeyInWorkspace(key, OTHER)).toBe(false);
    expect(isR2KeyInWorkspace(UID, WS)).toBe(false);
    expect(isR2KeyInWorkspace(`private/workspaces/not-a-uuid/x.mp4`, WS)).toBe(false);
    expect(isR2KeyInWorkspace(key, null)).toBe(false);
    expect(r2KeyWorkspaceId(key)).toBe(WS);
  });
});

describe("delivery covers", () => {
  const cover = `private/workspaces/${WS}/deliveries/${DEL}/cover/c1/1-banner.jpg`;

  it("matches private objects under the delivery's own cover prefix, also inside URLs", () => {
    expect(isDeliveryCoverKey(cover, WS, DEL)).toBe(true);
    expect(isDeliveryCoverKey(cover, WS.toUpperCase(), DEL.toUpperCase())).toBe(true);
    expect(isDeliveryCoverKey(`/api/media/${cover}`, WS, DEL)).toBe(true);
    expect(isDeliveryCoverKey(`https://account.r2.cloudflarestorage.com/media-private/${cover}?X-Amz-Signature=x`, WS, DEL)).toBe(true);
  });

  it("refuses other workspaces and deliveries, the delivery's files, public keys and path tricks", () => {
    expect(isDeliveryCoverKey(cover, OTHER, DEL)).toBe(false);
    expect(isDeliveryCoverKey(cover, WS, OTHER)).toBe(false);
    expect(isDeliveryCoverKey(`private/workspaces/${WS}/deliveries/${DEL}/assets/a/v1/1-still.jpg`, WS, DEL)).toBe(false);
    expect(isDeliveryCoverKey(`public/workspaces/${WS}/deliveries/${DEL}/cover/c1/1-banner.jpg`, WS, DEL)).toBe(false);
    expect(isDeliveryCoverKey(`private/workspaces/${WS}/deliveries/${DEL}/cover/`, WS, DEL)).toBe(false);
    expect(isDeliveryCoverKey(`private/workspaces/${WS}/deliveries/${DEL}/cover/../assets/a/v1/1-x.jpg`, WS, DEL)).toBe(false);
    expect(isDeliveryCoverKey("data:image/jpeg;base64,/9j/4AAQ", WS, DEL)).toBe(false);
    expect(isDeliveryCoverKey("https://images.example/cover.jpg", WS, DEL)).toBe(false);
    expect(isDeliveryCoverKey(cover, null, DEL)).toBe(false);
    expect(isDeliveryCoverKey(cover, WS, "del_1")).toBe(false);
  });
});

describe("branding images", () => {
  const USER = "5e5e5e5e-1111-4222-8333-444455556666";
  const OTHER_USER = "6f6f6f6f-1111-4222-8333-444455556666";
  const logo = `public/workspaces/${WS}/branding/logo/7a7a7a7a-1111-4222-8333-444455556666/1700000000000-logo.jpg`;
  const photo = `public/workspaces/${WS}/branding/avatars/${USER}/1700000000000-portrait.jpg`;

  it("matches the workspace's logos, as keys or inside public URLs", () => {
    expect(isWorkspaceLogoKey(logo, WS)).toBe(true);
    expect(isWorkspaceLogoKey(logo, WS.toUpperCase())).toBe(true);
    expect(isWorkspaceLogoKey(`https://pub-abc.r2.dev/${logo}`, WS)).toBe(true);
    expect(isWorkspaceLogoKey(`/api/media/${logo}`, WS)).toBe(true);
  });

  it("refuses another workspace's logo, photos, private objects, data URLs and path tricks", () => {
    expect(isWorkspaceLogoKey(logo, OTHER)).toBe(false);
    expect(isWorkspaceLogoKey(photo, WS)).toBe(false);
    expect(isWorkspaceLogoKey(`private/workspaces/${WS}/branding/logo/x/1-logo.jpg`, WS)).toBe(false);
    expect(isWorkspaceLogoKey(`public/workspaces/${WS}/branding/logo/`, WS)).toBe(false);
    expect(isWorkspaceLogoKey(`public/workspaces/${WS}/branding/logo/../avatars/${USER}/1-x.jpg`, WS)).toBe(false);
    expect(isWorkspaceLogoKey(`public/workspaces/${WS}/branding/7a7a7a7a-1111-4222-8333-444455556666/1-logo.jpg`, WS)).toBe(false);
    expect(isWorkspaceLogoKey("data:image/jpeg;base64,/9j/4AAQ", WS)).toBe(false);
    expect(isWorkspaceLogoKey("https://images.example/logo.png", WS)).toBe(false);
    expect(isWorkspaceLogoKey(logo, null)).toBe(false);
  });

  it("matches a member's own photos from any workspace, or from the one given", () => {
    expect(isProfilePhotoKey(photo, USER)).toBe(true);
    expect(isProfilePhotoKey(photo, USER.toUpperCase(), WS)).toBe(true);
    expect(isProfilePhotoKey(`https://pub-abc.r2.dev/${photo}`, USER, WS)).toBe(true);
    expect(isProfilePhotoKey(`public/workspaces/${OTHER}/branding/avatars/${USER}/1-portrait.jpg`, USER)).toBe(true);
    expect(isProfilePhotoKey(`public/workspaces/${OTHER}/branding/avatars/${USER}/1-portrait.jpg`, USER, WS)).toBe(false);
  });

  it("refuses other members' photos, logos, private objects, sign-in pictures and bad ids", () => {
    expect(isProfilePhotoKey(photo, OTHER_USER)).toBe(false);
    expect(isProfilePhotoKey(logo, USER)).toBe(false);
    expect(isProfilePhotoKey(`private/workspaces/${WS}/branding/avatars/${USER}/1-portrait.jpg`, USER)).toBe(false);
    expect(isProfilePhotoKey(`public/workspaces/${WS}/branding/avatars/${USER}/`, USER)).toBe(false);
    expect(isProfilePhotoKey(`public/workspaces/${WS}/branding/avatars/${USER}/../../logo/x/1.jpg`, USER)).toBe(false);
    expect(isProfilePhotoKey("https://lh3.googleusercontent.com/a/photo=s96-c", USER)).toBe(false);
    expect(isProfilePhotoKey("data:image/jpeg;base64,/9j/4AAQ", USER)).toBe(false);
    expect(isProfilePhotoKey(photo, "user_1")).toBe(false);
    expect(isProfilePhotoKey(photo, USER, "studio-a")).toBe(false);
  });
});
