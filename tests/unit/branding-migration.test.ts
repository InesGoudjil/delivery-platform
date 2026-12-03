import { describe, expect, it, vi } from "vitest";
import {
  MAX_IMAGE_BYTES,
  decodeDataUrl,
  imageKindOf,
  migrateBrandingImages,
  objectKeyFor,
  planImage,
  storedValueFor,
} from "@/scripts/migrate-branding-images.mjs";
import { isProfilePhotoKey, isWorkspaceLogoKey } from "@/lib/storage/keys";
import { MAX_BRANDING_IMAGE_BYTES, sniffMediaKind } from "@/lib/validations/upload";

/** scripts/migrate-branding-images.mjs: data-URL logos and photos moved to R2, checked against the app's own rules. */

const WS = "10000000-0000-4000-8000-0000000000d1";
const WS_2 = "10000000-0000-4000-8000-0000000000d2";
const USER = "70000000-0000-4000-8000-0000000000d1";
const LONER = "70000000-0000-4000-8000-0000000000d9";

function padded(values: number[], length = 64): Buffer {
  const out = Buffer.alloc(Math.max(length, values.length));
  Buffer.from(values).copy(out);
  return out;
}
const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const JPEG = padded([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...ascii("JFIF")]);
const PNG = padded([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, ...ascii("IHDR")]);
const WEBP = padded([...ascii("RIFF"), 0x24, 0, 0, 0, ...ascii("WEBPVP8 ")]);
const GIF = padded(ascii("GIF89a"));
const SVG = padded(ascii('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'));
const HTML = padded(ascii("<!DOCTYPE html><script>alert(1)</script>"));

const dataUrl = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString("base64")}`;

describe("reading the stored data URLs", () => {
  it("decodes base64 and plain data URLs, and refuses anything else", () => {
    expect(Buffer.from(decodeDataUrl(dataUrl("image/jpeg", JPEG))!.bytes)).toEqual(JPEG);
    expect(decodeDataUrl("data:image/svg+xml,%3Csvg%2F%3E")).toMatchObject({ declaredType: "image/svg+xml" });
    expect(Buffer.from(decodeDataUrl("data:image/svg+xml,%3Csvg%2F%3E")!.bytes).toString()).toBe("<svg/>");
    for (const value of ["https://cdn.test/logo.png", `public/workspaces/${WS}/branding/logo/x/1.jpg`, "", null, undefined]) {
      expect(decodeDataUrl(value as any)).toBeNull();
    }
  });

  it("moves only real JPG, PNG and WebP images, like the upload checks", () => {
    for (const bytes of [JPEG, PNG, WEBP, GIF, SVG, HTML]) {
      const app = sniffMediaKind(bytes);
      expect(imageKindOf(bytes)).toBe(app === "jpeg" || app === "png" || app === "webp" ? app : null);
    }
    expect(MAX_IMAGE_BYTES).toBe(MAX_BRANDING_IMAGE_BYTES);
  });
});

describe("where moved images go", () => {
  it("uses the same prefixes as new uploads, with a key that comes from the image", () => {
    const logo = objectKeyFor({ kind: "logo", workspaceId: WS, bytes: JPEG, extension: "jpg" });
    const photo = objectKeyFor({ kind: "avatar", workspaceId: WS, userId: USER, bytes: PNG, extension: "png" });

    expect(isWorkspaceLogoKey(logo, WS)).toBe(true);
    expect(isProfilePhotoKey(photo, USER, WS)).toBe(true);
    expect(logo).toMatch(new RegExp(`^public/workspaces/${WS}/branding/logo/[0-9a-f-]{36}/migrated-logo\\.jpg$`));
    expect(photo).toMatch(new RegExp(`^public/workspaces/${WS}/branding/avatars/${USER}/migrated-[0-9a-f-]{36}\\.png$`));

    // The same image always gets the same key; another image gets another.
    expect(objectKeyFor({ kind: "logo", workspaceId: WS, bytes: JPEG, extension: "jpg" })).toBe(logo);
    expect(objectKeyFor({ kind: "logo", workspaceId: WS, bytes: padded([0xff, 0xd8, 0xff, 0xe1]), extension: "jpg" })).not.toBe(logo);

    expect(() => objectKeyFor({ kind: "logo", workspaceId: "../x", bytes: JPEG, extension: "jpg" })).toThrow();
    expect(() => objectKeyFor({ kind: "avatar", workspaceId: WS, userId: "user_1", bytes: JPEG, extension: "jpg" })).toThrow();
  });

  it("stores the public URL when there is a public domain, else the key, like new uploads", () => {
    expect(storedValueFor("public/workspaces/x/branding/logo/a/l.jpg", "https://media.test/")).toBe(
      "https://media.test/public/workspaces/x/branding/logo/a/l.jpg"
    );
    expect(storedValueFor("public/k.jpg", "")).toBe("public/k.jpg");
    expect(storedValueFor("public/k.jpg", "https://pub-xxxx.r2.dev")).toBe("public/k.jpg");
  });

  it("names the reason an image stays where it is", () => {
    expect(planImage({ kind: "logo", value: dataUrl("image/svg+xml", SVG), workspaceId: WS })).toMatchObject({
      ok: false,
      reason: expect.stringContaining("image/svg+xml"),
    });
    const big = Buffer.concat([JPEG, Buffer.alloc(MAX_IMAGE_BYTES)]);
    expect(planImage({ kind: "logo", value: dataUrl("image/jpeg", big), workspaceId: WS }).reason).toContain("5 MB");
    expect(planImage({ kind: "avatar", value: dataUrl("image/jpeg", JPEG), workspaceId: null, userId: LONER }).reason).toContain(
      "not in any workspace"
    );
    expect(planImage({ kind: "logo", value: "data:image/jpeg;base64", workspaceId: WS }).reason).toContain("data URL");
    // The type comes from the bytes, not from what the data URL says.
    expect(planImage({ kind: "logo", value: dataUrl("image/png", JPEG), workspaceId: WS })).toMatchObject({
      ok: true,
      contentType: "image/jpeg",
    });
  });
});

describe("a run", () => {
  function fakes(rows: { logos: Array<{ id: string; slug?: string; logo_url: string }>; photos: Array<{ id: string; avatar_url: string }> }) {
    const objects = new Map<string, { bytes: Uint8Array; contentType: string }>();
    const logoRows = new Map(rows.logos.map((row) => [row.id, { ...row }]));
    const photoRows = new Map(rows.photos.map((row) => [row.id, { ...row }]));
    const page = <T extends { id: string }>(all: T[], after: string | null, limit: number) =>
      all.filter((row) => !after || row.id > after).sort((a, b) => a.id.localeCompare(b.id)).slice(0, limit);
    const db = {
      listLogoRows: vi.fn(async (after: string | null, limit: number) =>
        page([...logoRows.values()].filter((row) => row.logo_url.startsWith("data:")), after, limit)
      ),
      listPhotoRows: vi.fn(async (after: string | null, limit: number) =>
        page([...photoRows.values()].filter((row) => row.avatar_url.startsWith("data:")), after, limit)
      ),
      workspaceForUser: vi.fn(async (userId: string) => (userId === LONER ? null : WS)),
      setLogo: vi.fn(async (id: string, value: string) => {
        const row = logoRows.get(id);
        if (!row || !row.logo_url.startsWith("data:")) return false;
        row.logo_url = value;
        return true;
      }),
      setPhoto: vi.fn(async (id: string, value: string) => {
        const row = photoRows.get(id);
        if (!row || !row.avatar_url.startsWith("data:")) return false;
        row.avatar_url = value;
        return true;
      }),
    };
    const storage = {
      put: vi.fn(async (key: string, bytes: Uint8Array, contentType: string) => {
        objects.set(key, { bytes, contentType });
      }),
      head: vi.fn(async (key: string) => {
        const object = objects.get(key);
        return object ? { sizeBytes: object.bytes.length, contentType: object.contentType } : null;
      }),
    };
    return { db, storage, objects, logoRows, photoRows };
  }

  const rows = () => ({
    logos: [
      { id: WS, slug: "demo-studio", logo_url: dataUrl("image/jpeg", JPEG) },
      { id: WS_2, slug: "svg-studio", logo_url: dataUrl("image/svg+xml", SVG) },
    ],
    photos: [
      { id: USER, avatar_url: dataUrl("image/png", PNG) },
      { id: LONER, avatar_url: dataUrl("image/jpeg", JPEG) },
    ],
  });

  it("changes nothing without --apply, and says what it would move", async () => {
    const { db, storage, logoRows } = fakes(rows());
    const log = vi.fn();
    const summary = await migrateBrandingImages({ db, storage, apply: false, log });

    expect(summary).toMatchObject({ found: 4, wouldMove: 2, moved: 0, skipped: 2, failed: 0 });
    expect(storage.put).not.toHaveBeenCalled();
    expect(db.setLogo).not.toHaveBeenCalled();
    expect(db.setPhoto).not.toHaveBeenCalled();
    expect(logoRows.get(WS)!.logo_url.startsWith("data:")).toBe(true);
    // The log names rows and keys, never the image data.
    expect(log.mock.calls.flat().join("\n")).not.toContain("base64");
  });

  it("uploads each image, checks it, then points the row at it; anything else stays as it is", async () => {
    const { db, storage, objects, logoRows, photoRows } = fakes(rows());
    const summary = await migrateBrandingImages({ db, storage, apply: true, publicDomain: "https://media.test", log: vi.fn() });

    expect(summary).toMatchObject({ found: 4, moved: 2, skipped: 2, failed: 0 });
    const logo = logoRows.get(WS)!.logo_url;
    const photo = photoRows.get(USER)!.avatar_url;
    expect(logo).toMatch(new RegExp(`^https://media\\.test/public/workspaces/${WS}/branding/logo/`));
    expect(isWorkspaceLogoKey(logo, WS)).toBe(true);
    expect(isProfilePhotoKey(photo, USER, WS)).toBe(true);
    expect(Buffer.from(objects.get(logo.replace("https://media.test/", ""))!.bytes)).toEqual(JPEG);
    expect(objects.get(photo.replace("https://media.test/", ""))!.contentType).toBe("image/png");

    // The SVG logo and the photo of someone in no workspace are left alone.
    expect(logoRows.get(WS_2)!.logo_url.startsWith("data:image/svg+xml")).toBe(true);
    expect(photoRows.get(LONER)!.avatar_url.startsWith("data:")).toBe(true);
    expect(storage.put).toHaveBeenCalledTimes(2);

    // A second run finds nothing more to move.
    const again = await migrateBrandingImages({ db, storage, apply: true, publicDomain: "https://media.test", log: vi.fn() });
    expect(again).toMatchObject({ moved: 0, failed: 0 });
  });

  it("doesn't update a row when the stored object doesn't match, or when the row changed meanwhile", async () => {
    const mismatch = fakes(rows());
    mismatch.storage.head.mockResolvedValue({ sizeBytes: 1, contentType: "image/jpeg" });
    const summary = await migrateBrandingImages({ db: mismatch.db, storage: mismatch.storage, apply: true, log: vi.fn() });
    expect(summary).toMatchObject({ moved: 0, failed: 2 });
    expect(mismatch.db.setLogo).not.toHaveBeenCalled();
    expect(mismatch.db.setPhoto).not.toHaveBeenCalled();

    const raced = fakes(rows());
    raced.db.setLogo.mockResolvedValue(false);
    expect(await migrateBrandingImages({ db: raced.db, storage: raced.storage, apply: true, log: vi.fn() })).toMatchObject({
      moved: 1,
      skipped: 3,
      failed: 0,
    });
  });

  it("reads every row, a page at a time", async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({
      id: `10000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      logo_url: dataUrl("image/jpeg", padded([0xff, 0xd8, 0xff, 0xe0, i])),
    }));
    const { db, storage } = fakes({ logos: many, photos: [] });
    const summary = await migrateBrandingImages({ db, storage, apply: true, log: vi.fn() });
    expect(summary).toMatchObject({ found: 45, moved: 45, failed: 0 });
    expect(db.listLogoRows.mock.calls.length).toBeGreaterThan(2);
  });
});
