import { MAX_THUMBNAIL_UPLOAD_BYTES } from "@/lib/validations/upload";

/**
 * Browser-made photo thumbnails.
 *
 * There is no image library on the server and Vercel functions shouldn't decode 25 MB
 * images, so the uploader makes a smaller WebP copy itself and sends it next to the original.
 * Every failure path returns null: the upload then carries on with the original alone.
 */

/** Longest side of a thumbnail, in pixels. Keeps 2-column cards sharp on retina screens. */
export const THUMBNAIL_MAX_SIDE = 1600;

/** WebP quality of a thumbnail (0 to 1). */
export const THUMBNAIL_QUALITY = 0.8;

/** Largest thumbnail the server accepts. */
export const THUMBNAIL_MAX_BYTES = MAX_THUMBNAIL_UPLOAD_BYTES;

/** The size an image of `width` x `height` is scaled to so it fits within `max` x `max`. Never upscales. */
export function fitWithin(width: number, height: number, max: number = THUMBNAIL_MAX_SIDE): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

interface DecodedImage {
  source: CanvasImageSource;
  width: number;
  height: number;
  release: () => void;
}

async function decodeImage(file: Blob): Promise<DecodedImage | null> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file);
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close?.() };
    } catch {
      // Fall through to an <img>.
    }
  }
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      release: () => URL.revokeObjectURL(url),
    };
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
}

async function encodeWebp(source: CanvasImageSource, width: number, height: number): Promise<Blob | null> {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.drawImage(source, 0, 0, width, height);
        return await canvas.convertToBlob({ type: "image/webp", quality: THUMBNAIL_QUALITY });
      }
    } catch {
      // Fall through to a regular canvas.
    }
  }
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, width, height);
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/webp", THUMBNAIL_QUALITY));
}

/**
 * A WebP copy of a photo that fits within 1600 x 1600 (never upscaled), or null when the
 * browser can't decode the photo (HEIC and TIFF outside Safari), can't encode WebP, or the
 * result isn't smaller than the original.
 */
export async function makePhotoThumbnail(file: Blob): Promise<Blob | null> {
  let decoded: DecodedImage | null = null;
  try {
    decoded = await decodeImage(file);
    if (!decoded) return null;
    const size = fitWithin(decoded.width, decoded.height);
    if (size.width === 0) return null;
    const blob = await encodeWebp(decoded.source, size.width, size.height);
    // Browsers that can't encode WebP silently hand back a PNG.
    if (!blob || blob.size === 0 || blob.type !== "image/webp") return null;
    if (blob.size >= file.size || blob.size > THUMBNAIL_MAX_BYTES) return null;
    return blob;
  } catch {
    return null;
  } finally {
    decoded?.release();
  }
}
