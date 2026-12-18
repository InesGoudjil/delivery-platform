import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const actions = vi.hoisted(() => ({
  requestAssetUploadAction: vi.fn(),
  confirmUploadCompletedAction: vi.fn(),
  discardUploadAction: vi.fn(),
  requestDeliveryCoverUploadAction: vi.fn(),
  confirmDeliveryCoverUploadAction: vi.fn(),
}));
vi.mock("@/app/actions/upload", () => actions);

const inspectMediaFile = vi.hoisted(() => vi.fn());
vi.mock("@/lib/media-inspector", () => ({ inspectMediaFile }));

const makePhotoThumbnail = vi.hoisted(() => vi.fn());
vi.mock("@/lib/image-thumbnail", () => ({ makePhotoThumbnail }));

import { directUploadMediaFile, isUploadCancelled } from "@/components/workspaces/video-uploader";

/** A stand-in XMLHttpRequest that the test finishes by hand. */
class FakeXhr {
  static made: FakeXhr[] = [];
  upload: { onprogress: ((event: unknown) => void) | null } = { onprogress: null };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  status = 0;
  sent = false;
  aborted = false;
  constructor() {
    FakeXhr.made.push(this);
  }
  open() {}
  setRequestHeader() {}
  send() {
    this.sent = true;
  }
  abort() {
    if (this.status) return; // Aborting a finished request does nothing, as in browsers.
    this.aborted = true;
    this.onabort?.();
  }
  finish(status = 200) {
    this.status = status;
    this.onload?.();
  }
  fail() {
    this.onerror?.();
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const granted = {
  success: true,
  asset: { id: "asset-1" },
  assetVersion: { id: "version-1" },
  directUpload: { uploadUrl: "https://r2.example/put", uploadType: "presigned_put", headers: {} },
};
const confirmed = { success: true, assetVersion: { id: "version-1", versionNumber: 1 } };

const upload = (signal?: AbortSignal) =>
  directUploadMediaFile({
    workspaceId: "ws-1",
    projectId: "delivery-1",
    file: new File([new Uint8Array(16)], "cut.mp4", { type: "video/mp4" }),
    signal,
  });

/** Lets the upload run until it waits on something the test controls. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  FakeXhr.made = [];
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  inspectMediaFile.mockReset().mockResolvedValue({ success: false });
  makePhotoThumbnail.mockReset().mockResolvedValue(null);
  actions.requestAssetUploadAction.mockReset().mockResolvedValue(granted);
  actions.confirmUploadCompletedAction.mockReset().mockResolvedValue(confirmed);
  actions.discardUploadAction.mockReset().mockResolvedValue({ success: true, discarded: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("directUploadMediaFile cancel", () => {
  it("uploads and finalizes when nothing is cancelled", async () => {
    const controller = new AbortController();
    const done = upload(controller.signal);
    await settle();
    FakeXhr.made[0].finish();

    await expect(done).resolves.toMatchObject({ asset: { id: "asset-1" } });
    expect(actions.confirmUploadCompletedAction).toHaveBeenCalledWith({ assetVersionId: "version-1" });
  });

  it("stops at once while the upload is being requested, and never sends the file", async () => {
    const request = deferred<typeof granted>();
    actions.requestAssetUploadAction.mockReturnValue(request.promise);
    const controller = new AbortController();
    const done = upload(controller.signal);
    await settle();
    expect(actions.requestAssetUploadAction).toHaveBeenCalledTimes(1);

    controller.abort();
    const err = await done.catch((e) => e);
    expect(isUploadCancelled(err)).toBe(true);

    // The server answers afterwards: nothing more happens.
    request.resolve(granted);
    await settle();
    expect(FakeXhr.made).toHaveLength(0);
    expect(actions.confirmUploadCompletedAction).not.toHaveBeenCalled();
  });

  it("stops while the file is being read, before asking the server", async () => {
    const read = deferred<{ success: false }>();
    inspectMediaFile.mockReturnValue(read.promise);
    const controller = new AbortController();
    const done = upload(controller.signal);
    await settle();

    controller.abort();
    expect(isUploadCancelled(await done.catch((e) => e))).toBe(true);
    read.resolve({ success: false });
    await settle();
    expect(actions.requestAssetUploadAction).not.toHaveBeenCalled();
  });

  it("aborts the transfer when cancelled while the bytes are sent", async () => {
    const controller = new AbortController();
    const done = upload(controller.signal);
    await settle();
    const xhr = FakeXhr.made[0];
    expect(xhr.sent).toBe(true);

    controller.abort();
    expect(xhr.aborted).toBe(true);
    expect(isUploadCancelled(await done.catch((e) => e))).toBe(true);
    expect(actions.confirmUploadCompletedAction).not.toHaveBeenCalled();
  });

  it("finishes when the cancel comes after the file arrived", async () => {
    const confirm = deferred<typeof confirmed>();
    actions.confirmUploadCompletedAction.mockReturnValue(confirm.promise);
    const controller = new AbortController();
    const done = upload(controller.signal);
    await settle();
    FakeXhr.made[0].finish();
    await settle();
    expect(actions.confirmUploadCompletedAction).toHaveBeenCalledTimes(1);

    controller.abort();
    confirm.resolve(confirmed);
    await expect(done).resolves.toMatchObject({ assetVersion: { id: "version-1" } });
  });

  it("does nothing at all when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();

    expect(isUploadCancelled(await upload(controller.signal).catch((e) => e))).toBe(true);
    expect(inspectMediaFile).not.toHaveBeenCalled();
    expect(actions.requestAssetUploadAction).not.toHaveBeenCalled();
    expect(FakeXhr.made).toHaveLength(0);
  });

  it("still reports a dropped connection as a failure, not a cancel", async () => {
    const done = upload(new AbortController().signal);
    await settle();
    FakeXhr.made[0].fail();

    const err = await done.catch((e) => e);
    expect(err.message).toBe("Network error during direct upload.");
    expect(isUploadCancelled(err)).toBe(false);
  });

  it("works without a signal, as before", async () => {
    const done = upload();
    await settle();
    FakeXhr.made[0].finish();
    await expect(done).resolves.toMatchObject({ asset: { id: "asset-1" } });
  });
});

describe("an upload that doesn't finish is taken back", () => {
  const discarded = () => actions.discardUploadAction.mock.calls.map(([input]) => input.assetVersionId);
  const failed = (promise: Promise<unknown>) => promise.then(() => null, (err: Error) => err);

  it.each([
    ["the network fails", (xhr: FakeXhr) => xhr.fail()],
    ["storage refuses it", (xhr: FakeXhr) => xhr.finish(403)],
  ])("when %s", async (_why, end) => {
    const error = failed(upload());
    await settle();
    end(FakeXhr.made[0]);
    expect(await error).toBeInstanceOf(Error);
    expect(discarded()).toEqual(["version-1"]);
    expect(actions.confirmUploadCompletedAction).not.toHaveBeenCalled();
  });

  it("when it's cancelled while the bytes are sent", async () => {
    const controller = new AbortController();
    const error = failed(upload(controller.signal));
    await settle();
    controller.abort();
    expect(isUploadCancelled(await error)).toBe(true);
    expect(discarded()).toEqual(["version-1"]);
  });

  it("when it's cancelled before the server has answered: once it does", async () => {
    const answer = deferred<typeof granted>();
    actions.requestAssetUploadAction.mockReturnValue(answer.promise);
    const controller = new AbortController();
    const error = failed(upload(controller.signal));
    await settle();
    controller.abort();
    expect(isUploadCancelled(await error)).toBe(true);
    expect(discarded()).toEqual([]);
    answer.resolve(granted);
    await settle();
    expect(discarded()).toEqual(["version-1"]);
  });

  it("when the server refuses the file", async () => {
    actions.confirmUploadCompletedAction.mockResolvedValue({ success: false, error: "This file isn't a valid video." });
    const error = failed(upload());
    await settle();
    FakeXhr.made[0].finish(200);
    expect((await error)?.message).toBe("This file isn't a valid video.");
    expect(discarded()).toEqual(["version-1"]);
  });

  it("again later, when the connection that broke it is still down", async () => {
    vi.useFakeTimers();
    try {
      actions.discardUploadAction
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce({ success: false })
        .mockResolvedValue({ success: true });
      const error = failed(upload());
      await vi.advanceTimersByTimeAsync(0);
      FakeXhr.made[0].fail();
      expect(await error).toBeInstanceOf(Error);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(discarded()).toEqual(["version-1", "version-1", "version-1"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("but not one that worked, or whose outcome isn't known", async () => {
    const done = upload();
    await settle();
    FakeXhr.made[0].finish(200);
    await done;
    actions.confirmUploadCompletedAction.mockRejectedValue(new Error("connection lost"));
    const error = failed(upload());
    await settle();
    FakeXhr.made[1].finish(200);
    expect(await error).toBeInstanceOf(Error);
    expect(discarded()).toEqual([]);
  });
});

describe("photo thumbnails", () => {
  const thumbnailBlob = new Blob([new Uint8Array(40)], { type: "image/webp" });
  const grantedWithThumbnail = {
    ...granted,
    thumbnailUpload: { uploadUrl: "https://r2.example/thumb", uploadType: "presigned_put", headers: { "Content-Type": "image/webp" } },
  };
  const uploadPhoto = (extra: Record<string, unknown> = {}) =>
    directUploadMediaFile({
      workspaceId: "ws-1",
      projectId: "delivery-1",
      file: new File([new Uint8Array(128)], "still.jpg", { type: "image/jpeg" }),
      ...extra,
    });

  it("asks for a thumbnail, sends it first, then the original", async () => {
    makePhotoThumbnail.mockResolvedValue(thumbnailBlob);
    actions.requestAssetUploadAction.mockResolvedValue(grantedWithThumbnail);
    const done = uploadPhoto();
    await settle();
    expect(actions.requestAssetUploadAction).toHaveBeenCalledWith(expect.objectContaining({ thumbnailSizeBytes: 40 }));
    expect(FakeXhr.made).toHaveLength(1);
    FakeXhr.made[0].finish();
    await settle();
    expect(FakeXhr.made).toHaveLength(2);
    FakeXhr.made[1].finish();
    await expect(done).resolves.toMatchObject({ asset: { id: "asset-1" } });
    expect(actions.confirmUploadCompletedAction).toHaveBeenCalledWith({ assetVersionId: "version-1" });
  });

  it("carries on with the original when the thumbnail upload fails", async () => {
    makePhotoThumbnail.mockResolvedValue(thumbnailBlob);
    actions.requestAssetUploadAction.mockResolvedValue(grantedWithThumbnail);
    const done = uploadPhoto();
    await settle();
    FakeXhr.made[0].finish(403);
    await settle();
    FakeXhr.made[1].finish();
    await expect(done).resolves.toMatchObject({ asset: { id: "asset-1" } });
    expect(actions.discardUploadAction).not.toHaveBeenCalled();
  });

  it("asks for no thumbnail when none could be made", async () => {
    const done = uploadPhoto();
    await settle();
    expect(actions.requestAssetUploadAction.mock.calls[0][0].thumbnailSizeBytes).toBeUndefined();
    FakeXhr.made[0].finish();
    await done;
    expect(FakeXhr.made).toHaveLength(1);
  });

  it("makes none for videos, covers, hero or branding images", async () => {
    const video = upload();
    await settle();
    FakeXhr.made[0].finish();
    await video;
    for (const placement of ["cover", "hero", "branding"]) {
      const done = uploadPhoto({ projectId: "", placement });
      await settle();
      FakeXhr.made[FakeXhr.made.length - 1].finish();
      await done;
    }
    expect(makePhotoThumbnail).not.toHaveBeenCalled();
  });

  it("makes one for portfolio and project photos", async () => {
    for (const placement of ["portfolio", "project"]) {
      const done = uploadPhoto({ projectId: "", placement });
      await settle();
      FakeXhr.made[FakeXhr.made.length - 1].finish();
      await done;
    }
    expect(makePhotoThumbnail).toHaveBeenCalledTimes(2);
  });

  it("takes the upload back when cancelled while the thumbnail is sent", async () => {
    makePhotoThumbnail.mockResolvedValue(thumbnailBlob);
    actions.requestAssetUploadAction.mockResolvedValue(grantedWithThumbnail);
    const controller = new AbortController();
    const done = uploadPhoto({ signal: controller.signal });
    await settle();
    controller.abort();
    expect(isUploadCancelled(await done.catch((e) => e))).toBe(true);
    await settle();
    expect(actions.discardUploadAction).toHaveBeenCalledWith({ assetVersionId: "version-1" });
    expect(actions.confirmUploadCompletedAction).not.toHaveBeenCalled();
  });
});
