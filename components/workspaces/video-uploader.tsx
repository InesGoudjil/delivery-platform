"use client";

import React, { useState, useRef } from "react";
import {
  Upload,
  Film,
  CheckCircle2,
  AlertCircle,
  X,
  Image as ImageIcon,
  Sparkles,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { TypographyH3, TypographyMuted, TypographySpan } from "@/components/ui/typography";
import {
  requestAssetUploadAction,
  confirmUploadCompletedAction,
  discardUploadAction,
  requestDeliveryCoverUploadAction,
  confirmDeliveryCoverUploadAction,
  requestBrandingImageUploadAction,
  confirmBrandingImageUploadAction,
} from "@/app/actions/upload";
import { createUploadProgressToast } from "@/lib/upload-toast";
import { inspectMediaFile } from "@/lib/media-inspector";
import { makePhotoThumbnail } from "@/lib/image-thumbnail";
import { aspectRatioValueFromDimensions } from "@/lib/media-ratios";
import { resolveMediaUrl } from "@/lib/media";
import {
  UPLOAD_ACCEPT,
  assetTypeForFile,
  checkBrandingImageFile,
  checkCoverFile,
  checkUploadFile,
  type BrandingImageKind,
  type UploadPlacement,
} from "@/lib/validations/upload";
import {
  Attachment,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
  AttachmentActions,
  AttachmentAction,
} from "@/components/ui/attachment";

export interface DirectUploadParams {
  workspaceId: string;
  /** The delivery the file goes into; "" for an upload outside a delivery (portfolio, branding). */
  projectId: string;
  file: File;
  title?: string;
  assetType?: "video" | "photo_gallery";
  assetId?: string | null;
  aspectRatio?: string;
  /**
   * For uploads outside a delivery: which flow this is. Only "portfolio" (the upload
   * film/still flow) makes the new file a standalone piece on the public portfolio.
   */
  placement?: UploadPlacement;
  onProgress?: (percent: number, loaded: number, total: number) => void;
  onStatusChange?: (statusText: string) => void;
  onXhrCreated?: (xhr: XMLHttpRequest) => void;
  /**
   * Cancels the upload. While the file is read, the upload is requested or the bytes are sent,
   * the call stops at once and rejects with an error `isUploadCancelled` recognises. Once the
   * file has arrived, the upload is finished regardless: there's nothing left to stop.
   */
  signal?: AbortSignal;
}

/** Headers a page can't set itself; the browser sends them (Content-Length comes from the file). */
const BROWSER_CONTROLLED_HEADERS = new Set(["content-length", "host", "connection", "expect", "transfer-encoding"]);

/** What an upload rejects with when it was cancelled (through its `signal`, or its request aborted). */
function uploadCancelledError(): Error {
  const err = new Error("Upload cancelled by user.");
  err.name = "AbortError";
  return err;
}

/** True when an upload failed because the user cancelled it, which isn't worth reporting as an error. */
export function isUploadCancelled(err: unknown): boolean {
  return err instanceof Error && err.name === "AbortError";
}

/**
 * Settles like `work`, but rejects as cancelled the moment `signal` aborts. The work itself keeps
 * going (a server call can't be stopped); its result is ignored.
 */
function unlessCancelled<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(uploadCancelledError());
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(uploadCancelledError());
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

/** The asset type for a picked file: by extension first (browsers often report "" for HEIC, MKV, MXF). */
export function resolveUploadAssetType(file: File): "video" | "photo_gallery" {
  return assetTypeForFile(file.name) ?? (file.type.startsWith("image/") ? "photo_gallery" : "video");
}

/** Why a picked file can't be uploaded (unsupported type, too big, empty), or null when it can. */
export function uploadFileProblem(file: File, assetType?: "video" | "photo_gallery"): string | null {
  const check = checkUploadFile({
    assetType: assetType || resolveUploadAssetType(file),
    filename: file.name,
    declaredType: file.type,
    sizeBytes: file.size,
  });
  return check.ok ? null : check.error;
}

export interface DirectUploadResult {
  asset: any;
  assetVersion: any;
}

export const formatBytes = (bytes: number) => {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
};

/** Where the server said to send one file (a DirectUploadResult from the storage provider). */
export interface DirectUploadTarget {
  uploadUrl: string;
  uploadType: "direct_post" | "tus_chunked" | "presigned_put";
  headers?: Record<string, string>;
}

/**
 * Sends a file straight to storage: a Cloudflare R2 presigned PUT (signed for exactly these
 * headers and this file's size), or a POST to the local mock upload route.
 */
export function sendDirectUpload(
  { uploadUrl, uploadType, headers }: DirectUploadTarget,
  file: Blob,
  {
    onProgress,
    onXhrCreated,
    signal,
  }: {
    onProgress?: (percent: number, loaded: number, total: number) => void;
    onXhrCreated?: (xhr: XMLHttpRequest) => void;
    signal?: AbortSignal;
  } = {}
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(uploadCancelledError());
      return;
    }
    const xhr = new XMLHttpRequest();
    onXhrCreated?.(xhr);
    const abort = () => xhr.abort();
    signal?.addEventListener("abort", abort, { once: true });
    const done = () => signal?.removeEventListener("abort", abort);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        const percent = Math.round((event.loaded / event.total) * 100);
        onProgress?.(percent, event.loaded, event.total);
      }
    };

    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Direct upload failed with status ${xhr.status}`));
      }
    };

    xhr.onerror = () => {
      done();
      reject(new Error("Network error during direct upload."));
    };
    xhr.onabort = () => {
      done();
      reject(uploadCancelledError());
    };

    if (uploadType === "presigned_put") {
      xhr.open("PUT", uploadUrl, true);
      // The URL is signed for exactly these headers (Content-Type) and this file's size.
      if (headers) {
        Object.entries(headers).forEach(([k, v]) => {
          if (!BROWSER_CONTROLLED_HEADERS.has(k.toLowerCase())) xhr.setRequestHeader(k, v);
        });
      }
      xhr.send(file);
    } else {
      xhr.open("POST", uploadUrl, true);
      const formData = new FormData();
      formData.append("file", file);
      xhr.send(formData);
    }
  });
}

export interface DeliveryCoverUploadParams {
  deliveryId: string;
  file: File;
  onProgress?: (percent: number, loaded: number, total: number) => void;
  onStatusChange?: (statusText: string) => void;
  onXhrCreated?: (xhr: XMLHttpRequest) => void;
}

/**
 * Uploads a delivery's cover image the same way as its files: the server checks the image and
 * hands out a direct upload URL, the browser sends the file to Cloudflare, and the server
 * checks the stored image before the delivery uses it. Returns a URL to show the new cover
 * (null when it couldn't be signed; the page shows the cover after a reload then).
 */
export async function directUploadDeliveryCover({
  deliveryId,
  file,
  onProgress,
  onStatusChange,
  onXhrCreated,
}: DeliveryCoverUploadParams): Promise<{ coverUrl: string | null }> {
  // Same rules the server enforces; fail before uploading anything.
  const check = checkCoverFile({ filename: file.name, declaredType: file.type, sizeBytes: file.size });
  if (!check.ok) {
    throw new Error(check.error);
  }

  onStatusChange?.("Requesting direct upload token...");
  const initRes = await requestDeliveryCoverUploadAction({
    deliveryId,
    filename: file.name,
    fileSizeBytes: file.size,
    contentType: file.type || undefined,
  });
  if (!initRes.success || !initRes.directUpload || !initRes.location) {
    throw new Error(initRes.error || "Couldn't start the cover upload.");
  }

  onStatusChange?.("Uploading directly to Cloudflare...");
  await sendDirectUpload(initRes.directUpload, file, { onProgress, onXhrCreated });

  onStatusChange?.("Checking the uploaded cover...");
  const confirmRes = await confirmDeliveryCoverUploadAction({ deliveryId, location: initRes.location });
  if (!confirmRes.success) {
    throw new Error(confirmRes.error || "Couldn't save the cover.");
  }

  onProgress?.(100, file.size, file.size);
  return { coverUrl: confirmRes.coverUrl ?? null };
}

/** When to try again to take back a failed upload: the connection that broke it may still be down. */
const DISCARD_RETRIES_MS = [0, 3_000, 15_000, 60_000];

/**
 * Takes back an upload that failed or was cancelled, so no empty file stays in the delivery. In the
 * background: the error the user is waiting for is the upload's own.
 */
async function discardUpload(assetVersionId: string): Promise<void> {
  for (const delay of DISCARD_RETRIES_MS) {
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    const result = await discardUploadAction({ assetVersionId }).catch(() => null);
    if (result?.success) return;
  }
}

export interface BrandingImageUploadParams {
  workspaceId: string;
  /** "logo": the workspace's logo. "avatar": the signed-in member's profile photo. */
  kind: BrandingImageKind;
  file: File;
  onProgress?: (percent: number, loaded: number, total: number) => void;
  onStatusChange?: (statusText: string) => void;
}

/**
 * Uploads the workspace's logo or the signed-in member's profile photo the same way as other
 * media: the server checks the image and hands out a direct upload URL, the browser sends the
 * file to Cloudflare, and the server checks the stored image before saving it. Returns the
 * stored value (an R2 location, never image data) and a URL to show it with.
 */
export async function directUploadBrandingImage({
  workspaceId,
  kind,
  file,
  onProgress,
  onStatusChange,
}: BrandingImageUploadParams): Promise<{ value: string; url: string }> {
  // Same rules the server enforces; fail before uploading anything.
  const check = checkBrandingImageFile({ filename: file.name, declaredType: file.type, sizeBytes: file.size });
  if (!check.ok) {
    throw new Error(check.error);
  }

  onStatusChange?.("Requesting direct upload token...");
  const initRes = await requestBrandingImageUploadAction({
    workspaceId,
    kind,
    filename: file.name,
    fileSizeBytes: file.size,
    contentType: file.type || undefined,
  });
  if (!initRes.success || !initRes.directUpload || !initRes.location) {
    throw new Error(initRes.error || "Couldn't start the upload.");
  }

  onStatusChange?.("Uploading directly to Cloudflare...");
  await sendDirectUpload(initRes.directUpload, file, { onProgress });

  onStatusChange?.("Checking the uploaded image...");
  const confirmRes = await confirmBrandingImageUploadAction({ workspaceId, kind, location: initRes.location });
  if (!confirmRes.success || !confirmRes.value) {
    throw new Error(confirmRes.error || "Couldn't save the image.");
  }

  onProgress?.(100, file.size, file.size);
  return { value: confirmRes.value, url: confirmRes.url || resolveMediaUrl(confirmRes.value) };
}

export async function directUploadMediaFile({
  workspaceId,
  projectId,
  file,
  title,
  assetType,
  assetId,
  aspectRatio,
  placement,
  onProgress,
  onStatusChange,
  onXhrCreated,
  signal,
}: DirectUploadParams): Promise<DirectUploadResult> {
  const resolvedType = assetType || resolveUploadAssetType(file);
  const resolvedTitle = title || file.name.replace(/\.[^/.]+$/, "");

  // Same allowlist and size limit the server enforces; fail before uploading anything.
  const problem = uploadFileProblem(file, resolvedType);
  if (problem) {
    throw new Error(problem);
  }
  if (signal?.aborted) throw uploadCancelledError();

  // Photos in a delivery, project or portfolio also get a small WebP copy for grids. Made in the
  // browser alongside the size check; any failure just means no thumbnail (the original is used).
  const inDelivery = Boolean(projectId) && !["new", "standalone"].includes(projectId.trim().toLowerCase());
  const wantsThumbnailPlacement = inDelivery || placement === "portfolio" || placement === "project";
  const thumbnailPromise: Promise<Blob | null> =
    resolvedType === "photo_gallery" && wantsThumbnailPlacement
      ? makePhotoThumbnail(file).catch(() => null)
      : Promise.resolve(null);

  // Read the file's pixel size. An explicitly chosen ratio still wins for display; when the
  // browser can't read the file (ProRes, HEIC...) nothing is claimed and the server fills in
  // the shape when it can (Cloudflare Stream, for videos).
  let resolvedAspectRatio = aspectRatio;
  let dimensions: { width: number; height: number } | undefined;
  try {
    const inspected = await unlessCancelled(inspectMediaFile(file), signal);
    if (inspected.success) {
      dimensions = { width: inspected.width, height: inspected.height };
      resolvedAspectRatio ||= aspectRatioValueFromDimensions(inspected.width, inspected.height);
    }
  } catch (err) {
    if (isUploadCancelled(err)) throw err;
    // Unknown shape: leave it empty.
  }

  let thumbnail: Blob | null = null;
  try {
    thumbnail = await unlessCancelled(thumbnailPromise, signal);
  } catch (err) {
    if (isUploadCancelled(err)) throw err;
  }

  onStatusChange?.("Requesting direct upload token...");

  // 1. Request direct upload URL from server (checks the file type, size and storage quota).
  const request = requestAssetUploadAction({
    workspaceId,
    projectId,
    assetId: assetId || undefined,
    title: resolvedTitle,
    filename: file.name,
    fileSizeBytes: file.size,
    contentType: file.type || undefined,
    assetType: resolvedType,
    aspectRatio: resolvedAspectRatio,
    width: dimensions?.width,
    height: dimensions?.height,
    placement,
    thumbnailSizeBytes: thumbnail ? thumbnail.size : undefined,
  });
  let initRes: Awaited<typeof request>;
  try {
    initRes = await unlessCancelled(request, signal);
  } catch (err) {
    // A cancel can't stop the call: what the server recorded is taken back once it answers.
    void request.then((late) => late.assetVersion && discardUpload(late.assetVersion.id), () => undefined);
    throw err;
  }

  if (!initRes.success || !initRes.directUpload || !initRes.assetVersion) {
    throw new Error(initRes.error || "Failed to initialize upload.");
  }

  const assetVersionId = initRes.assetVersion.id;

  onStatusChange?.(`Uploading directly (${initRes.directUpload.uploadType})...`);

  // 2. Perform direct upload from client to Cloudflare (or mock). The small thumbnail goes first;
  // if it fails the upload carries on and the server falls back to the original.
  if (thumbnail && initRes.thumbnailUpload) {
    try {
      await sendDirectUpload(initRes.thumbnailUpload, thumbnail, { signal });
    } catch (err) {
      if (isUploadCancelled(err)) {
        void discardUpload(assetVersionId);
        throw err;
      }
    }
  }
  try {
    await sendDirectUpload(initRes.directUpload, file, { onProgress, onXhrCreated, signal });
  } catch (err) {
    void discardUpload(assetVersionId);
    throw err;
  }

  // 3. Confirm upload on backend and fetch playback & transcoding records. The file is there
  // now, so this runs even if a cancel comes in.
  onStatusChange?.("Finalizing transcoding and storage records...");
  // Only the version: the server knows where the file went and checks it.
  const confirmRes = await confirmUploadCompletedAction({
    assetVersionId,
  });

  if (!confirmRes.success) {
    void discardUpload(assetVersionId);
    throw new Error(confirmRes.error || "Failed to finalize upload records.");
  }

  onProgress?.(100, file.size, file.size);
  onStatusChange?.("Upload complete & ready!");

  return {
    asset: initRes.asset,
    assetVersion: confirmRes.assetVersion || initRes.assetVersion,
  };
}

export interface VideoUploaderProps {
  workspaceId: string;
  projectId: string;
  existingAssets?: Array<{ id: string; title: string }>;
  defaultAssetId?: string;
  onUploadComplete?: (asset: any, version?: any) => void;
}

export function VideoUploader({
  workspaceId,
  projectId,
  existingAssets = [],
  defaultAssetId,
  onUploadComplete,
}: VideoUploaderProps) {
  const [dragActive, setDragActive] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState<string>(defaultAssetId || "");
  const [assetType, setAssetType] = useState<"video" | "photo_gallery">("video");
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusText, setStatusText] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [completedAsset, setCompletedAsset] = useState<any | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadAbortRef = useRef<AbortController | null>(null);

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setSelectedFile(file);

    if (selectedAssetId) {
      const match = existingAssets.find((a) => a.id === selectedAssetId);
      if (match) {
        setTitle(match.title);
      }
    } else {
      setTitle(file.name.replace(/\.[^/.]+$/, ""));
    }
    
    // Asset type from the file's extension (falls back to its MIME type)
    const detectedType = resolveUploadAssetType(file);
    setAssetType(detectedType);

    setErrorMessage(uploadFileProblem(file, detectedType));
    setCompletedAsset(null);
    setProgress(0);
  };

  const handleDrag = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "dragenter" || e.type === "dragover") {
      setDragActive(true);
    } else if (e.type === "dragleave") {
      setDragActive(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFiles(e.dataTransfer.files);
    }
  };

  const startDirectUpload = async () => {
    if (!selectedFile || uploading) return;

    const displayTitle = title.trim() || selectedFile.name;
    setUploading(true);
    setErrorMessage(null);
    setProgress(0);
    setStatusText("Requesting direct upload token...");

    const controller = new AbortController();
    uploadAbortRef.current = controller;
    const uploadToast = createUploadProgressToast();
    uploadToast.start({
      title: `Uploading "${displayTitle}"`,
      fileName: selectedFile.name,
      fileSize: formatBytes(selectedFile.size),
      percentage: 0,
      statusText: "Requesting direct upload token...",
    });

    try {
      const result = await directUploadMediaFile({
        workspaceId,
        projectId,
        file: selectedFile,
        title: displayTitle,
        assetType,
        assetId: selectedAssetId || undefined,
        onProgress: (percent, loaded, total) => {
          setProgress(percent);
          setStatusText(
            `Uploading: ${percent}% (${formatBytes(loaded)} / ${formatBytes(total)})`
          );
          uploadToast.update({
            title: `Uploading "${displayTitle}"`,
            fileName: selectedFile.name,
            percentage: percent,
            loadedBytes: loaded,
            totalBytes: total,
            statusText: percent < 100 ? "Uploading directly to edge..." : "Finalizing asset...",
          });
        },
        onStatusChange: (status) => {
          setStatusText(status);
        },
        signal: controller.signal,
      });

      setProgress(100);
      setStatusText("Upload complete & ready!");
      setCompletedAsset(result.asset);
      uploadToast.success(`"${displayTitle}" uploaded successfully!`);

      if (onUploadComplete) {
        onUploadComplete(result.asset, result.assetVersion);
      }
    } catch (err: any) {
      if (isUploadCancelled(err)) {
        setProgress(0);
        setStatusText("");
        uploadToast.info("Upload cancelled");
      } else {
        const msg = err.message || "An error occurred during upload.";
        setErrorMessage(msg);
        uploadToast.error(`Upload failed: ${displayTitle}`, msg);
      }
    } finally {
      setUploading(false);
      if (uploadAbortRef.current === controller) uploadAbortRef.current = null;
    }
  };

  // The upload's own catch resets the form. Once the file is sent there's nothing left to stop,
  // so the button is off then.
  const cancelUpload = () => uploadAbortRef.current?.abort();

  const resetForm = () => {
    setSelectedFile(null);
    setTitle("");
    setCompletedAsset(null);
    setErrorMessage(null);
    setProgress(0);
    setStatusText("");
  };

  return (
    <div className="w-full rounded-2xl bg-card border border-border p-6 sm:p-8 space-y-6 shadow-sm">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-primary/10 text-primary border border-primary/20">
            {assetType === "photo_gallery" ? <ImageIcon className="size-5" /> : <Film className="size-5" />}
          </div>
          <div>
            <TypographyH3 className="font-heading text-base font-bold text-card-foreground">
              Direct Media Upload
            </TypographyH3>
            <TypographyMuted className="text-xs text-muted-foreground">
              Direct video stream &amp; high-res image gallery upload up to 5GB
            </TypographyMuted>
          </div>
        </div>

        {selectedFile && !uploading && !completedAsset && (
          <Button
            variant="ghost"
            size="sm"
            onClick={resetForm}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5 mr-1" /> Reset
          </Button>
        )}
      </div>

      {/* Error Alert */}
      {errorMessage && (
        <div className="p-4 rounded-xl bg-destructive/15 border border-destructive/30 text-destructive text-xs font-semibold flex items-start gap-2.5 animate-in fade-in">
          <AlertCircle className="size-4 shrink-0 mt-0.5" />
          <div className="flex-1">{errorMessage}</div>
        </div>
      )}

      {/* Success State */}
      {completedAsset && (
        <div className="p-5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 space-y-3 animate-in fade-in">
          <div className="flex items-center gap-2 font-bold text-sm">
            <CheckCircle2 className="size-5" />
            <TypographySpan>Master Asset Uploaded Successfully!</TypographySpan>
          </div>
          <TypographyMuted className="text-xs text-muted-foreground">
            {assetType === "video"
              ? "Your cut is being encoded into adaptive multi-bitrate streams across global edge nodes."
              : "Your photo gallery asset is now optimized and served globally via high-speed CDN."}
          </TypographyMuted>
          <div className="flex items-center gap-3 pt-2">
            <Button
              onClick={resetForm}
              className="rounded-full bg-emerald-500 text-black font-bold text-xs hover:bg-emerald-600 cursor-pointer"
            >
              Upload Another Asset
            </Button>
          </div>
        </div>
      )}

      {/* Dropzone Area */}
      {!selectedFile && !completedAsset && (
        <div
          onDragEnter={handleDrag}
          onDragLeave={handleDrag}
          onDragOver={handleDrag}
          onDrop={handleDrop}
          onClick={() => fileInputRef.current?.click()}
          className={`border-2 border-dashed rounded-2xl p-8 sm:p-12 text-center cursor-pointer transition-all duration-200 flex flex-col items-center justify-center gap-3 ${
            dragActive
              ? "border-primary bg-primary/5 scale-[1.01]"
              : "border-border/80 hover:border-primary/50 hover:bg-muted/30"
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={UPLOAD_ACCEPT}
            className="hidden"
            onChange={(e) => handleFiles(e.target.files)}
          />

          <div className="size-14 rounded-2xl bg-muted border border-border flex items-center justify-center text-muted-foreground group-hover:text-primary group-hover:border-primary transition-colors">
            <Upload className="size-7 text-primary" />
          </div>

          <div className="space-y-1">
            <div className="text-sm font-bold text-card-foreground">
              Click to select or drag and drop your video cut or photo asset
            </div>
            <TypographyMuted className="text-xs text-muted-foreground">
              MP4, MOV, M4V, WebM, MKV, MXF, AVI, JPG, PNG, WebP, AVIF, HEIC, TIFF or GIF, up to 5 GB
            </TypographyMuted>
          </div>
        </div>
      )}

      {/* File Details & Upload Trigger */}
      {selectedFile && !completedAsset && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <Attachment
              state={uploading ? "uploading" : errorMessage ? "error" : progress === 100 ? "done" : "idle"}
              size="default"
              orientation="horizontal"
              className="w-full sm:flex-1"
            >
              <AttachmentMedia variant={assetType === "photo_gallery" ? "image" : "icon"}>
                {assetType === "photo_gallery" ? (
                  <ImageIcon className="size-4" />
                ) : (
                  <Film className="size-4 text-primary" />
                )}
              </AttachmentMedia>
              <AttachmentContent>
                <AttachmentTitle>{selectedFile.name}</AttachmentTitle>
                <AttachmentDescription>
                  {formatBytes(selectedFile.size)} · {assetType === "video" ? "Video Cut" : "Photo Gallery Asset"}
                </AttachmentDescription>
              </AttachmentContent>
              {!uploading && (
                <AttachmentActions>
                  <AttachmentAction
                    variant="ghost"
                    size="icon-xs"
                    onClick={resetForm}
                    title="Remove file"
                  >
                    <X className="size-3.5" />
                  </AttachmentAction>
                </AttachmentActions>
              )}
            </Attachment>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
              {existingAssets.length > 0 && (
                <select
                  value={selectedAssetId}
                  onChange={(e) => {
                    const newId = e.target.value;
                    setSelectedAssetId(newId);
                    if (newId) {
                      const match = existingAssets.find((a) => a.id === newId);
                      if (match) setTitle(match.title);
                    } else if (selectedFile) {
                      setTitle(selectedFile.name.replace(/\.[^/.]+$/, ""));
                    }
                  }}
                  disabled={uploading}
                  className="bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary w-full sm:w-48"
                >
                  <option value="">New Asset (V1)</option>
                  {existingAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      New version of: {a.title}
                    </option>
                  ))}
                </select>
              )}
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Asset Title (e.g. v2_Director_Cut)"
                disabled={uploading}
                className="bg-background border border-border rounded-xl px-3 py-2 text-xs text-foreground focus:outline-none focus:border-primary w-full sm:w-52"
              />
            </div>
          </div>

          {/* Progress Bar */}
          {uploading && (
            <div className="space-y-2 pt-2 animate-in fade-in">
              <div className="flex items-center justify-between text-xs ">
                <TypographySpan className="text-muted-foreground">{statusText}</TypographySpan>
                <TypographySpan className="font-bold text-primary">{progress}%</TypographySpan>
              </div>
              <div className="h-2.5 w-full bg-muted rounded-full overflow-hidden border border-border">
                <div
                  className="h-full bg-primary rounded-full transition-all duration-150"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-3 pt-2">
            {uploading ? (
              <Button
                variant="outline"
                size="sm"
                onClick={cancelUpload}
                disabled={progress >= 100}
                className="rounded-full text-xs font-semibold text-destructive border-destructive/30 hover:bg-destructive/10"
              >
                Cancel Upload
              </Button>
            ) : (
              <Button
                onClick={startDirectUpload}
                className="rounded-full bg-primary text-primary-foreground font-bold text-xs hover:bg-primary/90 shadow-md shadow-primary/20 cursor-pointer"
              >
                <Upload className="size-3.5 mr-1.5" /> Start Direct Upload
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
