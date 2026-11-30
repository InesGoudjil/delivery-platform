import { describe, it, expect, vi, afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Toaster, toast } from "@/components/ui/sonner";
import {
  formatUploadBytes,
  renderUploadProgressDescription,
  createUploadProgressToast,
  UPLOAD_TOAST_REPAINT_MS,
} from "@/lib/upload-toast";

describe("components/ui/sonner", () => {
  it("exports Toaster component and toast function", () => {
    expect(Toaster).toBeDefined();
    expect(toast).toBeDefined();
    expect(typeof toast.loading).toBe("function");
    expect(typeof toast.success).toBe("function");
    expect(typeof toast.error).toBe("function");
    expect(typeof toast.dismiss).toBe("function");
  });
});

/** Spies on the toast calls; returns the payload of the last `toast.loading` call. */
function spyToasts() {
  const loading = vi.spyOn(toast, "loading").mockReturnValue("id");
  const success = vi.spyOn(toast, "success").mockReturnValue("id");
  const error = vi.spyOn(toast, "error").mockReturnValue("id");
  const info = vi.spyOn(toast, "info").mockReturnValue("id");
  const dismiss = vi.spyOn(toast, "dismiss").mockReturnValue(undefined as any);
  const lastLoading = () => {
    const [heading, options] = loading.mock.calls.at(-1) as [string, any];
    return { heading, options, html: renderToStaticMarkup(options.description) };
  };
  return { loading, success, error, info, dismiss, lastLoading };
}

describe("lib/upload-toast", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("formatUploadBytes", () => {
    it("formats bytes into human readable units", () => {
      expect(formatUploadBytes(0)).toBe("0 B");
      expect(formatUploadBytes(-50)).toBe("0 B");
      expect(formatUploadBytes(0.5)).toBe("0.5 B");
      expect(formatUploadBytes(500)).toBe("500 B");
      expect(formatUploadBytes(1024)).toBe("1 KB");
      expect(formatUploadBytes(1024 * 1024 * 5)).toBe("5 MB");
      expect(formatUploadBytes(1024 * 1024 * 1024 * 1.5)).toBe("1.5 GB");
      expect(formatUploadBytes(1024 ** 5 * 2)).toBe("2048 TB");
    });
  });

  describe("renderUploadProgressDescription", () => {
    it("shows the file, the clamped percentage and the byte counts", () => {
      const html = renderToStaticMarkup(
        renderUploadProgressDescription({
          fileName: "film_final_cut.mp4",
          percentage: 64.7,
          loadedBytes: 64 * 1024 * 1024,
          totalBytes: 100 * 1024 * 1024,
        })
      );
      expect(html).toContain("film_final_cut.mp4");
      expect(html).toContain("65%");
      expect(html).toContain('aria-valuenow="65"');
      expect(html).toContain("64 MB / 100 MB");
    });

    it("clamps percentage values between 0 and 100", () => {
      const under = renderToStaticMarkup(renderUploadProgressDescription({ fileName: "a.mp4", percentage: -25 }));
      const over = renderToStaticMarkup(renderUploadProgressDescription({ fileName: "a.mp4", percentage: 150 }));
      expect(under).toContain('aria-valuenow="0"');
      expect(over).toContain('aria-valuenow="100"');
      expect(over).toContain("width:100%");
    });

    it("shows an indeterminate bar, not a stuck 0%, when there is no percentage", () => {
      const html = renderToStaticMarkup(
        renderUploadProgressDescription({ title: "Saving brand logo...", statusText: "Persisting logo..." })
      );
      expect(html).not.toContain("%</span>");
      expect(html).not.toContain("aria-valuenow");
      expect(html).toContain("csSlide");
      expect(html).toContain("Persisting logo...");
    });

    it("doesn't repeat the title as a file name", () => {
      const html = renderToStaticMarkup(
        renderUploadProgressDescription({ title: "Saving", fileName: "Saving", percentage: 10 })
      );
      expect(html.match(/Saving/g)).toHaveLength(1); // the progress bar's aria-label only
    });
  });

  describe("createUploadProgressToast", () => {
    it("drives one toast id from loading to the outcome", () => {
      const spies = spyToasts();
      const controller = createUploadProgressToast("custom-toast-id");
      expect(controller.id).toBe("custom-toast-id");

      controller.start({ fileName: "teaser.mov", percentage: 10 });
      expect(spies.loading).toHaveBeenCalledWith(
        "Uploading teaser.mov",
        expect.objectContaining({ id: "custom-toast-id" })
      );
      // Loading toasts never time out on their own; an Infinity here would outlive the spinner.
      expect(spies.lastLoading().options).not.toHaveProperty("duration");

      controller.success("Upload finished!");
      expect(spies.success).toHaveBeenCalledWith(
        "Upload finished!",
        expect.objectContaining({ id: "custom-toast-id", duration: 4000 })
      );
      // The key must be present (even undefined) so Sonner drops the progress bar.
      expect(spies.success.mock.calls[0][1]).toHaveProperty("description", undefined);

      controller.error("Upload failed", "Network error");
      expect(spies.error).toHaveBeenCalledWith(
        "Upload failed",
        expect.objectContaining({ id: "custom-toast-id", description: "Network error" })
      );

      controller.dismiss();
      expect(spies.dismiss).toHaveBeenCalledWith("custom-toast-id");
    });

    it("keeps the title, file and percentage when an update only sets the status", () => {
      vi.useFakeTimers();
      const spies = spyToasts();
      const controller = createUploadProgressToast("t");
      controller.start({ title: "Uploading Hero Video: reel", fileName: "reel.mov", fileSize: "1 GB", percentage: 0 });

      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      controller.update({ percentage: 40, loadedBytes: 400, totalBytes: 1000 });
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      controller.update({ statusText: "Checking the uploaded file..." });
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);

      const { heading, html } = spies.lastLoading();
      expect(heading).toBe("Uploading Hero Video: reel");
      expect(html).toContain("reel.mov");
      expect(html).toContain("40%");
      expect(html).toContain("400 B / 1000 B");
      expect(html).toContain("Checking the uploaded file...");
    });

    it("treats `progress` as `percentage` and drops the last file's sizes on a new file", () => {
      vi.useFakeTimers();
      const spies = spyToasts();
      const controller = createUploadProgressToast("t");
      controller.start("Saving thumbnail...", "Persisting...");
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      controller.update({ progress: 70 });
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      expect(spies.lastLoading().html).toContain("70%");

      controller.update({ fileName: "a.mov", fileIndex: 1, totalFiles: 2, loadedBytes: 5, totalBytes: 10 });
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      controller.update({ fileName: "b.mov", fileIndex: 2, percentage: 0, fileSize: "3 MB" });
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      const { html } = spies.lastLoading();
      expect(html).toContain("b.mov");
      expect(html).toContain("File 2 of 2 · 3 MB");
      expect(html).not.toContain("5 B / 10 B");
    });

    it("repaints at most once per interval and always shows the latest state", () => {
      vi.useFakeTimers();
      const spies = spyToasts();
      const controller = createUploadProgressToast("t");
      controller.start({ fileName: "big.mov", percentage: 0 });
      expect(spies.loading).toHaveBeenCalledTimes(1);

      for (let pct = 1; pct <= 10; pct++) controller.update({ percentage: pct });
      expect(spies.loading).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS);
      expect(spies.loading).toHaveBeenCalledTimes(2);
      expect(spies.lastLoading().html).toContain("10%");
    });

    it("never turns a finished toast back into a spinner", () => {
      vi.useFakeTimers();
      const spies = spyToasts();
      const controller = createUploadProgressToast("t");
      controller.start({ fileName: "big.mov", percentage: 0 });
      controller.update({ percentage: 99 }); // repaint pending
      controller.success("Done");
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS * 2);
      controller.update({ percentage: 100 }); // late progress event
      vi.advanceTimersByTime(UPLOAD_TOAST_REPAINT_MS * 2);

      expect(spies.loading).toHaveBeenCalledTimes(1);
      expect(spies.success).toHaveBeenCalledTimes(1);
    });
  });
});
