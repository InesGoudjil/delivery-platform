#!/usr/bin/env node
/**
 * One-off: moves logos and profile photos stored as data URLs (workspaces.logo_url,
 * user_profiles.avatar_url) into R2 and points the rows at the stored objects, the way new
 * uploads are stored (AssetUploadService.requestBrandingImageUpload):
 *
 *   logo           public/workspaces/<workspace id>/branding/logo/<content id>/migrated-logo.<ext>
 *   profile photo  public/workspaces/<workspace id>/branding/avatars/<user id>/migrated-<content id>.<ext>
 *
 * A profile photo goes under the oldest workspace the person owns, else the oldest one they
 * are a member of. The row then holds the public URL (CLOUDFLARE_R2_PUBLIC_DOMAIN), or the bare
 * key when no public domain is set, as for new uploads.
 *
 * Dry run unless --apply: lists what it would move and changes nothing. With --apply, each
 * image is uploaded, the stored object is checked (size and type), and only then is the row
 * updated, and only if it still holds a data URL (a logo uploaded in the meantime wins). Only
 * real JPG, PNG and WebP images of at most 5 MB are moved; anything else is listed and left as
 * it is. Safe to re-run: keys come from the image bytes, so a second run writes the same
 * objects, and moved rows no longer hold data URLs. Prints no secrets and no image data.
 *
 *   node --env-file=.env scripts/migrate-branding-images.mjs            # dry run
 *   node --env-file=.env scripts/migrate-branding-images.mjs --apply    # move them
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY,
 * CLOUDFLARE_R2_ENDPOINT, CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY and
 * CLOUDFLARE_R2_PUBLIC_BUCKET (or CLOUDFLARE_R2_BUCKET). Exit code 1 if any row failed.
 */

import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";

/** Same limit as new uploads (MAX_BRANDING_IMAGE_BYTES in lib/validations/upload.ts). */
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const PAGE_SIZE = 20;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The formats new uploads accept, by what the bytes really are (sniffMediaKind in lib/validations/upload.ts). */
const IMAGE_TYPES = {
  jpeg: { contentType: "image/jpeg", extension: "jpg" },
  png: { contentType: "image/png", extension: "png" },
  webp: { contentType: "image/webp", extension: "webp" },
};

/**
 * The bytes in a data URL ("data:<type>[;base64],<data>"), or null when the value isn't one or
 * can't be decoded.
 */
export function decodeDataUrl(value) {
  if (typeof value !== "string") return null;
  const match = /^data:([^,]*),(.*)$/s.exec(value.trim());
  if (!match) return null;
  const meta = match[1].split(";").map((part) => part.trim().toLowerCase());
  const declaredType = meta[0] || "text/plain";
  const isBase64 = meta.includes("base64");
  try {
    const bytes = isBase64
      ? Buffer.from(match[2].replace(/\s+/g, ""), "base64")
      : Buffer.from(decodeURIComponent(match[2]), "utf8");
    return { declaredType, bytes: new Uint8Array(bytes) };
  } catch {
    return null;
  }
}

/** "jpeg", "png" or "webp" when the bytes are one of those images, else null (SVG, HTML, GIF...). */
export function imageKindOf(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const at = (i) => bytes[i];
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return "jpeg";
  if ([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, i) => at(i) === value)) return "png";
  const ascii = (start, end) => String.fromCharCode(...bytes.subarray(start, end));
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "webp";
  return null;
}

/** A UUID-shaped id from the image bytes: the same image always gets the same key. */
export function contentId(bytes) {
  const hex = createHash("sha256").update(bytes).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * Where a migrated image goes. Matches isWorkspaceLogoKey / isProfilePhotoKey in lib/storage/keys.ts.
 * @param {{ kind: "logo" | "avatar", workspaceId: string, userId?: string, bytes: Uint8Array, extension: string }} image
 */
export function objectKeyFor({ kind, workspaceId, userId, bytes, extension }) {
  if (!UUID.test(workspaceId ?? "")) throw new Error("A workspace id is needed.");
  const workspace = workspaceId.toLowerCase();
  const id = contentId(bytes);
  if (kind === "logo") {
    return `public/workspaces/${workspace}/branding/logo/${id}/migrated-logo.${extension}`;
  }
  if (!UUID.test(userId ?? "")) throw new Error("A user id is needed for a profile photo.");
  return `public/workspaces/${workspace}/branding/avatars/${userId.toLowerCase()}/migrated-${id}.${extension}`;
}

/** What the row stores: the public URL when there is a real public domain, else the key (storedValueForKey). */
export function storedValueFor(key, publicDomain) {
  const domain = (publicDomain || "").replace(/\/+$/, "");
  const isReal = Boolean(domain) && !domain.includes("pub-xxxx") && !domain.includes("r2.cloudflarestorage.com");
  return isReal ? `${domain}/${key}` : key;
}

/**
 * Checks one stored data URL and works out where it goes: { ok: true, bytes, contentType, key }
 * or { ok: false, reason }.
 * @param {{ kind: "logo" | "avatar", value: string, workspaceId: string | null, userId?: string }} image
 * @returns {{ ok: true, bytes: Uint8Array, contentType: string, key: string, reason?: undefined } | { ok: false, reason: string, bytes?: undefined, contentType?: undefined, key?: undefined }}
 */
export function planImage({ kind, value, workspaceId, userId }) {
  const decoded = decodeDataUrl(value);
  if (!decoded) return { ok: false, reason: "not a readable data URL" };
  const imageKind = imageKindOf(decoded.bytes);
  if (!imageKind) return { ok: false, reason: `not a JPG, PNG or WebP image (says ${decoded.declaredType})` };
  if (decoded.bytes.length > MAX_IMAGE_BYTES) return { ok: false, reason: `larger than 5 MB (${decoded.bytes.length} bytes)` };
  if (!workspaceId) return { ok: false, reason: "not in any workspace, so there is no prefix to store it under" };
  const { contentType, extension } = IMAGE_TYPES[imageKind];
  const key = objectKeyFor({ kind, workspaceId, userId, bytes: decoded.bytes, extension });
  return { ok: true, bytes: decoded.bytes, contentType, key };
}

/**
 * Moves every data-URL logo and profile photo. `db` and `storage` are small adapters (see
 * supabaseDb and r2Storage below), so the run can be tested without a database or a bucket.
 * @param {{ db: ReturnType<typeof supabaseDb>, storage: ReturnType<typeof r2Storage>, apply?: boolean, publicDomain?: string, log?: (line: string) => void }} run
 */
export async function migrateBrandingImages({ db, storage, apply = false, publicDomain = "", log = console.log }) {
  const summary = { found: 0, moved: 0, wouldMove: 0, skipped: 0, failed: 0, bytesInRows: 0 };

  const handle = async ({ kind, label, rowId, value, workspaceId, userId, save }) => {
    summary.found += 1;
    summary.bytesInRows += value.length;
    const plan = planImage({ kind, value, workspaceId, userId });
    if (!plan.ok) {
      summary.skipped += 1;
      log(`skip    ${label}: ${plan.reason}`);
      return;
    }
    const stored = storedValueFor(plan.key, publicDomain);
    if (!apply) {
      summary.wouldMove += 1;
      log(`plan    ${label}: ${plan.bytes.length} bytes -> ${plan.key}`);
      return;
    }
    try {
      await storage.put(plan.key, plan.bytes, plan.contentType);
      const head = await storage.head(plan.key);
      if (!head || head.sizeBytes !== plan.bytes.length || head.contentType !== plan.contentType) {
        throw new Error("the stored object doesn't match the image");
      }
      if (await save(rowId, stored)) {
        summary.moved += 1;
        log(`moved   ${label}: ${plan.bytes.length} bytes -> ${plan.key}`);
      } else {
        summary.skipped += 1;
        log(`skip    ${label}: changed since it was read, left as it is`);
      }
    } catch (err) {
      summary.failed += 1;
      log(`FAILED  ${label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  for (let after = null; ; ) {
    const rows = await db.listLogoRows(after, PAGE_SIZE);
    if (rows.length === 0) break;
    for (const row of rows) {
      await handle({
        kind: "logo",
        label: `logo of workspace ${row.slug || row.id} (${row.id})`,
        rowId: row.id,
        value: row.logo_url,
        workspaceId: row.id,
        save: (id, stored) => db.setLogo(id, stored),
      });
    }
    after = rows[rows.length - 1].id;
  }

  for (let after = null; ; ) {
    const rows = await db.listPhotoRows(after, PAGE_SIZE);
    if (rows.length === 0) break;
    for (const row of rows) {
      await handle({
        kind: "avatar",
        label: `profile photo of user ${row.id}`,
        rowId: row.id,
        value: row.avatar_url,
        workspaceId: await db.workspaceForUser(row.id),
        userId: row.id,
        save: (id, stored) => db.setPhoto(id, stored),
      });
    }
    after = rows[rows.length - 1].id;
  }

  return summary;
}

// ---------------------------------------------------------------------------
// Adapters
// ---------------------------------------------------------------------------

/** The rows, through Supabase with the service role. Rows are read in id order, a page at a time. */
export function supabaseDb(client) {
  const page = async (table, column, after, limit) => {
    let query = client.from(table).select(table === "workspaces" ? `id, slug, ${column}` : `id, ${column}`);
    query = query.like(column, "data:%").order("id", { ascending: true }).limit(limit);
    if (after) query = query.gt("id", after);
    const { data, error } = await query;
    if (error) throw new Error(`Couldn't read ${table}: ${error.message}`);
    return data ?? [];
  };
  // Only a row that still holds a data URL is changed.
  const set = async (table, column, id, stored) => {
    const { data, error } = await client
      .from(table)
      .update({ [column]: stored })
      .eq("id", id)
      .like(column, "data:%")
      .select("id");
    if (error) throw new Error(`Couldn't update ${table}: ${error.message}`);
    return (data ?? []).length > 0;
  };
  return {
    listLogoRows: (after, limit) => page("workspaces", "logo_url", after, limit),
    listPhotoRows: (after, limit) => page("user_profiles", "avatar_url", after, limit),
    setLogo: (id, stored) => set("workspaces", "logo_url", id, stored),
    setPhoto: (id, stored) => set("user_profiles", "avatar_url", id, stored),
    async workspaceForUser(userId) {
      const owned = await client
        .from("workspaces")
        .select("id")
        .eq("owner_id", userId)
        .order("created_at", { ascending: true })
        .limit(1);
      if (owned.error) throw new Error(`Couldn't read workspaces: ${owned.error.message}`);
      if (owned.data?.[0]?.id) return owned.data[0].id;
      const member = await client
        .from("workspace_members")
        .select("workspace_id")
        .eq("user_id", userId)
        .order("joined_at", { ascending: true })
        .limit(1);
      if (member.error) throw new Error(`Couldn't read workspace_members: ${member.error.message}`);
      return member.data?.[0]?.workspace_id ?? null;
    },
  };
}

/** The public bucket, with the same client settings as CloudflareR2StorageProvider. */
export function r2Storage({ S3Client, PutObjectCommand, HeadObjectCommand }, env) {
  const bucket = env.CLOUDFLARE_R2_PUBLIC_BUCKET || env.CLOUDFLARE_R2_BUCKET;
  const s3 = new S3Client({
    region: "auto",
    endpoint: env.CLOUDFLARE_R2_ENDPOINT,
    credentials: {
      accessKeyId: env.CLOUDFLARE_R2_ACCESS_KEY_ID,
      secretAccessKey: env.CLOUDFLARE_R2_SECRET_ACCESS_KEY,
    },
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return {
    async put(key, bytes, contentType) {
      await s3.send(
        new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: contentType, ContentLength: bytes.length })
      );
    },
    async head(key) {
      try {
        const res = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
        return { sizeBytes: res.ContentLength ?? -1, contentType: res.ContentType ?? null };
      } catch (err) {
        if (err?.$metadata?.httpStatusCode === 404 || err?.name === "NotFound") return null;
        throw err;
      }
    },
  };
}

// ---------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------

async function main(argv, env) {
  const apply = argv.includes("--apply");
  const missing = [
    ["NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL", env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL],
    ["SUPABASE_SERVICE_ROLE_KEY", env.SUPABASE_SERVICE_ROLE_KEY],
    ["CLOUDFLARE_R2_ENDPOINT", env.CLOUDFLARE_R2_ENDPOINT],
    ["CLOUDFLARE_R2_ACCESS_KEY_ID", env.CLOUDFLARE_R2_ACCESS_KEY_ID],
    ["CLOUDFLARE_R2_SECRET_ACCESS_KEY", env.CLOUDFLARE_R2_SECRET_ACCESS_KEY],
    ["CLOUDFLARE_R2_PUBLIC_BUCKET or CLOUDFLARE_R2_BUCKET", env.CLOUDFLARE_R2_PUBLIC_BUCKET || env.CLOUDFLARE_R2_BUCKET],
  ]
    .filter(([, value]) => !value)
    .map(([name]) => name);
  if (missing.length > 0) {
    console.error(`Missing settings: ${missing.join(", ")}.`);
    return 2;
  }

  const { createClient } = await import("@supabase/supabase-js");
  const s3 = await import("@aws-sdk/client-s3");
  const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL || env.SUPABASE_URL;
  const client = createClient(supabaseUrl, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const publicDomain = env.CLOUDFLARE_R2_PUBLIC_DOMAIN || env.NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN || "";

  console.log(`${apply ? "Moving" : "Dry run (add --apply to move them)"}: data-URL logos and profile photos in ${new URL(supabaseUrl).host}`);
  console.log(publicDomain ? "Rows will hold public URLs." : "No public domain set: rows will hold bare keys.");

  const summary = await migrateBrandingImages({
    db: supabaseDb(client),
    storage: r2Storage(s3, env),
    apply,
    publicDomain,
  });

  console.log(
    `\nFound ${summary.found} (${Math.round(summary.bytesInRows / 1024)} KB of data URLs). ` +
      (apply ? `Moved ${summary.moved}` : `Would move ${summary.wouldMove}`) +
      `, skipped ${summary.skipped}, failed ${summary.failed}.`
  );
  return summary.failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2), process.env).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  );
}
