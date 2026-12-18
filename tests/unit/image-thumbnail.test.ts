import { afterEach, describe, expect, it, vi } from "vitest";
import { THUMBNAIL_MAX_SIDE, fitWithin, makePhotoThumbnail } from "@/lib/image-thumbnail";

describe("fitWithin", () => {
  it("scales the longer side down to the limit, keeping the shape", () => {
    expect(fitWithin(6000, 4000)).toEqual({ width: 1600, height: 1067 });
    expect(fitWithin(3000, 6000)).toEqual({ width: 800, height: 1600 });
    expect(fitWithin(4000, 4000, 1000)).toEqual({ width: 1000, height: 1000 });
  });

  it("never upscales", () => {
    expect(fitWithin(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(THUMBNAIL_MAX_SIDE, 10)).toEqual({ width: THUMBNAIL_MAX_SIDE, height: 10 });
  });

  it("keeps thin images at least one pixel and returns nothing for empty sizes", () => {
    expect(fitWithin(16000, 3)).toEqual({ width: 1600, height: 1 });
    expect(fitWithin(0, 100)).toEqual({ width: 0, height: 0 });
    expect(fitWithin(100, NaN)).toEqual({ width: 0, height: 0 });
  });
});

describe("makePhotoThumbnail", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const file = new File([new Uint8Array(1000)], "still.heic", { type: "image/heic" });

  it("returns null when the browser can't decode the file", async () => {
    vi.stubGlobal("createImageBitmap", vi.fn().mockRejectedValue(new Error("can't decode")));
    // jsdom has no image decoding either: the <img> fallback fails too.
    await expect(makePhotoThumbnail(file)).resolves.toBeNull();
  });

  it("returns null when there is no decoder at all", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    await expect(makePhotoThumbnail(file)).resolves.toBeNull();
  });

  it("returns null when WebP can't be encoded, and closes the bitmap", async () => {
    const close = vi.fn();
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 4000, height: 3000, close }));
    vi.stubGlobal("OffscreenCanvas", undefined);
    // jsdom's canvas has no 2d context.
    await expect(makePhotoThumbnail(file)).resolves.toBeNull();
    expect(close).toHaveBeenCalled();
  });

  it("returns the WebP when it is smaller than the original, and null when it isn't or isn't WebP", async () => {
    const draw = vi.fn();
    let result: Blob = new Blob([new Uint8Array(100)], { type: "image/webp" });
    class FakeCanvas {
      constructor(public width: number, public height: number) {}
      getContext() {
        return { drawImage: draw };
      }
      async convertToBlob() {
        return result;
      }
    }
    vi.stubGlobal("createImageBitmap", vi.fn().mockResolvedValue({ width: 4000, height: 3000, close: vi.fn() }));
    vi.stubGlobal("OffscreenCanvas", FakeCanvas);

    expect(await makePhotoThumbnail(file)).toBe(result);
    expect(draw).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);

    result = new Blob([new Uint8Array(2000)], { type: "image/webp" }); // bigger than the original
    expect(await makePhotoThumbnail(file)).toBeNull();
    result = new Blob([new Uint8Array(100)], { type: "image/png" }); // browser couldn't encode WebP
    expect(await makePhotoThumbnail(file)).toBeNull();
  });
});
