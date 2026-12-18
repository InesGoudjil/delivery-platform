import { createHash, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import type { IStorageProvider } from "@/core/providers/storage/storage.provider";
import { SiloUnavailableError, type ISiloStorageProvider } from "@/core/providers/storage/silo-glacier.provider";
import {
  SiloNotInstalledError,
  type SiloFile,
  type SiloJob,
  type SiloActivity,
  type SiloBilling,
  type SiloCheckStatus,
  type SiloProblem,
  type SiloRepository,
} from "@/core/repositories/silo.repository";
import { streamManifestUrl, streamThumbnailUrl } from "./asset-upload.service";
import { blockerText, restoreErrorText } from "@/lib/silo/copy";
import { env } from "@/lib/env";
import { createScopedLogger } from "@/lib/logger";
import { isStreamUid, isUuid, parseStoredMedia } from "@/lib/storage/keys";

const log = createScopedLogger({ service: "SiloService" });

const SILO_SCHEME = "silo://";
/** How long a thawed copy stays readable, at AWS's standard price. */
const THAW_DAYS = 7;
/** Tries without progress before a job is given up. Cleaning up is never given up. */
const MAX_ATTEMPTS = 8;
const STREAM_INGEST_URL_SECONDS = 6 * 60 * 60;

export interface SiloArchiveKeyParts {
  key: string;
  workspaceId: string;
  deliveryId: string;
}

/**
 * Parses a Silo archive key, "silo/workspaces/<workspaceId>/deliveries/<deliveryId>/...",
 * with or without the "silo://" prefix used in raw_file_url. Returns null for anything
 * else, including keys with "." or ".." segments, backslashes or doubled slashes.
 */
export function parseSiloArchiveKey(value: string | null | undefined): SiloArchiveKeyParts | null {
  if (typeof value !== "string") return null;
  let key = value.trim();
  if (key.startsWith(SILO_SCHEME)) key = key.slice(SILO_SCHEME.length);
  key = key.replace(/^\/+/, "");
  if (!key || key.length > 1024 || key.includes("\\") || key.includes("//")) return null;
  if (key.split("/").some((segment) => segment === "." || segment === "..")) return null;

  const match = key.match(/^silo\/workspaces\/([^/]+)\/deliveries\/([^/]+)\/.+$/);
  if (!match || !isUuid(match[1]) || !isUuid(match[2])) return null;
  return { key, workspaceId: match[1].toLowerCase(), deliveryId: match[2].toLowerCase() };
}

/** True when an archive key sits under the workspace's own Silo prefix. Checked before every delete. */
export function isSiloKeyInWorkspace(value: string | null | undefined, workspaceId: string | null | undefined): boolean {
  if (!workspaceId) return false;
  const parsed = parseSiloArchiveKey(value);
  return parsed !== null && parsed.workspaceId === workspaceId.toLowerCase();
}

/** Last path segment of a key, made safe to reuse as the file name inside a new object key. */
function safeFilename(key: string): string {
  const last = key.split(/[?#]/)[0].split("/").pop() || "";
  let name = last;
  try {
    name = decodeURIComponent(last);
  } catch {
    // keep the raw segment
  }
  return (
    name
      .replace(/[\u0000-\u001f\u007f/\\?%*:|"<>#\s]+/g, "_")
      .replace(/^\.+/, "")
      .slice(0, 200) || "master"
  );
}

/** Passes a stream on while hashing it. */
function hashed(stream: AsyncIterable<Uint8Array | string>) {
  const hash = createHash("sha256");
  const state = { bytes: 0 };
  async function* pass() {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      hash.update(buffer);
      state.bytes += buffer.length;
      yield buffer;
    }
  }
  return { stream: Readable.from(pass(), { objectMode: false }), bytes: () => state.bytes, digest: () => hash.digest("hex") };
}

const MISSING = "Some files can't be found. Contact us before doing anything else.";
/** Jobs one run works on at once, and files of one job moved at once. */
const LANES = 3;
const PARALLEL_FILES = 8;
/** A step: this many files, or this many bytes, or one file that is bigger. */
const BATCH_FILES = 24;
const BATCH_BYTES = 256 * 1024 * 1024;
const THAW_BATCH = 200;
/** Without AWS's event, a thawing file is looked at once an hour. */
const LOOK_AGAIN_SECONDS = 3600;
/** The host stops a run at 300 s (maxDuration in api/cron/silo). */
const HARD_LIMIT_MS = 285_000;
/** Until a run has measured its own speed. */
const SLOW_BYTES_PER_SECOND = 20 * 1024 * 1024;

interface Clock {
  left: () => number;
  bytes: number;
  ms: number;
}

/** Waits for all of them, then throws the first error: nothing may still be running after a step. */
async function settleAll(work: Promise<void>[]): Promise<void> {
  const failed = (await Promise.allSettled(work)).find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (failed) throw failed.reason;
}

/** Works on the items a few at a time. After an error nothing new is started. */
async function pool<T>(items: T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  const worker = async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      try {
        await work(item);
      } catch (err) {
        queue.length = 0;
        throw err;
      }
    }
  };
  await settleAll(Array.from({ length: Math.min(PARALLEL_FILES, items.length) }, worker));
}

function takeBatch<T>(items: T[], size: (item: T) => number): T[] {
  let bytes = 0;
  const end = items.findIndex((item, i) => {
    bytes += size(item);
    return i > 0 && bytes > BATCH_BYTES;
  });
  return end === -1 ? items : items.slice(0, end);
}

/** A problem trying again won't solve. `studio` is what the studio is told. */
class SiloJobFailure extends Error {
  constructor(message: string, readonly studio: string) {
    super(message);
  }
}

export type SiloEvent = "archived" | "ready" | "failed";
export interface SiloRunResult {
  steps: number;
  failed: number;
  deleted: number;
}

export interface SiloServiceDeps {
  /** Service role. */
  repo: SiloRepository;
  glacier: ISiloStorageProvider;
  storage: IStorageProvider;
  /** Tells the studio. Never allowed to stop a job. */
  notify?: (event: SiloEvent, job: SiloJob, detail?: string) => Promise<void>;
}

/**
 * The Silo: moves deliveries between Cloudflare R2 and AWS Glacier Deep Archive, one file at a
 * time, in jobs a scheduler runs (/api/cron/silo). A job can be stopped anywhere and goes on later.
 *
 * Archiving: every file is uploaded, hashed and read back; then the database switches the whole
 * delivery over at once; only then are the originals deleted. Restoring is the same the other way.
 *
 * Service role inside. Callers check the member's role, and the plan for archiving.
 */
export class SiloService {
  constructor(private readonly deps: SiloServiceDeps) {}

  /** True when The Silo is switched on and backed by a real archive bucket. */
  isAvailable(): boolean {
    return env.isSiloEnabled && this.deps.glacier.isConfigured();
  }

  private assertAvailable(): void {
    if (!this.isAvailable()) throw new SiloUnavailableError();
  }

  /** What would move, and what stands in the way. Changes nothing. */
  async precheck(deliveryId: string): Promise<{ bytes: number; files: number; problems: string[] }> {
    this.assertAvailable();
    const check = await this.deps.repo.precheck(deliveryId);
    return { bytes: Number(check.bytes ?? 0), files: Number(check.files ?? 0), problems: check.blockers.map(blockerText) };
  }

  async requestArchive(deliveryId: string, userId: string | null): Promise<{ ok: true } | { ok: false; error: string }> {
    this.assertAvailable();
    const result = await this.deps.repo.startArchive(deliveryId, userId);
    return result.job_id ? { ok: true } : { ok: false, error: result.blockers.map(blockerText).join(" ") };
  }

  async requestRestore(
    deliveryId: string,
    userId: string | null,
    storageMaxBytes: number
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    this.assertAvailable();
    const result = await this.deps.repo.startRestore(deliveryId, userId, Math.floor(storageMaxBytes));
    if (result.job_id) return { ok: true };
    if (result.error === "missing") log.error({ deliveryId, count: result.count }, "Archived files have no Silo object");
    return { ok: false, error: restoreErrorText(result) };
  }

  /** What the add-on's billing says. Empty before 20261212120000_silo_billing.sql. */
  async billing(workspaceId: string): Promise<SiloBilling> {
    try {
      return await this.deps.repo.billing(workspaceId);
    } catch (err) {
      if (err instanceof SiloNotInstalledError) return { grantedTb: null, paid: null };
      throw err;
    }
  }
  usage(workspaceId: string) {
    return this.deps.repo.usage(workspaceId);
  }
  list(workspaceId: string) {
    return this.deps.repo.list(workspaceId);
  }
  overview() {
    return this.deps.repo.overview();
  }
  /** AWS reported that this object has thawed: its job looks at it in the next run. */
  wake(archiveKey: string) {
    return this.deps.repo.wakeObject(archiveKey);
  }
  /** The latest archives, restores and deletions, and who asked for them. Empty before 20261213120000_silo_operations.sql. */
  async activity(workspaceId: string): Promise<SiloActivity[]> {
    try {
      return await this.deps.repo.activity(workspaceId, 50);
    } catch (err) {
      if (err instanceof SiloNotInstalledError) return [];
      throw err;
    }
  }
  /** The daily comparison with the bucket. Null before 20261213120000_silo_operations.sql. */
  async checkStatus(): Promise<SiloCheckStatus | null> {
    try {
      return await this.deps.repo.checkStatus();
    } catch (err) {
      if (err instanceof SiloNotInstalledError) return null;
      throw err;
    }
  }
  checkTold() {
    return this.deps.repo.checkTold();
  }
  /** Jobs that need a person. Empty before 20261211120000_silo_scale.sql. */
  async problems(): Promise<SiloProblem[]> {
    try {
      return await this.deps.repo.problems();
    } catch (err) {
      if (err instanceof SiloNotInstalledError) return [];
      throw err;
    }
  }

  /** Deletes an archived delivery and its Glacier copies for good. False when it isn't archived. */
  async deleteArchived(deliveryId: string, userId: string | null): Promise<boolean> {
    this.assertAvailable();
    return this.deps.repo.deleteDelivery(deliveryId, userId);
  }

  /**
   * Works on what's due, on several jobs at once. Starts nothing new after `budgetMs`; a step that
   * is running then goes on to its end. Two runs at once never hold the same job.
   */
  async run(budgetMs = 120_000, now: () => number = Date.now): Promise<SiloRunResult> {
    const result: SiloRunResult = { steps: 0, failed: 0, deleted: 0 };
    if (!this.isAvailable()) return result;
    const started = now();
    const until = started + budgetMs;
    const clock = { left: () => started + HARD_LIMIT_MS - now(), bytes: 0, ms: 0 };
    const lane = async () => {
      while (now() < until) {
        const job = await this.deps.repo.claim();
        if (!job) return;
        result.steps += 1;
        const outcome = await this.work(job, clock);
        if (outcome === "failed") result.failed += 1;
        // The next file is too big for what's left of this run.
        if (outcome === "later") return;
      }
    };
    try {
      await settleAll(Array.from({ length: LANES }, lane));
      if (now() < until) {
        result.deleted = await this.sweep();
        await this.clearLeftovers();
      }
    } catch (err) {
      if (err instanceof SiloNotInstalledError) return result;
      throw err;
    }
    return result;
  }

  /** One step of a job. */
  private async work(job: SiloJob, clock: Clock): Promise<"done" | "failed" | "later"> {
    try {
      return await (job.kind === "archive" ? this.archiveStep(job, clock) : this.restoreStep(job, clock));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Another run has it now; it must not be touched any more.
      if (message.includes("silo_lease_lost")) {
        log.warn({ jobId: job.id }, "A Silo job was taken over by another run");
        return "done";
      }
      log.error({ err, jobId: job.id, deliveryId: job.delivery_id, attempts: job.attempts }, "A Silo step failed");
      const room = message.includes("room_limit_reached");
      const failure =
        err instanceof SiloJobFailure
          ? err.studio
          : message.includes("silo_capacity")
            ? "There wasn't enough Silo storage left."
            : job.attempts >= MAX_ATTEMPTS && !room
              ? job.kind === "archive"
                ? "The archive didn't work. Your files are where they were."
                : "The restore didn't work. Your files are still safe in The Silo."
              : null;
      try {
        if (job.state === "cleanup" && job.kind === "restore" && job.attempts >= MAX_ATTEMPTS) {
          // The files are back; only a streaming copy couldn't be made. Don't hold the delivery for it.
          await this.deps.repo.release(job, { state: "done", error: message });
          await this.tell("ready", job);
        } else if (failure && job.state !== "cleanup") {
          await this.deps.repo.fail(job, message, failure);
          await this.tell("failed", job, failure);
        } else {
          await this.deps.repo.release(job, {
            inSeconds: room ? 3600 : Math.min(3600, 30 * 2 ** Math.min(job.attempts, 10)),
            error: message,
            message: room ? "Your plan has no free room for this project. Free one up or upgrade; we keep trying." : null,
            progress: room,
          });
        }
      } catch (releaseErr) {
        // The lease runs out on its own, and the job is picked up again.
        log.warn({ err: releaseErr, jobId: job.id }, "A Silo job couldn't be let go");
      }
      return "failed";
    }
  }

  private async tell(event: SiloEvent, job: SiloJob, detail?: string) {
    await this.deps.notify?.(event, job, detail).catch((err: unknown) => log.error({ err, jobId: job.id }, "A Silo email failed"));
  }

  // --- Archive -------------------------------------------------------------

  private async archiveStep(job: SiloJob, clock: Clock): Promise<"done" | "later"> {
    const { repo } = this.deps;

    if (job.state === "cleanup") {
      const originals = await repo.next(job, "clean", BATCH_FILES);
      if (originals.length > 0) {
        await pool(originals, (file) => this.deleteOriginal(job, file));
        return this.next(job);
      }
      await repo.release(job, { state: "done" });
      await this.tell("archived", job);
      return "done";
    }

    const batch = takeBatch(await repo.next(job, "store", BATCH_FILES), (file) => file.file_size_bytes);
    if (batch.length > 0) return this.move(job, clock, batch, (f) => f.file_size_bytes, (file) => this.storeFile(job, file));
    await repo.commit(job);
    return this.next(job);
  }

  /** Lets go of a job that has more to do, so it's claimed again straight away. */
  private async next(job: SiloJob): Promise<"done"> {
    await this.deps.repo.release(job, { progress: true });
    return "done";
  }

  /** Moves a batch, unless it's a big file that wouldn't finish before the host stops this run. */
  private async move(
    job: SiloJob,
    clock: Clock,
    batch: SiloFile[],
    size: (file: SiloFile) => number,
    work: (file: SiloFile) => Promise<void>
  ): Promise<"done" | "later"> {
    const bytes = batch.reduce((sum, file) => sum + size(file), 0);
    const fresh = clock.left() > HARD_LIMIT_MS - 30_000;
    const expected = clock.bytes > 0 ? (bytes / clock.bytes) * clock.ms * 1.5 : (bytes / SLOW_BYTES_PER_SECOND) * 1000;
    if (bytes > BATCH_BYTES && !fresh && expected > clock.left()) {
      await this.deps.repo.release(job, { progress: true });
      return "later";
    }
    const started = Date.now();
    await pool(batch, work);
    clock.bytes += bytes;
    clock.ms += Date.now() - started;
    return this.next(job);
  }

  /** The R2 key behind a stored location, only when it's a delivery file of the job's workspace. */
  private ownKey(job: SiloJob, value: string | null): string {
    const media = parseStoredMedia(value);
    if (
      media?.kind !== "r2" ||
      media.visibility !== "private" ||
      media.workspaceId !== job.workspace_id.toLowerCase() ||
      !media.deliveryId
    ) {
      throw new SiloJobFailure("Not a delivery file of this workspace", "One of the files can't be moved. Contact us.");
    }
    return media.key;
  }

  private async storeFile(job: SiloJob, file: SiloFile): Promise<void> {
    const { repo, glacier, storage } = this.deps;
    if (!storage.getObjectStream || !storage.headObject) throw new Error("This storage can't be archived from");
    const sourceKey = this.ownKey(job, file.raw_file_url);
    const head = await storage.headObject(sourceKey);
    if (!head) {
      throw new SiloJobFailure(`Original missing: ${file.version_id}`, `"${file.title}" (version ${file.version_number}) can't be found. Upload it again or remove it.`);
    }

    // A copy kept from an earlier archive is used again only if it holds exactly this file.
    if (file.object_id && file.object_state === "stored" && file.sha256 && file.object_bytes === head.sizeBytes) {
      const kept = await glacier.getArchiveObjectInfo(file.archive_key!);
      if (kept && kept.sizeBytes === head.sizeBytes && (await this.hashOf(sourceKey)) === file.sha256) {
        await repo.reuse(job, file.object_id);
        return;
      }
    }

    const key = `silo/workspaces/${job.workspace_id}/deliveries/${job.delivery_id}/assets/${file.asset_id}/v${file.version_number}/${randomUUID()}-${safeFilename(sourceKey)}`;
    const objectId = await repo.begin(job, file.version_id, key, head.sizeBytes, head.contentType);
    const source = await storage.getObjectStream(sourceKey);
    const passing = hashed(source.stream as AsyncIterable<Uint8Array>);
    const uploaded = await glacier.archiveStream({
      stream: passing.stream,
      targetKey: key,
      contentType: head.contentType ?? undefined,
      contentLength: head.sizeBytes,
      metadata: { workspaceId: job.workspace_id, deliveryId: job.delivery_id, versionId: file.version_id },
    });
    const info = await glacier.getArchiveObjectInfo(key);
    if (passing.bytes() !== head.sizeBytes || uploaded.sizeBytes !== head.sizeBytes || info?.sizeBytes !== head.sizeBytes) {
      throw new Error(`The Glacier copy of ${file.version_id} isn't the size of the original; the original was kept`);
    }
    await repo.stored(job, objectId, passing.digest(), uploaded.storageClass);
  }

  private async hashOf(key: string): Promise<string> {
    const source = await this.deps.storage.getObjectStream!(key);
    const passing = hashed(source.stream as AsyncIterable<Uint8Array>);
    for await (const _ of passing.stream) void _;
    return passing.digest();
  }

  /** After the commit: the original and its streaming copy go, once the Glacier copy is seen again. */
  private async deleteOriginal(job: SiloJob, file: SiloFile): Promise<void> {
    const { repo, glacier, storage } = this.deps;
    const key = this.ownKey(job, file.source_url);
    const info = await glacier.getArchiveObjectInfo(file.archive_key!);
    if (!info || info.sizeBytes !== file.object_bytes) throw new Error(`The Glacier copy of ${file.version_id} isn't there; the original was kept`);
    await repo.hold(job);
    await storage.deleteAsset(key);
    if (file.stream_uid && isStreamUid(file.stream_uid)) {
      const video = await storage.getStreamVideo?.(file.stream_uid);
      if (video && (video.creator ?? video.workspaceId)?.toLowerCase() === job.workspace_id.toLowerCase()) {
        await storage.deleteAsset(file.stream_uid);
      }
    }
    await repo.sourceDeleted(job, file.object_id!);
  }

  // --- Restore -------------------------------------------------------------

  private async restoreStep(job: SiloJob, clock: Clock): Promise<"done" | "later"> {
    const { repo, glacier } = this.deps;

    if (job.state === "cleanup") {
      const canStream = this.deps.storage.copyFromUrl && this.deps.storage.getSecurePlaybackUrl;
      const films = canStream ? await repo.next(job, "stream", BATCH_FILES) : [];
      if (films.length > 0) {
        await pool(films, (file) => this.makeStream(job, file));
        return this.next(job);
      }
      await repo.release(job, { state: "done" });
      await this.tell("ready", job);
      return "done";
    }

    // 1. Ask AWS for every file, once.
    const unasked = await repo.next(job, "thaw", THAW_BATCH);
    if (unasked.length > 0) {
      if (unasked.some((f) => !f.object_id || f.object_job !== job.id || !isSiloKeyInWorkspace(f.archive_key, job.workspace_id))) {
        throw new SiloJobFailure("A version has no Silo object", MISSING);
      }
      const ready: string[] = [];
      const asked: string[] = [];
      await pool(unasked, async (file) => {
        const state = await this.askThaw(job, file);
        (state === "already_restored" ? ready : asked).push(file.object_id!);
      });
      if (ready.length > 0) await repo.thawAsked(job, ready, 0);
      if (asked.length > 0) await repo.thawAsked(job, asked, LOOK_AGAIN_SECONDS);
      return this.next(job);
    }

    // 2. Copy back what has thawed. Each file is looked at when it's due, never all of them every time.
    const due = takeBatch(await repo.next(job, "copy", BATCH_FILES), (file) => file.object_bytes ?? 0);
    if (due.length > 0) {
      return this.move(job, clock, due, (f) => f.object_bytes ?? 0, async (file) => {
        const status = await glacier.checkRestoreStatus(file.archive_key!);
        if (status.status === "not_found") throw this.missing(job, file);
        if (status.isRestored) return this.copyBack(job, file);
        // Never thawed, or thawed and gone cold again before it was its turn.
        const state = status.inProgress ? "in_progress" : await this.askThaw(job, file);
        await repo.thawAsked(job, [file.object_id!], state === "already_restored" ? 0 : LOOK_AGAIN_SECONDS);
      });
    }

    const { left, seconds } = await repo.wait(job);
    if (left > 0) {
      await repo.release(job, { state: "waiting", inSeconds: seconds, progress: true });
      return "done";
    }
    await repo.commit(job);
    return this.next(job);
  }

  private async askThaw(job: SiloJob, file: SiloFile) {
    try {
      return (await this.deps.glacier.requestRestore({ key: file.archive_key!, tier: "Bulk", days: THAW_DAYS })).status;
    } catch (err) {
      const name = (err as { name?: string } | null)?.name;
      if (name === "NoSuchKey" || name === "NotFound") throw this.missing(job, file);
      throw err;
    }
  }

  /** An object that isn't there. Asked a few times first: a wrong answer mustn't fail the job. */
  private missing(job: SiloJob, file: SiloFile): Error {
    const message = `Missing from Glacier: ${file.archive_key}`;
    return job.attempts >= 3 ? new SiloJobFailure(message, MISSING) : new Error(message);
  }

  private async copyBack(job: SiloJob, file: SiloFile): Promise<void> {
    const { repo, glacier, storage } = this.deps;
    if (!storage.putObjectStream || !storage.headObject) throw new Error("This storage can't be restored to");
    const key = this.ownKey(job, file.source_url);
    const thawed = await glacier.getObjectStream(file.archive_key!);
    const passing = hashed(thawed.stream as unknown as AsyncIterable<Uint8Array>);
    await storage.putObjectStream(key, passing.stream, file.content_type ?? thawed.contentType, file.object_bytes!);
    const head = await storage.headObject(key);
    if (passing.bytes() !== file.object_bytes || passing.digest() !== file.sha256 || head?.sizeBytes !== file.object_bytes) {
      await storage.deleteAsset(key).catch(() => undefined);
      throw new Error(`The restored copy of ${file.version_id} isn't the file that was archived`);
    }
    await repo.copied(job, file.object_id!);
  }

  /** The streaming copy was deleted when the file was archived: without a new one it can't be played. */
  private async makeStream(job: SiloJob, file: SiloFile): Promise<void> {
    const { repo, storage } = this.deps;
    const key = this.ownKey(job, file.raw_file_url);
    const url = await storage.getSecurePlaybackUrl!(key, false, STREAM_INGEST_URL_SECONDS);
    const copy = await storage.copyFromUrl!(url, {
      name: file.title || "Video",
      creator: job.workspace_id,
      meta: { workspaceId: job.workspace_id, assetId: file.asset_id, assetVersionId: file.version_id, r2Key: key },
    });
    if (!isStreamUid(copy.uid)) throw new Error("Stream returned an unexpected video id");
    const uid = copy.uid.toLowerCase();
    const saved = await repo.streamMade(job, file.version_id, file.raw_file_url, streamManifestUrl(uid), streamThumbnailUrl(uid));
    if (!saved) await storage.deleteAsset(uid).catch(() => undefined);
  }

  // --- Deleting ------------------------------------------------------------

  /** Removes from Glacier what the database says may go. */
  private async sweep(): Promise<number> {
    let deleted = 0;
    for (const object of await this.deps.repo.sweep(50)) {
      try {
        await this.erase(object.archive_key, object.workspace_id, object.id);
        deleted += 1;
      } catch (err) {
        log.error({ err, objectId: object.id }, "A Silo object couldn't be deleted; it will be tried again");
      }
    }
    return deleted;
  }

  /** The covers and thumbnails of projects that were deleted from The Silo. Never anything still named somewhere. */
  private async clearLeftovers(): Promise<void> {
    const { repo, storage } = this.deps;
    if (!storage.listDeliveryObjects) return;
    for (const item of await repo.leftovers(3)) {
      try {
        const parts = [{ cover: true as const }, ...item.asset_ids.map((assetId) => ({ assetId }))];
        await pool(parts, async (part) => {
          const keys = await storage.listDeliveryObjects!(item.workspace_id, item.delivery_id, part);
          for (let i = 0; i < keys.length; i += 100) {
            for (const key of await repo.unusedKeys(item.workspace_id, keys.slice(i, i + 100))) {
              const media = parseStoredMedia(key);
              if (media?.kind !== "r2" || media.deliveryId !== item.delivery_id.toLowerCase() || media.workspaceId !== item.workspace_id.toLowerCase()) {
                throw new Error("Not an object of this delivery");
              }
              await storage.deleteAsset(media.key);
            }
          }
        });
        await repo.leftoversDone(item.delivery_id);
      } catch (err) {
        log.error({ err, deliveryId: item.delivery_id }, "A deleted project's leftovers couldn't be removed; it will be tried again");
      }
    }
  }

  // --- Comparing with AWS ----------------------------------------------------

  /**
   * Once a day, compares the whole bucket with the database, a page at a time over as many runs as it
   * takes. Reports and never deletes. Called after run(); stops starting pages after `budgetMs`.
   */
  async compare(budgetMs = 45_000, now: () => number = Date.now): Promise<void> {
    if (!this.isAvailable()) return;
    const { repo, glacier } = this.deps;
    const until = now() + budgetMs;
    for (let pages = 0; now() < until; pages += 1) {
      let check;
      try {
        check = await repo.claimCheck();
      } catch (err) {
        if (err instanceof SiloNotInstalledError) return;
        throw err;
      }
      if (!check) return;
      try {
        const { objects, more } = await glacier.listArchive(check.after);
        const last = more ? (objects.at(-1)?.key ?? null) : null;
        if (more && !last) throw new Error("The bucket's list stopped halfway");
        const suspects = await repo.checkPage(check, last, objects);
        // A list can be wrong about one object; asking for it can't.
        const missing: string[] = [];
        await pool(suspects, async (key) => {
          if (!(await glacier.getArchiveObjectInfo(key))) missing.push(key);
        });
        await repo.checkNext(check, last, objects.length, missing, suspects.length >= 200);
        if (!last) return;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes("silo_lease_lost")) return;
        log.error({ err, pages }, "Comparing The Silo's bucket with the database failed");
        await repo.checkFailed(check, message).catch(() => undefined);
        return;
      }
    }
  }

  private async erase(key: string, workspaceId: string, objectId: string): Promise<void> {
    if (!isSiloKeyInWorkspace(key, workspaceId)) throw new Error("Not a Silo key of this workspace");
    await this.deps.glacier.deleteArchiveObject(key);
    await this.deps.repo.objectDeleted(objectId);
  }

  /** A deleted workspace's Glacier copies. False when some are left for the next run. Throws when one can't go. */
  async eraseWorkspace(workspaceId: string, limit = 100): Promise<boolean> {
    let objects: { id: string; archive_key: string }[];
    try {
      objects = await this.deps.repo.eraseWorkspace(workspaceId, limit);
    } catch (err) {
      if (err instanceof SiloNotInstalledError) return true;
      throw err;
    }
    if (objects.length > 0 && !this.deps.glacier.isConfigured()) {
      throw new Error("The Silo isn't configured, so its copies can't be erased");
    }
    for (const object of objects) await this.erase(object.archive_key, workspaceId, object.id);
    return objects.length < limit;
  }
}
