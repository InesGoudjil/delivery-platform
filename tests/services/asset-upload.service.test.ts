import { describe, expect, it, vi } from "vitest";
import { AssetUploadService, UploadRejectedError } from "@/core/services/asset-upload.service";
import { CloudflareR2StorageProvider } from "@/core/providers/storage/cloudflare-r2.provider";
import type { StoredObjectInfo, StreamVideoInfo } from "@/core/providers/storage";
import type { Asset, AssetVersion } from "@/core/entities/asset";
import { MAX_UPLOAD_BYTES } from "@/lib/validations/upload";

const WS = "10000000-0000-4000-8000-00000000000a";
const OTHER_WS = "10000000-0000-4000-8000-00000000000b";
const DEL = "30000000-0000-4000-8000-00000000000a";
const DEL_2 = "30000000-0000-4000-8000-00000000000c";
const OTHER_DEL = "30000000-0000-4000-8000-00000000000b";
const ASSET = "40000000-0000-4000-8000-0000000000a1";
const SAME_WS_ASSET = "40000000-0000-4000-8000-0000000000a2";
const FOREIGN_ASSET = "40000000-0000-4000-8000-0000000000b1";
const NEW_ASSET = "40000000-0000-4000-8000-0000000000e1";
const VERSION = "50000000-0000-4000-8000-0000000000a1";
const NEW_VERSION = "50000000-0000-4000-8000-0000000000e1";
const UID = "0123456789abcdef0123456789abcdef";
const FOREIGN_UID = "fedcba9876543210fedcba9876543210";

const KEY = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/1700000000000-cut.mp4`;
const FOREIGN_KEY = `private/workspaces/${OTHER_WS}/deliveries/${OTHER_DEL}/assets/${FOREIGN_ASSET}/v1/1-secret.mp4`;
const FOREIGN_IMAGE = `private/workspaces/${OTHER_WS}/deliveries/${OTHER_DEL}/assets/${FOREIGN_ASSET}/v1/1-still.jpg`;
const STREAM_MANIFEST = `https://videodelivery.net/${UID}/manifest/video.m3u8`;

function ascii(text: string): number[] {
  return Array.from(text, (c) => c.charCodeAt(0));
}
function padded(values: number[]): Uint8Array {
  const out = [...values];
  while (out.length < 64) out.push(0);
  return Uint8Array.from(out);
}
const MP4_START = padded([0, 0, 0, 0x20, ...ascii("ftypisom"), 0, 0, 2, 0, ...ascii("isomiso2avc1mp41")]);
const JPEG_START = padded([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...ascii("JFIF")]);
const HTML_START = padded(ascii("<!DOCTYPE html><html><script>fetch('/api/media/x')</script>"));
const WEBP_START = padded([...ascii("RIFF"), 0x24, 0, 0, 0, ...ascii("WEBPVP8 ")]);
const SVG_START = padded(ascii('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'));

function makeAsset(overrides: Partial<Asset> = {}): Asset {
  return {
    id: ASSET,
    workspaceId: WS,
    deliveryId: DEL,
    title: "Cut",
    type: "video",
    sortOrder: 0,
    isArchived: false,
    isApproved: false,
    isPortfolio: false,
    aspectRatio: "16:9",
    category: "film",
    viewsCount: 0,
    createdAt: "2026-11-01T00:00:00Z",
    updatedAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

function makeVersion(overrides: Partial<AssetVersion> = {}): AssetVersion {
  return {
    id: VERSION,
    assetId: ASSET,
    versionNumber: 1,
    label: "V1",
    rawFileUrl: KEY,
    hlsManifestUrl: null,
    thumbnailUrl: null,
    fileSizeBytes: 2048,
    durationSeconds: null,
    transcodingStatus: "pending",
    isActiveVersion: false,
    createdAt: "2026-11-01T00:00:00Z",
    ...overrides,
  };
}

interface Setup {
  asset?: Asset;
  versions?: AssetVersion[];
  head?: StoredObjectInfo | null;
  firstBytes?: Uint8Array;
  streamVideo?: StreamVideoInfo | null;
  /** Per-key answers (the thumbnail lives under its own key); other keys use head / firstBytes. */
  headByKey?: Record<string, StoredObjectInfo | null>;
  bytesByKey?: Record<string, Uint8Array>;
}

function setup(options: Setup = {}) {
  // Real key layout and signing, no network.
  const r2 = new CloudflareR2StorageProvider({
    publicBucket: "media-public",
    privateBucket: "media-private",
    accessKeyId: "AKIDEXAMPLE",
    secretAccessKey: "test-secret",
    endpoint: "https://account.r2.cloudflarestorage.com",
  });

  const storage = {
    providerName: "composite_cloudflare",
    createDirectUploadUrl: vi.fn((params: any) => r2.createDirectUploadUrl(params)),
    getPlaybackInfo: vi.fn(),
    getAssetStatus: vi.fn(),
    deleteAsset: vi.fn().mockResolvedValue(undefined),
    getSecurePlaybackUrl: vi.fn(async (key: string) => `https://account.r2.cloudflarestorage.com/media-private/${key}?X-Amz-Signature=x`),
    headObject: vi.fn(async (key: string) =>
      options.headByKey && key in options.headByKey
        ? options.headByKey[key]
        : options.head === undefined
          ? { sizeBytes: 2048, contentType: "video/mp4" }
          : options.head
    ),
    readObjectStart: vi.fn(async (key: string) => options.bytesByKey?.[key] ?? options.firstBytes ?? MP4_START),
    getStreamVideo: vi.fn(
      async (_uid: string): Promise<StreamVideoInfo | null> => (options.streamVideo === undefined ? null : options.streamVideo)
    ),
    copyFromUrl: vi.fn(async (_sourceUrl: string, _metadata?: any) => ({ uid: UID, status: "queued" })),
    putObjectStream: vi.fn().mockResolvedValue(undefined),
  };

  const assets = new Map<string, Asset>([
    [ASSET, options.asset ?? makeAsset()],
    [SAME_WS_ASSET, makeAsset({ id: SAME_WS_ASSET })],
    [FOREIGN_ASSET, makeAsset({ id: FOREIGN_ASSET, workspaceId: OTHER_WS, deliveryId: OTHER_DEL })],
  ]);
  const versions = new Map<string, AssetVersion>((options.versions ?? [makeVersion()]).map((v) => [v.id, v]));

  const workspaceRepo = {
    findById: vi.fn(async (id: string) => (id === WS ? { id: WS, storageUsedBytes: 0 } : id === OTHER_WS ? { id: OTHER_WS } : null)),
    findBySlug: vi.fn(),
  };
  const deliveries: Record<string, { id: string; workspaceId: string }> = {
    [DEL]: { id: DEL, workspaceId: WS },
    [DEL_2]: { id: DEL_2, workspaceId: WS },
    [OTHER_DEL]: { id: OTHER_DEL, workspaceId: OTHER_WS },
  };
  const deliveryRepo = {
    findById: vi.fn(async (id: string) => deliveries[id] ?? null),
    findByShareToken: vi.fn(async () => deliveries[DEL]),
  };
  const assetRepo = {
    findById: vi.fn(async (id: string) => assets.get(id) ?? null),
    create: vi.fn(async (dto: any) =>
      makeAsset({ id: NEW_ASSET, ...dto, deliveryId: dto.deliveryId ?? null, isPortfolio: dto.deliveryId ? false : Boolean(dto.isPortfolio) })
    ),
    delete: vi.fn().mockResolvedValue(undefined),
    listByDeliveryId: vi.fn(async () => []),
    listUnassignedByWorkspaceId: vi.fn(async () => []),
    update: vi.fn(async (id: string, data: Partial<Asset>) => ({ ...(assets.get(id) ?? makeAsset({ id })), ...data })),
    setAspectRatioIfUnset: vi.fn().mockResolvedValue(true),
  };
  const versionRepo = {
    findById: vi.fn(async (id: string) => versions.get(id) ?? null),
    listByAssetId: vi.fn(async () => []),
    create: vi.fn(async (dto: any) => makeVersion({ id: NEW_VERSION, ...dto })),
    update: vi.fn(async (id: string, data: Partial<AssetVersion>) => ({ ...(versions.get(id) ?? makeVersion({ id })), ...data })),
    setActiveVersion: vi.fn().mockResolvedValue(undefined),
    deleteUnconfirmed: vi.fn(async (_id: string, _state: string) => true),
    listByStreamUid: vi.fn(async () => Array.from(versions.values())),
  };
  const subscriptionService = {
    getEntitlements: vi.fn(async () => ({ limits: { storageBytesMax: 100 * 1024 ** 3, storageGbMax: 100 } })),
  };

  const service = new AssetUploadService(
    storage as any,
    workspaceRepo as any,
    deliveryRepo as any,
    assetRepo as any,
    versionRepo as any,
    {} as any,
    {} as any,
    undefined,
    subscriptionService as any
  );
  return { service, storage, assetRepo, versionRepo, deliveryRepo, subscriptionService };
}

/** Every argument any storage call received, flattened to strings. */
function storageArguments(storage: Record<string, any>): string {
  return Object.values(storage)
    .filter((fn) => typeof fn === "function" && "mock" in fn)
    .flatMap((fn: any) => fn.mock.calls.flat())
    .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
    .join("\n");
}

const deliveryUpload = {
  workspaceId: WS,
  projectId: DEL,
  title: "Cut",
  filename: "cut.mp4",
  fileSizeBytes: 2048,
  contentType: "video/mp4",
  assetType: "video" as const,
};

describe("AssetUploadService.requestAssetUpload", () => {
  it("decides where the file goes and records it on an inactive, pending version", async () => {
    const { service, storage, versionRepo, assetRepo } = setup();
    const result = await service.requestAssetUpload(deliveryUpload);

    expect(storage.createDirectUploadUrl.mock.calls[0][0]).toMatchObject({
      workspaceId: WS,
      deliveryId: DEL,
      assetId: NEW_ASSET,
      versionNumber: 1,
      isPublic: false,
      contentType: "video/mp4",
      fileSizeBytes: 2048,
    });
    expect(result.directUpload.providerUid).toMatch(
      new RegExp(`^private/workspaces/${WS}/deliveries/${DEL}/assets/${NEW_ASSET}/v1/\\d+-cut\\.mp4$`)
    );
    expect(new URL(result.directUpload.uploadUrl).searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(versionRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        assetId: NEW_ASSET,
        rawFileUrl: result.directUpload.providerUid,
        fileSizeBytes: 2048,
        transcodingStatus: "pending",
        isActiveVersion: false,
      })
    );
    expect(assetRepo.create).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: WS, deliveryId: DEL, isPortfolio: false }));
  });

  it("refuses a file id from another workspace", async () => {
    const { service, storage, versionRepo } = setup();
    await expect(service.requestAssetUpload({ ...deliveryUpload, projectId: "", assetId: FOREIGN_ASSET })).rejects.toThrow(
      "File not found in this workspace."
    );
    await expect(service.requestAssetUpload({ ...deliveryUpload, assetId: "../../x" })).rejects.toThrow("File not found");
    expect(storage.createDirectUploadUrl).not.toHaveBeenCalled();
    expect(versionRepo.create).not.toHaveBeenCalled();
  });

  it("refuses an unknown or foreign delivery instead of making the upload public", async () => {
    const { service, storage, assetRepo } = setup();
    for (const projectId of ["30000000-0000-4000-8000-0000000000ff", "del_1", "share-token-a", OTHER_DEL]) {
      await expect(service.requestAssetUpload({ ...deliveryUpload, projectId }), projectId).rejects.toThrow(
        "Delivery not found in this workspace."
      );
    }
    expect(assetRepo.create).not.toHaveBeenCalled();
    expect(storage.createDirectUploadUrl).not.toHaveBeenCalled();
  });

  it("ignores client fields that would set visibility, ids, versions or placement", async () => {
    const { service, storage, versionRepo } = setup();
    await service.requestAssetUpload({
      ...deliveryUpload,
      placement: "portfolio",
      isPublic: true,
      metadata: { isPublic: "true", assetId: FOREIGN_ASSET, versionNumber: "99", assetVersionId: "x", category: "branding" },
    } as any);

    const params = storage.createDirectUploadUrl.mock.calls[0][0];
    expect(params).toMatchObject({ isPublic: false, assetId: NEW_ASSET, versionNumber: 1, deliveryId: DEL });
    expect(params.placement).toBeUndefined();
    expect(params).not.toHaveProperty("metadata");
    expect(versionRepo.create.mock.calls[0][0].rawFileUrl).toMatch(/^private\//);
  });

  it("refuses disallowed file types and sizes before creating anything", async () => {
    const { service, assetRepo, storage } = setup();
    const attempts = [
      { filename: "logo.svg", assetType: "photo_gallery" as const, contentType: "image/svg+xml" },
      { filename: "page.html", assetType: "video" as const, contentType: "text/html" },
      { filename: "cut.mp4", assetType: "video" as const, contentType: "text/html" },
      { filename: "cut.mp4", assetType: "photo_gallery" as const, contentType: "video/mp4" },
    ];
    for (const attempt of attempts) {
      await expect(service.requestAssetUpload({ ...deliveryUpload, ...attempt }), attempt.filename).rejects.toThrow();
    }
    await expect(service.requestAssetUpload({ ...deliveryUpload, fileSizeBytes: MAX_UPLOAD_BYTES + 1 })).rejects.toThrow(
      "Files can be at most 5 GB."
    );
    expect(assetRepo.create).not.toHaveBeenCalled();
    expect(storage.createDirectUploadUrl).not.toHaveBeenCalled();
  });

  it("keeps a new version in its file's delivery and type", async () => {
    const { service, storage } = setup();
    await service.requestAssetUpload({ ...deliveryUpload, projectId: "", assetId: ASSET });
    expect(storage.createDirectUploadUrl.mock.calls[0][0]).toMatchObject({ deliveryId: DEL, isPublic: false, assetId: ASSET });

    await expect(service.requestAssetUpload({ ...deliveryUpload, projectId: DEL_2, assetId: ASSET })).rejects.toThrow(
      "different delivery"
    );
    await expect(
      service.requestAssetUpload({ ...deliveryUpload, assetId: ASSET, filename: "still.jpg", contentType: "image/jpeg", assetType: "photo_gallery" })
    ).rejects.toThrow("Videos must be");
  });

  it("refuses a new version for a file in Trash", async () => {
    const { service } = setup({ asset: makeAsset({ isArchived: true }) });
    await expect(service.requestAssetUpload({ ...deliveryUpload, assetId: ASSET })).rejects.toThrow("Trash");
  });

  it("makes only the portfolio upload flow a standalone portfolio piece", async () => {
    const outside = { ...deliveryUpload, projectId: "" };
    const cases: Array<[any, boolean]> = [
      [{ ...outside, placement: "portfolio" }, true],
      [{ ...outside, placement: "project" }, false],
      [{ ...outside, placement: "hero" }, false],
      [{ ...outside, placement: "cover", filename: "c.jpg", contentType: "image/jpeg", assetType: "photo_gallery" }, false],
      [outside, false],
      [{ ...deliveryUpload, placement: "portfolio" }, false],
    ];
    for (const [dto, expected] of cases) {
      const { service, assetRepo, versionRepo } = setup();
      await service.requestAssetUpload(dto);
      expect(assetRepo.create.mock.calls[0][0].isPortfolio, JSON.stringify(dto.placement)).toBe(expected);
      expect(versionRepo.create.mock.calls[0][0].rawFileUrl.includes("/portfolio/standalone/")).toBe(expected);
    }
  });

  it("removes the file it created when the upload can't be prepared", async () => {
    const { service, storage, assetRepo } = setup();
    storage.createDirectUploadUrl.mockRejectedValueOnce(new Error("R2 down"));
    await expect(service.requestAssetUpload(deliveryUpload)).rejects.toThrow("R2 down");
    expect(assetRepo.delete).toHaveBeenCalledWith(NEW_ASSET);

    storage.createDirectUploadUrl.mockRejectedValueOnce(new Error("R2 down"));
    await expect(service.requestAssetUpload({ ...deliveryUpload, assetId: ASSET })).rejects.toThrow("R2 down");
    expect(assetRepo.delete).not.toHaveBeenCalledWith(ASSET);
  });
});

describe("AssetUploadService.confirmUploadCompleted", () => {
  it("uses only the location stored at request time; a planted location is ignored", async () => {
    const { service, storage, versionRepo } = setup();
    const confirmed = await service.confirmUploadCompleted({
      assetVersionId: VERSION,
      providerUid: FOREIGN_KEY,
      fileSizeBytes: 1,
    } as any);

    expect(storage.headObject).toHaveBeenCalledWith(KEY);
    expect(storage.readObjectStart).toHaveBeenCalledWith(KEY, expect.any(Number));
    expect(storage.getSecurePlaybackUrl).toHaveBeenCalledWith(KEY, false, 86400);
    expect(storageArguments(storage)).not.toContain(OTHER_WS);

    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, {
      hlsManifestUrl: STREAM_MANIFEST,
      thumbnailUrl: expect.stringContaining(`/${UID}/thumbnails/`),
      fileSizeBytes: 2048,
      durationSeconds: null,
      transcodingStatus: "processing",
    });
    expect(versionRepo.setActiveVersion).toHaveBeenCalledWith(ASSET, VERSION);
    expect(confirmed.isActiveVersion).toBe(true);
    expect(storage.copyFromUrl.mock.calls[0][1]).toMatchObject({
      creator: WS,
      meta: { workspaceId: WS, assetId: ASSET, assetVersionId: VERSION, r2Key: KEY },
    });
  });

  it("never touches a stored key outside the file's workspace", async () => {
    const { service, storage, versionRepo } = setup({ versions: [makeVersion({ rawFileUrl: FOREIGN_KEY })] });
    await expect(service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toBeInstanceOf(UploadRejectedError);
    expect(storage.headObject).not.toHaveBeenCalled();
    expect(storage.getSecurePlaybackUrl).not.toHaveBeenCalled();
    expect(storage.copyFromUrl).not.toHaveBeenCalled();
    expect(storage.deleteAsset).not.toHaveBeenCalled();
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, { transcodingStatus: "failed" });
    expect(versionRepo.setActiveVersion).not.toHaveBeenCalled();
  });

  it("rejects an object whose size isn't the announced one, deletes it and marks the version failed", async () => {
    const { service, storage, versionRepo } = setup({ head: { sizeBytes: 4096, contentType: "video/mp4" } });
    await expect(service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toThrow("isn't the size");
    expect(storage.deleteAsset).toHaveBeenCalledWith(KEY);
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, { transcodingStatus: "failed" });
    expect(versionRepo.setActiveVersion).not.toHaveBeenCalled();
  });

  it("rejects an object with the wrong content type", async () => {
    const { service, storage } = setup({ head: { sizeBytes: 2048, contentType: "text/html" } });
    await expect(service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toThrow("wrong content type");
    expect(storage.deleteAsset).toHaveBeenCalledWith(KEY);
  });

  it("rejects HTML or SVG uploaded as a video or image", async () => {
    const video = setup({ firstBytes: HTML_START });
    await expect(video.service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toThrow("isn't a valid video");
    expect(video.storage.deleteAsset).toHaveBeenCalledWith(KEY);
    expect(video.storage.copyFromUrl).not.toHaveBeenCalled();

    const photoKey = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/1-still.png`;
    const photo = setup({
      asset: makeAsset({ type: "photo_gallery" }),
      versions: [makeVersion({ rawFileUrl: photoKey, thumbnailUrl: photoKey })],
      head: { sizeBytes: 2048, contentType: "image/png" },
      firstBytes: SVG_START,
    });
    await expect(photo.service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toThrow("isn't a valid image");
    expect(photo.storage.deleteAsset).toHaveBeenCalledWith(photoKey);
  });

  it("confirms a real image as ready, using the image as its thumbnail", async () => {
    const photoKey = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/1-still.jpg`;
    const { service, storage, versionRepo } = setup({
      asset: makeAsset({ type: "photo_gallery" }),
      versions: [makeVersion({ rawFileUrl: photoKey, thumbnailUrl: photoKey })],
      head: { sizeBytes: 2048, contentType: "image/jpeg" },
      firstBytes: JPEG_START,
    });
    await service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ thumbnailUrl: photoKey, transcodingStatus: "ready" }));
    expect(storage.copyFromUrl).not.toHaveBeenCalled();
  });

  it("keeps the version pending when the object hasn't arrived yet", async () => {
    const { service, storage, versionRepo } = setup({ head: null });
    const attempt = service.confirmUploadCompleted({ assetVersionId: VERSION });
    await expect(attempt).rejects.toThrow("wasn't found");
    await expect(attempt).rejects.not.toBeInstanceOf(UploadRejectedError);
    expect(versionRepo.update).not.toHaveBeenCalled();
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("is idempotent once confirmed, and refuses rejected uploads", async () => {
    const ready = setup({ versions: [makeVersion({ transcodingStatus: "ready", isActiveVersion: true })] });
    await expect(ready.service.confirmUploadCompleted({ assetVersionId: VERSION })).resolves.toMatchObject({ id: VERSION });
    expect(ready.storage.headObject).not.toHaveBeenCalled();

    const failed = setup({ versions: [makeVersion({ transcodingStatus: "failed" })] });
    await expect(failed.service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toThrow("rejected");
  });

  it("refuses locations it can't verify", async () => {
    const { service, storage } = setup({ versions: [makeVersion({ rawFileUrl: "https://evil.example/cut.mp4" })] });
    await expect(service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toBeInstanceOf(UploadRejectedError);
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("checks a direct Stream upload against the video created at request time", async () => {
    const streamVersion = makeVersion({ rawFileUrl: STREAM_MANIFEST, hlsManifestUrl: STREAM_MANIFEST });
    const foreign = setup({
      versions: [streamVersion],
      streamVideo: { uid: UID, creator: OTHER_WS, workspaceId: OTHER_WS, sizeBytes: 10, durationSeconds: 5, width: null, height: null, status: "ready" },
    });
    await expect(foreign.service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toBeInstanceOf(UploadRejectedError);
    expect(foreign.storage.deleteAsset).not.toHaveBeenCalled();

    const own = setup({
      versions: [streamVersion],
      streamVideo: { uid: UID, creator: WS, workspaceId: WS, sizeBytes: 1000, durationSeconds: 42, width: null, height: null, status: "ready" },
    });
    await own.service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(own.storage.getStreamVideo).toHaveBeenCalledWith(UID);
    expect(own.versionRepo.update).toHaveBeenCalledWith(
      VERSION,
      expect.objectContaining({ fileSizeBytes: 1000, durationSeconds: 42, transcodingStatus: "ready" })
    );
    expect(own.versionRepo.setActiveVersion).toHaveBeenCalledWith(ASSET, VERSION);
  });
});

describe("AssetUploadService.deleteStoredFiles", () => {
  it("deletes only the file's own objects and its own workspace's Stream videos", async () => {
    const ownThumb = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/thumbnails/1-thumbnail.jpg`;
    const otherFilesImage = `https://pub.example.com/public/workspaces/${WS}/portfolio/stills/${SAME_WS_ASSET}/v1/1-x.jpg`;
    const versions = [
      makeVersion({ id: "v1", rawFileUrl: KEY, thumbnailUrl: otherFilesImage }),
      makeVersion({ id: "v2", rawFileUrl: FOREIGN_KEY, thumbnailUrl: `/api/media/${FOREIGN_IMAGE}` }),
      makeVersion({ id: "v3", rawFileUrl: KEY.replace("/v1/", "/v3/"), hlsManifestUrl: STREAM_MANIFEST, thumbnailUrl: ownThumb }),
      makeVersion({ id: "v4", rawFileUrl: `https://videodelivery.net/${FOREIGN_UID}/manifest/video.m3u8` }),
      makeVersion({ id: "v5", assetId: SAME_WS_ASSET, rawFileUrl: KEY.replace(ASSET, SAME_WS_ASSET) }),
    ];
    const { service, storage } = setup();
    storage.getStreamVideo.mockImplementation(async (uid: string) =>
      uid === UID
        ? { uid, creator: WS, workspaceId: WS, sizeBytes: 1, durationSeconds: 1, width: null, height: null, status: "ready" as const }
        : { uid, creator: OTHER_WS, workspaceId: OTHER_WS, sizeBytes: 1, durationSeconds: 1, width: null, height: null, status: "ready" as const }
    );

    const result = await service.deleteStoredFiles(makeAsset(), versions);

    const deletedTargets = storage.deleteAsset.mock.calls.map((call: any[]) => call[0]).sort();
    expect(deletedTargets).toEqual([KEY, KEY.replace("/v1/", "/v3/"), UID, ownThumb].sort());
    expect(storageArguments({ deleteAsset: storage.deleteAsset })).not.toContain(OTHER_WS);
    expect(result).toEqual({ deleted: 4, skipped: 4 });
  });
});

describe("AssetUploadService.setVersionThumbnail", () => {
  const ownImage = `private/workspaces/${WS}/deliveries/${DEL}/assets/${SAME_WS_ASSET}/v1/1-still.jpg`;

  it("refuses another workspace's files, foreign Stream videos and outside URLs, changing nothing", async () => {
    const { service, versionRepo } = setup();
    const siblings = [makeVersion({ hlsManifestUrl: STREAM_MANIFEST })];
    for (const value of [
      FOREIGN_IMAGE,
      `/api/media/${FOREIGN_IMAGE}`,
      `https://account.r2.cloudflarestorage.com/media-private/${FOREIGN_IMAGE}?X-Amz-Signature=x`,
      `https://videodelivery.net/${FOREIGN_UID}/thumbnails/thumbnail.jpg`,
      "https://example.com/cover.jpg",
      "javascript:alert(1)",
      "//evil.example/x.jpg",
    ]) {
      await expect(service.setVersionThumbnail(makeAsset(), makeVersion(), value, siblings), value).rejects.toThrow();
    }
    expect(versionRepo.update).not.toHaveBeenCalled();
  });

  it("accepts an image of the same workspace, or a frame of the file's own video", async () => {
    const { service, versionRepo } = setup();
    const siblings = [makeVersion({ hlsManifestUrl: STREAM_MANIFEST })];

    await service.setVersionThumbnail(makeAsset(), makeVersion(), `/api/media/${ownImage}`, siblings);
    expect(versionRepo.update).toHaveBeenLastCalledWith(VERSION, { thumbnailUrl: ownImage });

    await service.setVersionThumbnail(makeAsset(), makeVersion(), `https://videodelivery.net/${UID}/thumbnails/thumbnail.jpg?time=4s`, siblings);
    expect(versionRepo.update).toHaveBeenLastCalledWith(VERSION, { thumbnailUrl: expect.stringContaining(`/${UID}/thumbnails/`) });
  });

  it("keeps a portfolio file's thumbnail public, and ignores unchanged values and UI placeholders", async () => {
    const { service, versionRepo } = setup();
    const portfolioAsset = makeAsset({ deliveryId: null, isPortfolio: true });
    await expect(service.setVersionThumbnail(portfolioAsset, makeVersion(), ownImage, [])).rejects.toThrow("public image");

    const current = makeVersion({ thumbnailUrl: ownImage });
    expect(await service.setVersionThumbnail(makeAsset(), current, `/api/media/${ownImage}`, [])).toEqual({
      thumbnailUrl: ownImage,
      changed: false,
    });
    expect(await service.setVersionThumbnail(makeAsset(), current, "/images/hero.jpg", [])).toMatchObject({ changed: false });
    expect(versionRepo.update).not.toHaveBeenCalled();
  });

  it("stores a cropped image under the file's own prefix, and refuses SVG or non-image data", async () => {
    const { service, storage, versionRepo } = setup();
    const jpegDataUrl = `data:image/jpeg;base64,${Buffer.from(JPEG_START).toString("base64")}`;

    await service.setVersionThumbnail(makeAsset(), makeVersion(), jpegDataUrl, []);
    const [key, body, contentType] = storage.putObjectStream.mock.calls[0];
    expect(key).toMatch(new RegExp(`^private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/thumbnails/\\d+-thumbnail\\.jpg$`));
    expect(Buffer.from(body)).toEqual(Buffer.from(JPEG_START));
    expect(contentType).toBe("image/jpeg");
    expect(versionRepo.update).toHaveBeenLastCalledWith(VERSION, { thumbnailUrl: key });

    for (const dataUrl of [
      `data:image/svg+xml;base64,${Buffer.from(SVG_START).toString("base64")}`,
      `data:image/png;base64,${Buffer.from(HTML_START).toString("base64")}`,
      "data:text/html,<script>alert(1)</script>",
    ]) {
      await expect(service.setVersionThumbnail(makeAsset(), makeVersion(), dataUrl, []), dataUrl.slice(0, 20)).rejects.toThrow();
    }
    expect(storage.putObjectStream).toHaveBeenCalledTimes(1);
  });
});

describe("AssetUploadService.handleTranscodeWebhook", () => {
  const ready: StreamVideoInfo = { uid: UID, creator: WS, workspaceId: WS, sizeBytes: 10, durationSeconds: 61, width: null, height: null, status: "ready" };

  it("finds the version by the Stream UID stored on it, not by the payload's metadata", async () => {
    const confirmed = makeVersion({ transcodingStatus: "processing", isActiveVersion: true, hlsManifestUrl: STREAM_MANIFEST });
    const { service, versionRepo } = setup({ versions: [confirmed], streamVideo: ready });

    const result = await service.handleTranscodeWebhook({
      uid: UID,
      meta: { assetVersionId: NEW_VERSION, versionId: NEW_VERSION },
      readyToStream: true,
    });

    expect(result).toEqual({ updated: 1 });
    expect(versionRepo.listByStreamUid).toHaveBeenCalledWith(UID);
    expect(versionRepo.update).toHaveBeenCalledTimes(1);
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, {
      hlsManifestUrl: STREAM_MANIFEST,
      thumbnailUrl: expect.stringContaining(`/${UID}/thumbnails/`),
      durationSeconds: 61,
      transcodingStatus: "ready",
    });
  });

  it("leaves pending uploads to the confirm step, keeps picked thumbnails, and ignores other workspaces' videos", async () => {
    const pending = makeVersion({ hlsManifestUrl: STREAM_MANIFEST });
    const pendingSetup = setup({ versions: [pending], streamVideo: ready });
    expect(await pendingSetup.service.handleTranscodeWebhook({ uid: UID })).toEqual({ updated: 0 });

    const picked = makeVersion({
      transcodingStatus: "processing",
      hlsManifestUrl: STREAM_MANIFEST,
      thumbnailUrl: `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/thumbnails/1-thumbnail.jpg`,
    });
    const pickedSetup = setup({ versions: [picked], streamVideo: ready });
    await pickedSetup.service.handleTranscodeWebhook({ uid: UID });
    expect(pickedSetup.versionRepo.update.mock.calls[0][1]).not.toHaveProperty("thumbnailUrl");

    const foreign = setup({ versions: [picked], streamVideo: { ...ready, creator: OTHER_WS, workspaceId: OTHER_WS } });
    expect(await foreign.service.handleTranscodeWebhook({ uid: UID })).toEqual({ updated: 0 });
  });

  it("ignores payloads without a valid Stream UID", async () => {
    const { service, versionRepo } = setup();
    for (const payload of [{ uid: "../../x" }, { uid: `${UID}/../x` }, {}, null]) {
      expect(await service.handleTranscodeWebhook(payload)).toEqual({ updated: 0 });
    }
    expect(versionRepo.listByStreamUid).not.toHaveBeenCalled();
  });
});

describe("AssetUploadService file sizes", () => {
  const readyWithSize: StreamVideoInfo = {
    uid: UID,
    creator: WS,
    workspaceId: WS,
    sizeBytes: 10,
    durationSeconds: 61,
    width: 1080,
    height: 1920,
    status: "ready",
  };

  it("stores the pixel size the uploader read on the new version, only when both sides are known", async () => {
    const both = setup();
    await both.service.requestAssetUpload({ ...deliveryUpload, width: 3840, height: 1608 });
    expect(both.versionRepo.create).toHaveBeenCalledWith(expect.objectContaining({ width: 3840, height: 1608 }));

    const oneSide = setup();
    await oneSide.service.requestAssetUpload({ ...deliveryUpload, width: 3840 });
    expect(oneSide.versionRepo.create).toHaveBeenCalledWith(expect.objectContaining({ width: null, height: null }));
  });

  it("makes the file's ratio follow a confirmed new version with a different shape", async () => {
    const { service, assetRepo } = setup({ versions: [makeVersion({ versionNumber: 2, width: 1080, height: 1920 })] });
    await service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(assetRepo.update).toHaveBeenCalledWith(ASSET, { aspectRatio: "9:16" });
  });

  it("keeps the ratio for a first version (chosen or detected at upload) and for the same shape", async () => {
    const first = setup({ versions: [makeVersion({ width: 1080, height: 1920 })] });
    await first.service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(first.assetRepo.update).not.toHaveBeenCalled();

    const same = setup({ versions: [makeVersion({ versionNumber: 2, width: 1920, height: 1080 })] });
    await same.service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(same.assetRepo.update).not.toHaveBeenCalled();
  });

  it("fills a missing size from Stream and sets the file's ratio only if none is stored", async () => {
    const confirmed = makeVersion({ transcodingStatus: "processing", isActiveVersion: true, hlsManifestUrl: STREAM_MANIFEST });
    const { service, versionRepo, assetRepo } = setup({ versions: [confirmed], streamVideo: readyWithSize });
    await service.handleTranscodeWebhook({ uid: UID });
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ width: 1080, height: 1920 }));
    expect(assetRepo.setAspectRatioIfUnset).toHaveBeenCalledWith(ASSET, "9:16");
  });

  it("never replaces a size the uploader read, and leaves an older version's file ratio alone", async () => {
    const known = makeVersion({
      transcodingStatus: "processing",
      isActiveVersion: true,
      hlsManifestUrl: STREAM_MANIFEST,
      width: 1920,
      height: 1080,
    });
    const knownSetup = setup({ versions: [known], streamVideo: readyWithSize });
    await knownSetup.service.handleTranscodeWebhook({ uid: UID });
    expect(knownSetup.versionRepo.update.mock.calls[0][1]).not.toHaveProperty("width");
    expect(knownSetup.assetRepo.setAspectRatioIfUnset).not.toHaveBeenCalled();

    const older = makeVersion({ transcodingStatus: "processing", isActiveVersion: false, hlsManifestUrl: STREAM_MANIFEST });
    const olderSetup = setup({ versions: [older], streamVideo: readyWithSize });
    await olderSetup.service.handleTranscodeWebhook({ uid: UID });
    expect(olderSetup.versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ width: 1080, height: 1920 }));
    expect(olderSetup.assetRepo.setAspectRatioIfUnset).not.toHaveBeenCalled();
  });
});

describe("AssetUploadService delivery covers", () => {
  const COVER_PREFIX = `private/workspaces/${WS}/deliveries/${DEL}/cover/`;
  const COVER_KEY = `${COVER_PREFIX}60000000-0000-4000-8000-0000000000c1/1700000000000-Banner.jpg`;
  const JPEG_HEAD = { sizeBytes: 2048, contentType: "image/jpeg" };
  const coverRequest = {
    workspaceId: WS,
    deliveryId: DEL,
    filename: "Banner.jpg",
    fileSizeBytes: 2048,
    contentType: "image/jpeg",
  };
  const coverConfirm = { workspaceId: WS, deliveryId: DEL, location: COVER_KEY };

  it("hands out a presigned PUT for a new private object under the delivery's cover prefix, creating no file", async () => {
    const { service, storage, assetRepo, versionRepo } = setup();
    const ticket = await service.requestDeliveryCoverUpload(coverRequest);

    expect(ticket.location).toMatch(new RegExp(`^${COVER_PREFIX}[0-9a-f-]{36}/\\d+-Banner\\.jpg$`));
    expect(ticket.directUpload).toMatchObject({
      uploadType: "presigned_put",
      providerUid: ticket.location,
      headers: { "Content-Type": "image/jpeg" },
    });
    expect(new URL(ticket.directUpload.uploadUrl).pathname).toBe(`/media-private/${ticket.location}`);
    expect(storage.createDirectUploadUrl.mock.calls[0][0]).toMatchObject({
      workspaceId: WS,
      deliveryId: DEL,
      isPublic: false,
      placement: "cover",
      contentType: "image/jpeg",
      fileSizeBytes: 2048,
    });
    expect(assetRepo.create).not.toHaveBeenCalled();
    expect(versionRepo.create).not.toHaveBeenCalled();

    // Every cover is a new object.
    expect((await service.requestDeliveryCoverUpload(coverRequest)).location).not.toBe(ticket.location);
  });

  it("refuses another workspace's delivery, files that aren't banner images, covers over 10 MB and a full quota", async () => {
    const { service, storage, subscriptionService } = setup();
    await expect(service.requestDeliveryCoverUpload({ ...coverRequest, deliveryId: OTHER_DEL })).rejects.toThrow("Delivery not found");
    await expect(service.requestDeliveryCoverUpload({ ...coverRequest, workspaceId: "../x" })).rejects.toThrow("Workspace not found");
    for (const filename of ["cut.mp4", "logo.svg", "page.html", "photo.heic", "scan.tiff", "banner"]) {
      await expect(service.requestDeliveryCoverUpload({ ...coverRequest, filename, contentType: null })).rejects.toThrow(
        "JPG, PNG or WebP"
      );
    }
    await expect(service.requestDeliveryCoverUpload({ ...coverRequest, contentType: "text/html" })).rejects.toThrow("doesn't match");
    await expect(service.requestDeliveryCoverUpload({ ...coverRequest, fileSizeBytes: 10 * 1024 * 1024 + 1 })).rejects.toThrow("10 MB");

    subscriptionService.getEntitlements.mockResolvedValueOnce({ limits: { storageBytesMax: 1024, storageGbMax: 0 } });
    await expect(service.requestDeliveryCoverUpload(coverRequest)).rejects.toThrow("Storage quota exceeded");

    expect(storage.createDirectUploadUrl).not.toHaveBeenCalled();
  });

  it("confirms a real image under the delivery's cover prefix and returns it to store", async () => {
    const { service, storage } = setup({ head: JPEG_HEAD, firstBytes: JPEG_START });
    await expect(service.confirmDeliveryCoverUpload(coverConfirm)).resolves.toBe(COVER_KEY);
    expect(storage.headObject).toHaveBeenCalledWith(COVER_KEY);
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("never touches a location that isn't one of this delivery's covers", async () => {
    const { service, storage } = setup({ head: JPEG_HEAD, firstBytes: JPEG_START });
    const others = [
      `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/1-still.jpg`,
      `private/workspaces/${WS}/deliveries/${DEL_2}/cover/c/1-Banner.jpg`,
      `private/workspaces/${OTHER_WS}/deliveries/${OTHER_DEL}/cover/c/1-Banner.jpg`,
      `public/workspaces/${WS}/portfolio/covers/${ASSET}/1-Banner.jpg`,
      `${COVER_PREFIX}../assets/${ASSET}/v1/1-cut.mp4`,
      "https://images.example/cover.jpg",
      "data:image/jpeg;base64,/9j/4AAQ",
      "/api/mock-upload/../../etc",
    ];
    for (const location of others) {
      await expect(service.confirmDeliveryCoverUpload({ ...coverConfirm, location })).rejects.toBeInstanceOf(UploadRejectedError);
    }
    expect(storage.headObject).not.toHaveBeenCalled();
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("deletes and refuses an object that isn't a banner image: HTML, SVG or video bytes, wrong type, empty or too big", async () => {
    const cases = [
      { head: JPEG_HEAD, firstBytes: HTML_START, error: "isn't a valid image" },
      { head: JPEG_HEAD, firstBytes: SVG_START, error: "isn't a valid image" },
      { head: JPEG_HEAD, firstBytes: MP4_START, error: "isn't a valid image" },
      { head: { sizeBytes: 2048, contentType: "text/html" }, firstBytes: JPEG_START, error: "wrong content type" },
      { head: { sizeBytes: 0, contentType: "image/jpeg" }, firstBytes: JPEG_START, error: "empty" },
      { head: { sizeBytes: 10 * 1024 * 1024 + 1, contentType: "image/jpeg" }, firstBytes: JPEG_START, error: "10 MB" },
    ];
    for (const { head, firstBytes, error } of cases) {
      const { service, storage } = setup({ head, firstBytes });
      await expect(service.confirmDeliveryCoverUpload(coverConfirm)).rejects.toThrow(error);
      expect(storage.deleteAsset).toHaveBeenCalledWith(COVER_KEY);
    }
  });

  it("leaves the object alone while it hasn't arrived", async () => {
    const { service, storage } = setup({ head: null });
    await expect(service.confirmDeliveryCoverUpload(coverConfirm)).rejects.toThrow("wasn't found");
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("works with the local mock uploads outside production", async () => {
    const { service, storage } = setup();
    storage.createDirectUploadUrl.mockResolvedValueOnce({
      uploadUrl: "/api/mock-upload/mock_stream_1_abc",
      providerUid: "mock_stream_1_abc",
      uploadType: "direct_post",
    } as any);
    const ticket = await service.requestDeliveryCoverUpload(coverRequest);
    expect(ticket.location).toBe("/api/mock-upload/mock_stream_1_abc");
    await expect(service.confirmDeliveryCoverUpload({ ...coverConfirm, location: ticket.location })).resolves.toBe(ticket.location);
    expect(storage.headObject).not.toHaveBeenCalled();
  });

  it("deletes only the delivery's own cover objects, and never throws", async () => {
    const { service, storage } = setup();
    expect(await service.deleteDeliveryCover(WS, DEL, COVER_KEY)).toBe(true);
    expect(storage.deleteAsset).toHaveBeenCalledWith(COVER_KEY);
    storage.deleteAsset.mockClear();

    for (const value of [
      `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/1-still.jpg`,
      `private/workspaces/${WS}/deliveries/${DEL_2}/cover/c/1-Banner.jpg`,
      "data:image/png;base64,AAAA",
      "https://images.example/cover.jpg",
      null,
    ]) {
      expect(await service.deleteDeliveryCover(WS, DEL, value)).toBe(false);
    }
    expect(storage.deleteAsset).not.toHaveBeenCalled();

    storage.deleteAsset.mockRejectedValueOnce(new Error("R2 unavailable"));
    expect(await service.deleteDeliveryCover(WS, DEL, COVER_KEY)).toBe(false);
  });
});

describe("discarding an upload that failed", () => {
  const JPG = KEY.replace("cut.mp4", "still.jpg");

  it("removes the version, what arrived in storage, and the file made for it", async () => {
    const { service, storage, assetRepo, versionRepo } = setup();
    expect(await service.discardUpload(VERSION)).toBe(true);
    expect(versionRepo.deleteUnconfirmed).toHaveBeenCalledWith(VERSION, "pending");
    expect(assetRepo.delete).toHaveBeenCalledWith(ASSET);
    expect(storage.deleteAsset.mock.calls).toEqual([[KEY]]);
  });

  it("keeps a file that has other versions", async () => {
    const { service, assetRepo, versionRepo } = setup();
    versionRepo.listByAssetId.mockResolvedValue([makeVersion({ id: NEW_VERSION, isActiveVersion: true })] as never);
    expect(await service.discardUpload(VERSION)).toBe(true);
    expect(assetRepo.delete).not.toHaveBeenCalled();
  });

  it("touches nothing when the confirm got there first", async () => {
    const { service, storage, assetRepo, versionRepo } = setup();
    versionRepo.deleteUnconfirmed.mockResolvedValue(false);
    expect(await service.discardUpload(VERSION)).toBe(false);
    expect(assetRepo.delete).not.toHaveBeenCalled();
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("removes one the server refused, whose object is gone", async () => {
    const { service, versionRepo } = setup({ versions: [makeVersion({ transcodingStatus: "failed" })], head: null });
    expect(await service.discardUpload(VERSION)).toBe(true);
    expect(versionRepo.deleteUnconfirmed).toHaveBeenCalledWith(VERSION, "failed");
  });

  it.each<[string, Partial<AssetVersion>, Partial<Asset>]>([
    ["is ready", { transcodingStatus: "ready" }, {}],
    ["is being transcoded", { transcodingStatus: "processing" }, {}],
    ["is the active version", { isActiveVersion: true }, {}],
    ["arrived, but couldn't be transcoded", { transcodingStatus: "failed", hlsManifestUrl: STREAM_MANIFEST }, {}],
    ["is marked failed, but whose file is in storage", { transcodingStatus: "failed" }, {}],
    ["is in The Silo", {}, { inSilo: true }],
  ])("keeps one that %s", async (_why, version, asset) => {
    const { service, storage, assetRepo, versionRepo } = setup({ versions: [makeVersion(version)], asset: makeAsset(asset) });
    expect(await service.discardUpload(VERSION)).toBe(false);
    expect(versionRepo.deleteUnconfirmed).not.toHaveBeenCalled();
    expect(assetRepo.delete).not.toHaveBeenCalled();
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("never deletes another workspace's object", async () => {
    const { service, storage } = setup({ versions: [makeVersion({ rawFileUrl: FOREIGN_KEY, thumbnailUrl: FOREIGN_IMAGE })] });
    await service.discardUpload(VERSION);
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("does nothing for an unknown id", async () => {
    const { service, versionRepo } = setup();
    expect(await service.discardUpload("nope")).toBe(false);
    expect(await service.discardUpload(NEW_VERSION)).toBe(false);
    expect(versionRepo.deleteUnconfirmed).not.toHaveBeenCalled();
  });

  it("removes a still's object once, though it's its own thumbnail", async () => {
    const { service, storage } = setup({ versions: [makeVersion({ rawFileUrl: JPG, thumbnailUrl: JPG })] });
    await service.discardUpload(VERSION);
    expect(storage.deleteAsset.mock.calls).toEqual([[JPG]]);
  });
});

describe("photo thumbnails made in the browser", () => {
  const PHOTO = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/1700000000000-still.jpg`;
  const THUMB = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v1/thumbnails/1700000000001-auto.webp`;
  const photoAsset = () => makeAsset({ type: "photo_gallery" });
  const pendingPhoto = () => makeVersion({ rawFileUrl: PHOTO, thumbnailUrl: THUMB });
  const photoHead = { sizeBytes: 2048, contentType: "image/jpeg" };
  const webpHead = { sizeBytes: 150_000, contentType: "image/webp" };
  const photoUpload = {
    workspaceId: WS,
    projectId: DEL,
    title: "Still",
    filename: "still.jpg",
    fileSizeBytes: 2048,
    contentType: "image/jpeg",
    assetType: "photo_gallery" as const,
  };

  it("reserves a thumbnail key and a second presigned PUT for a delivery photo", async () => {
    const { service, versionRepo } = setup();
    const result = await service.requestAssetUpload({ ...photoUpload, thumbnailSizeBytes: 123_456 });

    const thumb = result.thumbnailUpload!;
    expect(thumb.providerUid).toMatch(
      new RegExp(`^private/workspaces/${WS}/deliveries/${DEL}/assets/${NEW_ASSET}/v1/thumbnails/\\d+-auto\\.webp$`)
    );
    expect(thumb.headers).toEqual({ "Content-Type": "image/webp" });
    const query = new URL(thumb.uploadUrl).searchParams;
    expect(query.get("X-Amz-SignedHeaders")).toBe("content-length;content-type;host");
    expect(versionRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ rawFileUrl: result.directUpload.providerUid, thumbnailUrl: thumb.providerUid })
    );
  });

  it("makes no thumbnail without a size, for videos, covers, hero and branding, or when too big", async () => {
    const noSize = await setup().service.requestAssetUpload(photoUpload);
    expect(noSize.thumbnailUpload).toBeUndefined();
    expect(noSize.assetVersion.thumbnailUrl).toBe(noSize.directUpload.providerUid);

    const video = await setup().service.requestAssetUpload({ ...deliveryUpload, thumbnailSizeBytes: 1000 });
    expect(video.thumbnailUpload).toBeUndefined();

    for (const placement of ["cover", "hero", "branding"] as const) {
      const result = await setup().service.requestAssetUpload({
        ...photoUpload,
        projectId: "standalone",
        placement,
        thumbnailSizeBytes: 1000,
      });
      expect(result.thumbnailUpload).toBeUndefined();
    }

    const tooBig = await setup().service.requestAssetUpload({ ...photoUpload, thumbnailSizeBytes: 6 * 1024 * 1024 });
    expect(tooBig.thumbnailUpload).toBeUndefined();
  });

  it("reserves one next to a portfolio or project photo too", async () => {
    for (const placement of ["portfolio", "project"] as const) {
      const result = await setup().service.requestAssetUpload({
        ...photoUpload,
        projectId: "standalone",
        placement,
        thumbnailSizeBytes: 1000,
      });
      expect(result.thumbnailUpload?.providerUid).toMatch(/^public\/workspaces\/.+\/v1\/thumbnails\/\d+-auto\.webp$/);
    }
  });

  it("keeps the auto thumbnail on confirm when it arrived as a real WebP", async () => {
    const { service, versionRepo, storage } = setup({
      asset: photoAsset(),
      versions: [pendingPhoto()],
      headByKey: { [PHOTO]: photoHead, [THUMB]: webpHead },
      bytesByKey: { [PHOTO]: JPEG_START, [THUMB]: WEBP_START },
    });
    await service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ thumbnailUrl: THUMB, transcodingStatus: "ready" }));
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it.each<[string, StoredObjectInfo | null, Uint8Array | undefined]>([
    ["is missing", null, undefined],
    ["is over 5 MB", { sizeBytes: 6 * 1024 * 1024, contentType: "image/webp" }, WEBP_START],
    ["has the wrong content type", { sizeBytes: 1000, contentType: "text/html" }, WEBP_START],
    ["isn't WebP", { sizeBytes: 1000, contentType: "image/webp" }, HTML_START],
  ])("falls back to the original when the thumbnail %s, and still confirms", async (_why, head, bytes) => {
    const { service, versionRepo, storage } = setup({
      asset: photoAsset(),
      versions: [pendingPhoto()],
      headByKey: { [PHOTO]: photoHead, [THUMB]: head },
      bytesByKey: { [PHOTO]: JPEG_START, ...(bytes ? { [THUMB]: bytes } : {}) },
    });
    await service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ thumbnailUrl: PHOTO, transcodingStatus: "ready" }));
    expect(versionRepo.setActiveVersion).toHaveBeenCalled();
    // A bad object is cleaned up; a missing one has nothing to delete.
    if (head) expect(storage.deleteAsset).toHaveBeenCalledWith(THUMB);
    else expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("falls back to the original when checking the thumbnail throws", async () => {
    const { service, versionRepo, storage } = setup({
      asset: photoAsset(),
      versions: [pendingPhoto()],
      headByKey: { [PHOTO]: photoHead },
      bytesByKey: { [PHOTO]: JPEG_START },
    });
    const realHead = storage.headObject.getMockImplementation()!;
    storage.headObject.mockImplementation(async (key: string) => {
      if (key === THUMB) throw new Error("R2 unavailable");
      return realHead(key);
    });
    await service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ thumbnailUrl: PHOTO }));
  });

  it("never trusts a thumbnail value that isn't the reserved key next to the original", async () => {
    const elsewhere = `private/workspaces/${WS}/deliveries/${DEL}/assets/${ASSET}/v9/thumbnails/1-auto.webp`;
    const { service, versionRepo, storage } = setup({
      asset: photoAsset(),
      versions: [makeVersion({ rawFileUrl: PHOTO, thumbnailUrl: elsewhere })],
      headByKey: { [PHOTO]: photoHead },
      bytesByKey: { [PHOTO]: JPEG_START },
    });
    await service.confirmUploadCompleted({ assetVersionId: VERSION });
    expect(versionRepo.update).toHaveBeenCalledWith(VERSION, expect.objectContaining({ thumbnailUrl: PHOTO }));
    expect(storage.headObject).not.toHaveBeenCalledWith(elsewhere);
  });

  it("deletes the reserved thumbnail when the original is rejected", async () => {
    const { service, storage } = setup({
      asset: photoAsset(),
      versions: [pendingPhoto()],
      headByKey: { [PHOTO]: photoHead },
      bytesByKey: { [PHOTO]: SVG_START },
    });
    await expect(service.confirmUploadCompleted({ assetVersionId: VERSION })).rejects.toThrow("isn't a valid image");
    expect(storage.deleteAsset).toHaveBeenCalledWith(PHOTO);
    expect(storage.deleteAsset).toHaveBeenCalledWith(THUMB);
  });

  it("deletes the reserved thumbnail when an unconfirmed upload is discarded", async () => {
    const { service, storage } = setup({ asset: photoAsset(), versions: [pendingPhoto()] });
    expect(await service.discardUpload(VERSION)).toBe(true);
    expect(storage.deleteAsset.mock.calls.map((c) => c[0]).sort()).toEqual([PHOTO, THUMB].sort());
  });
});

describe("AssetUploadService branding images (logo and profile photo)", () => {
  const USER = "70000000-0000-4000-8000-0000000000a1";
  const OTHER_USER = "70000000-0000-4000-8000-0000000000b1";
  const LOGO_PREFIX = `public/workspaces/${WS}/branding/logo/`;
  const PHOTO_PREFIX = `public/workspaces/${WS}/branding/avatars/${USER}/`;
  const LOGO_KEY = `${LOGO_PREFIX}60000000-0000-4000-8000-0000000000d1/1700000000000-brand-logo.jpg`;
  const PHOTO_KEY = `${PHOTO_PREFIX}1700000000000-profile-avatar.jpg`;
  const JPEG_HEAD = { sizeBytes: 2048, contentType: "image/jpeg" };
  const imageRequest = {
    workspaceId: WS,
    userId: USER,
    filename: "brand-logo.jpg",
    fileSizeBytes: 2048,
    contentType: "image/jpeg",
  };

  it("hands out a presigned PUT for a new public object under the workspace's logo prefix, creating no file", async () => {
    const { service, storage, assetRepo, versionRepo } = setup();
    const ticket = await service.requestBrandingImageUpload({ ...imageRequest, kind: "logo" });

    expect(ticket.location).toMatch(new RegExp(`^${LOGO_PREFIX}[0-9a-f-]{36}/\\d+-brand-logo\\.jpg$`));
    expect(ticket.directUpload).toMatchObject({ uploadType: "presigned_put", providerUid: ticket.location, headers: { "Content-Type": "image/jpeg" } });
    expect(new URL(ticket.directUpload.uploadUrl).pathname).toBe(`/media-public/${ticket.location}`);
    expect(storage.createDirectUploadUrl.mock.calls[0][0]).toMatchObject({
      workspaceId: WS,
      isPublic: true,
      placement: "logo",
      assetType: "image",
      contentType: "image/jpeg",
      fileSizeBytes: 2048,
    });
    expect(assetRepo.create).not.toHaveBeenCalled();
    expect(versionRepo.create).not.toHaveBeenCalled();

    // Every logo is a new object.
    expect((await service.requestBrandingImageUpload({ ...imageRequest, kind: "logo" })).location).not.toBe(ticket.location);
  });

  it("puts a profile photo under the member's own id in the workspace's branding prefix", async () => {
    const { service, storage } = setup();
    const ticket = await service.requestBrandingImageUpload({ ...imageRequest, kind: "avatar", filename: "Portrait.png", contentType: "image/png" });

    expect(ticket.location).toMatch(new RegExp(`^${PHOTO_PREFIX}\\d+-Portrait\\.png$`));
    expect(storage.createDirectUploadUrl.mock.calls[0][0]).toMatchObject({ assetId: USER, placement: "avatar", isPublic: true, contentType: "image/png" });
  });

  it("refuses unknown workspaces, files that aren't JPG, PNG or WebP, images over 5 MB and a full quota", async () => {
    const { service, storage, subscriptionService } = setup();
    await expect(service.requestBrandingImageUpload({ ...imageRequest, kind: "logo", workspaceId: "../x" })).rejects.toThrow("Workspace not found");
    await expect(service.requestBrandingImageUpload({ ...imageRequest, kind: "avatar", userId: "user_1" })).rejects.toThrow("Sign in");
    for (const filename of ["logo.svg", "logo.gif", "page.html", "photo.heic", "cut.mp4", "logo"]) {
      await expect(service.requestBrandingImageUpload({ ...imageRequest, kind: "logo", filename, contentType: null })).rejects.toThrow(
        "JPG, PNG or WebP"
      );
    }
    await expect(service.requestBrandingImageUpload({ ...imageRequest, kind: "logo", contentType: "text/html" })).rejects.toThrow("doesn't match");
    await expect(
      service.requestBrandingImageUpload({ ...imageRequest, kind: "avatar", fileSizeBytes: 5 * 1024 * 1024 + 1 })
    ).rejects.toThrow("5 MB");

    subscriptionService.getEntitlements.mockResolvedValueOnce({ limits: { storageBytesMax: 1024, storageGbMax: 0 } });
    await expect(service.requestBrandingImageUpload({ ...imageRequest, kind: "logo" })).rejects.toThrow("Storage quota exceeded");

    expect(storage.createDirectUploadUrl).not.toHaveBeenCalled();
  });

  it("confirms a real image and returns the key to store, or its public URL when there is a public domain", async () => {
    const { service, storage } = setup({ head: JPEG_HEAD, firstBytes: JPEG_START });
    await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "logo", location: LOGO_KEY })).resolves.toBe(LOGO_KEY);
    await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "avatar", location: PHOTO_KEY })).resolves.toBe(PHOTO_KEY);
    expect(storage.headObject).toHaveBeenCalledWith(LOGO_KEY);
    expect(storage.readObjectStart).toHaveBeenCalledWith(PHOTO_KEY, expect.any(Number));
    expect(storage.deleteAsset).not.toHaveBeenCalled();

    vi.stubEnv("NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN", "https://media.cinespace.example/");
    try {
      await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "logo", location: LOGO_KEY })).resolves.toBe(
        `https://media.cinespace.example/${LOGO_KEY}`
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("never touches a location that isn't this workspace's logo or this member's photo", async () => {
    const { service, storage } = setup({ head: JPEG_HEAD, firstBytes: JPEG_START });
    const logoOthers = [
      PHOTO_KEY,
      `public/workspaces/${OTHER_WS}/branding/logo/c/1-logo.jpg`,
      `public/workspaces/${WS}/portfolio/covers/${ASSET}/1-logo.jpg`,
      `public/workspaces/${WS}/branding/${ASSET}/1-logo.jpg`,
      `private/workspaces/${WS}/deliveries/${DEL}/cover/c/1-Banner.jpg`,
      `${LOGO_PREFIX}../../portfolio/x/1-logo.jpg`,
      "https://images.example/logo.jpg",
      "data:image/jpeg;base64,/9j/4AAQ",
    ];
    for (const location of logoOthers) {
      await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "logo", location })).rejects.toBeInstanceOf(
        UploadRejectedError
      );
    }
    const photoOthers = [
      LOGO_KEY,
      `public/workspaces/${WS}/branding/avatars/${OTHER_USER}/1-portrait.jpg`,
      `public/workspaces/${OTHER_WS}/branding/avatars/${USER}/1-portrait.jpg`,
      "https://lh3.googleusercontent.com/a/photo",
    ];
    for (const location of photoOthers) {
      await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "avatar", location })).rejects.toBeInstanceOf(
        UploadRejectedError
      );
    }
    expect(storage.headObject).not.toHaveBeenCalled();
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("deletes and refuses an object that isn't a JPG, PNG or WebP image, has the wrong type, or is empty or too big", async () => {
    const cases = [
      { head: JPEG_HEAD, firstBytes: HTML_START, error: "isn't a valid image" },
      { head: JPEG_HEAD, firstBytes: SVG_START, error: "isn't a valid image" },
      { head: JPEG_HEAD, firstBytes: MP4_START, error: "isn't a valid image" },
      { head: { sizeBytes: 2048, contentType: "image/svg+xml" }, firstBytes: JPEG_START, error: "wrong content type" },
      { head: { sizeBytes: 0, contentType: "image/jpeg" }, firstBytes: JPEG_START, error: "empty" },
      { head: { sizeBytes: 5 * 1024 * 1024 + 1, contentType: "image/jpeg" }, firstBytes: JPEG_START, error: "5 MB" },
    ];
    for (const { head, firstBytes, error } of cases) {
      const { service, storage } = setup({ head, firstBytes });
      await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "logo", location: LOGO_KEY })).rejects.toThrow(error);
      expect(storage.deleteAsset).toHaveBeenCalledWith(LOGO_KEY);
    }

    const { service, storage } = setup({ head: null });
    await expect(service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "avatar", location: PHOTO_KEY })).rejects.toThrow(
      "wasn't found"
    );
    expect(storage.deleteAsset).not.toHaveBeenCalled();
  });

  it("works with the local mock uploads outside production", async () => {
    const { service, storage } = setup();
    storage.createDirectUploadUrl.mockResolvedValueOnce({
      uploadUrl: "/api/mock-upload/mock_stream_1_abc",
      providerUid: "mock_stream_1_abc",
      uploadType: "direct_post",
    } as any);
    const ticket = await service.requestBrandingImageUpload({ ...imageRequest, kind: "logo" });
    expect(ticket.location).toBe("/api/mock-upload/mock_stream_1_abc");
    await expect(
      service.confirmBrandingImageUpload({ workspaceId: WS, userId: USER, kind: "logo", location: ticket.location })
    ).resolves.toBe(ticket.location);
    expect(storage.headObject).not.toHaveBeenCalled();
  });

  it("deletes only the member's own uploaded photos, and never throws", async () => {
    const { service, storage } = setup();
    expect(await service.deleteProfilePhoto(USER, PHOTO_KEY)).toBe(true);
    expect(await service.deleteProfilePhoto(USER, `https://media.example/public/workspaces/${OTHER_WS}/branding/avatars/${USER}/1-old.jpg`)).toBe(true);
    expect(storage.deleteAsset.mock.calls).toEqual([[PHOTO_KEY], [`public/workspaces/${OTHER_WS}/branding/avatars/${USER}/1-old.jpg`]]);
    storage.deleteAsset.mockClear();

    for (const value of [
      LOGO_KEY,
      `public/workspaces/${WS}/branding/avatars/${OTHER_USER}/1-portrait.jpg`,
      "https://lh3.googleusercontent.com/a/photo",
      "data:image/jpeg;base64,/9j/4AAQ",
      null,
    ]) {
      expect(await service.deleteProfilePhoto(USER, value)).toBe(false);
    }
    expect(storage.deleteAsset).not.toHaveBeenCalled();

    storage.deleteAsset.mockRejectedValueOnce(new Error("R2 unavailable"));
    expect(await service.deleteProfilePhoto(USER, PHOTO_KEY)).toBe(false);
  });
});
