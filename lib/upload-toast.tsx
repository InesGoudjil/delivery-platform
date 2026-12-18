"use client";

import React from "react";
import { toast } from "@/components/ui/sonner";

export const formatUploadBytes = (bytes: number): string => {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.max(0, Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k))));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
};

export interface UploadToastProgressPayload {
  title?: string;
  fileName?: string;
  percentage?: number;
  /** Same as `percentage`. */
  progress?: number;
  loadedBytes?: number;
  totalBytes?: number;
  fileSize?: string;
  fileIndex?: number;
  totalFiles?: number;
  statusText?: string;
  subtitle?: string;
}

/** Shortest gap between two repaints of a running upload toast. XHR progress fires about every
 *  50 ms, and each repaint re-renders the toaster and measures the toast's height. */
export const UPLOAD_TOAST_REPAINT_MS = 200;

export function renderUploadProgressDescription({
  title,
  fileName,
  percentage,
  progress,
  loadedBytes,
  totalBytes,
  fileSize,
  fileIndex,
  totalFiles,
  statusText,
  subtitle,
}: UploadToastProgressPayload) {
  const rawPct = percentage ?? progress;
  // No percentage yet (e.g. a save with no byte progress): an indeterminate bar, not a stuck 0%.
  const known = typeof rawPct === "number" && Number.isFinite(rawPct);
  const clampedPct = known ? Math.max(0, Math.min(100, Math.round(rawPct))) : 0;
  // The heading already shows the title; repeat a name here only when it's a real file name.
  const displayFileName = fileName && fileName !== title ? fileName : null;
  const displayStatus =
    statusText || subtitle || (!known ? "Working..." : clampedPct < 100 ? "Uploading..." : "Finalizing...");
  const sizeLabel =
    loadedBytes !== undefined && totalBytes !== undefined && totalBytes > 0
      ? `${formatUploadBytes(loadedBytes)} / ${formatUploadBytes(totalBytes)}`
      : fileSize || "";

  const batchLabel =
    fileIndex !== undefined && totalFiles !== undefined && totalFiles > 1
      ? `File ${fileIndex} of ${totalFiles}`
      : null;
  const meta = [batchLabel, sizeLabel].filter(Boolean).join(" · ");

  return (
    <div className="w-full space-y-2 pt-1.5">
      {(displayFileName || known) && (
        <div className="flex items-center justify-between gap-3 text-[11px] text-muted-foreground">
          <span className="min-w-0 truncate font-medium text-foreground/90">{displayFileName}</span>
          {/* Numbers change several times a second: keep them out of the live region. */}
          {known && (
            <span aria-hidden="true" className="shrink-0 font-semibold tabular-nums text-foreground">
              {clampedPct}%
            </span>
          )}
        </div>
      )}

      <div
        role="progressbar"
        aria-label={displayFileName ?? title ?? "Upload progress"}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={known ? clampedPct : undefined}
        className="relative h-1.5 w-full overflow-hidden rounded-full bg-foreground/10"
      >
        {known ? (
          <div
            className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
            style={{ width: `${clampedPct}%` }}
          />
        ) : (
          <div className="absolute inset-y-0 w-2/5 rounded-full bg-primary animate-[csSlide_1.5s_cubic-bezier(0.65,0,0.35,1)_infinite] motion-reduce:left-0 motion-reduce:w-full motion-reduce:animate-none motion-reduce:opacity-60" />
        )}
      </div>

      <div className="flex items-center justify-between gap-3 text-[10px] text-muted-foreground">
        <span className="min-w-0 truncate">{displayStatus}</span>
        {meta && (
          <span aria-hidden="true" className="shrink-0 tabular-nums">
            {meta}
          </span>
        )}
      </div>
    </div>
  );
}

function headingFor(payload: UploadToastProgressPayload): string {
  if (payload.title) return payload.title;
  if (payload.totalFiles && payload.totalFiles > 1) {
    return `Uploading ${payload.fileIndex ?? 1} of ${payload.totalFiles} files`;
  }
  return `Uploading ${payload.fileName || "media"}`;
}

/** Applies an update to the last payload, so a call that only sets the status (or only the
 *  bytes) keeps the title, file name and percentage. A different file name starts a new file:
 *  the previous file's sizes are dropped unless the update brings its own. */
function mergeUploadPayload(
  previous: UploadToastProgressPayload,
  next: UploadToastProgressPayload
): UploadToastProgressPayload {
  const { progress, ...rest } = next;
  if (rest.percentage === undefined && progress !== undefined) rest.percentage = progress;

  const base: UploadToastProgressPayload = { ...previous };
  delete base.progress;
  if (rest.fileName !== undefined && rest.fileName !== previous.fileName) {
    delete base.fileSize;
    delete base.loadedBytes;
    delete base.totalBytes;
  }
  return { ...base, ...rest };
}

export function createUploadProgressToast(customId?: string) {
  const toastId =
    customId || `upload_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  let state: UploadToastProgressPayload = {};
  let lastPaint = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Set once the upload has ended. A late progress callback or a pending repaint must not turn
  // a finished toast back into a spinner.
  let finished = false;

  const cancelRepaint = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const paint = () => {
    cancelRepaint();
    if (finished) return;
    lastPaint = Date.now();
    // No `duration: Infinity`: loading toasts never time out, and an Infinity here would stay on
    // the toast after it turns into a success or an error, so that one never closed.
    toast.loading(headingFor(state), {
      id: toastId,
      description: renderUploadProgressDescription(state),
    });
  };

  const finish = () => {
    finished = true;
    cancelRepaint();
  };

  return {
    id: toastId,

    start(payloadOrTitle: UploadToastProgressPayload | string, subtitle?: string) {
      state =
        typeof payloadOrTitle === "string"
          ? { title: payloadOrTitle, statusText: subtitle }
          : mergeUploadPayload({}, payloadOrTitle);
      finished = false;
      paint();
      return toastId;
    },

    update(payload: UploadToastProgressPayload) {
      if (finished) return;
      state = mergeUploadPayload(state, payload);
      const wait = UPLOAD_TOAST_REPAINT_MS - (Date.now() - lastPaint);
      if (wait <= 0) {
        paint();
      } else if (timer === null) {
        timer = setTimeout(paint, wait);
      }
    },

    // The explicit `description` (even undefined) replaces the progress bar: Sonner keeps any
    // field an update leaves out.
    success(message: string, description?: string) {
      finish();
      toast.success(message, {
        id: toastId,
        duration: 4000,
        description: description || undefined,
      });
    },

    error(message: string, description?: string) {
      finish();
      toast.error(message, {
        id: toastId,
        duration: 5000,
        description: description || undefined,
      });
    },

    info(message: string, description?: string) {
      finish();
      toast.info(message, {
        id: toastId,
        duration: 3500,
        description: description || undefined,
      });
    },

    dismiss() {
      finish();
      toast.dismiss(toastId);
    },
  };
}
