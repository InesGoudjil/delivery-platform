import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const WS = "10000000-0000-4000-8000-0000000000d1";
const LOGO = `public/workspaces/${WS}/branding/logo/60000000-0000-4000-8000-0000000000d1/1700000000000-brand-logo.jpg`;
const PUT_URL = `https://account.r2.cloudflarestorage.com/media-public/${LOGO}?X-Amz-Signature=x`;

vi.mock("@/app/actions/upload", () => ({
  requestAssetUploadAction: vi.fn(),
  confirmUploadCompletedAction: vi.fn(),
  requestDeliveryCoverUploadAction: vi.fn(),
  confirmDeliveryCoverUploadAction: vi.fn(),
  requestBrandingImageUploadAction: vi.fn(),
  confirmBrandingImageUploadAction: vi.fn(),
}));

import * as actions from "@/app/actions/upload";
import { directUploadBrandingImage } from "@/components/workspaces/video-uploader";

/** What the browser sent: one XMLHttpRequest per upload. */
const requests: Array<{ method: string; url: string; headers: Record<string, string>; body: unknown }> = [];

class FakeXhr {
  upload: { onprogress: ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) | null } = { onprogress: null };
  status = 0;
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  private request = { method: "", url: "", headers: {} as Record<string, string>, body: null as unknown };
  open(method: string, url: string) {
    this.request.method = method;
    this.request.url = url;
  }
  setRequestHeader(name: string, value: string) {
    this.request.headers[name] = value;
  }
  send(body: unknown) {
    this.request.body = body;
    requests.push(this.request);
    this.upload.onprogress?.({ lengthComputable: true, loaded: 3, total: 3 });
    this.status = 200;
    this.onload?.();
  }
}

/**
 * The settings page's logo and photo upload in the browser: the cropped file goes to R2 through a
 * presigned PUT, and what's saved is the location the server checked, never the image data.
 */
describe("directUploadBrandingImage", () => {
  beforeEach(() => {
    requests.length = 0;
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    vi.mocked(actions.requestBrandingImageUploadAction).mockResolvedValue({
      success: true,
      directUpload: { uploadUrl: PUT_URL, providerUid: LOGO, uploadType: "presigned_put", headers: { "Content-Type": "image/jpeg" } },
      location: LOGO,
    } as any);
    vi.mocked(actions.confirmBrandingImageUploadAction).mockResolvedValue({
      success: true,
      value: `https://media.test/${LOGO}`,
      url: `https://media.test/${LOGO}`,
    } as any);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("asks for an upload, sends the file to R2, confirms it, and returns the stored R2 value", async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "brand-logo.jpg", { type: "image/jpeg" });
    const onProgress = vi.fn();

    const result = await directUploadBrandingImage({ workspaceId: WS, kind: "logo", file, onProgress });

    expect(result).toEqual({ value: `https://media.test/${LOGO}`, url: `https://media.test/${LOGO}` });
    expect(actions.requestBrandingImageUploadAction).toHaveBeenCalledWith({
      workspaceId: WS,
      kind: "logo",
      filename: "brand-logo.jpg",
      fileSizeBytes: 3,
      contentType: "image/jpeg",
    });
    expect(requests).toEqual([{ method: "PUT", url: PUT_URL, headers: { "Content-Type": "image/jpeg" }, body: file }]);
    expect(actions.confirmBrandingImageUploadAction).toHaveBeenCalledWith({ workspaceId: WS, kind: "logo", location: LOGO });
    expect(onProgress).toHaveBeenLastCalledWith(100, 3, 3);
  });

  it("refuses files that aren't JPG, PNG or WebP images before uploading anything", async () => {
    const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg"/>'], "logo.svg", { type: "image/svg+xml" });
    await expect(directUploadBrandingImage({ workspaceId: WS, kind: "logo", file: svg })).rejects.toThrow("JPG, PNG or WebP");
    expect(actions.requestBrandingImageUploadAction).not.toHaveBeenCalled();
    expect(requests).toEqual([]);
  });

  it("fails with the server's reason when the upload can't start or the image is refused", async () => {
    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "portrait.jpg", { type: "image/jpeg" });

    vi.mocked(actions.requestBrandingImageUploadAction).mockResolvedValueOnce({ success: false, error: "Storage quota exceeded." } as any);
    await expect(directUploadBrandingImage({ workspaceId: WS, kind: "avatar", file })).rejects.toThrow("Storage quota exceeded.");
    expect(requests).toEqual([]);

    vi.mocked(actions.confirmBrandingImageUploadAction).mockResolvedValueOnce({ success: false, error: "This file isn't a valid image." } as any);
    await expect(directUploadBrandingImage({ workspaceId: WS, kind: "avatar", file })).rejects.toThrow("This file isn't a valid image.");
  });
});
