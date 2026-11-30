import { createHash, randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CreateBucketCommand, DeleteBucketCommand, DeleteObjectsCommand, GetObjectCommand, HeadObjectCommand, ListMultipartUploadsCommand,
  ListObjectsV2Command, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import { AwsSiloGlacierProvider } from "@/core/providers/storage/silo-glacier.provider";
import { CloudflareR2StorageProvider } from "@/core/providers/storage/cloudflare-r2.provider";
import { SiloRepository } from "@/core/repositories/silo.repository";
import { SiloService } from "@/core/services/silo.service";
import { isLoopbackUrl } from "@/lib/silo/local-endpoint";
import { env } from "@/lib/env";
import { createTestDatabase, type TestDatabase } from "../rls/supabase-test-db";

/**
 * The whole Silo over real HTTP: the real engine, the real AWS and R2 clients (both against Floci)
 * and the real SQL in an in-memory database. Nothing hosted is touched. Only Stream is faked.
 *   npm run test:silo                      Floci on http://localhost:4566
 *   SILO_TEST_MB=1024 npm run test:silo    with a bigger film
 */
const ENDPOINT = process.env.FLOCI_ENDPOINT ?? "http://localhost:4566";
const FILM_MB = Number(process.env.SILO_TEST_MB ?? 40);
if (!isLoopbackUrl(ENDPOINT)) throw new Error("FLOCI_ENDPOINT must be on this machine");

const run = `${Date.now()}-${randomBytes(3).toString("hex")}`;
const BUCKET = { silo: `silo-test-${run}`, r2: `r2-test-${run}` };
const credentials = { accessKeyId: "test", secretAccessKey: "test" };
const s3 = new S3Client({ region: "us-east-1", endpoint: ENDPOINT, forcePathStyle: true, credentials });

const id = (g: string, n: number) => `${g}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = id("0", 1), W = id("1", 1), D = id("3", 1);
const A = { film: id("4", 1), photo: id("4", 2) };
const V = { film: id("5", 1), cut: id("5", 2), photo: id("5", 3) };
const key = (asset: string, n: number, name: string) => `private/workspaces/${W}/deliveries/${D}/assets/${asset}/v${n}/${name}`;
const FILES: Record<keyof typeof V, { key: string; body: Buffer; type: string }> = {
  film: { key: key(A.film, 1, "master.mov"), body: randomBytes(FILM_MB * 1024 * 1024), type: "video/quicktime" },
  cut: { key: key(A.film, 2, "final cut (2) عربي.mp4"), body: randomBytes(2 * 1024 * 1024), type: "video/mp4" },
  photo: { key: key(A.photo, 1, "still.jpg"), body: randomBytes(300_000), type: "image/jpeg" },
};
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const SUMS = Object.fromEntries(Object.entries(FILES).map(([k, f]) => [k, sha(f.body)]));

let db: TestDatabase;
let silo: SiloService;
let glacier: AwsSiloGlacierProvider;
let r2: CloudflareR2StorageProvider;
const events: string[] = [];
const wasEnabled = env.isSiloEnabled;

const sql = (text: string) => db.owner(`reset role; ${text}`);
const client = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const lit = (v: unknown) => (v === null || v === undefined ? "null" : Array.isArray(v) ? `'{${v.join(",")}}'` : typeof v === "number" || typeof v === "boolean" ? String(v) : `'${String(v).replace(/'/g, "''")}'`);
    try {
      const rows = await db.owner(`set role service_role; select * from public.${name}(${Object.entries(args).map(([k, v]) => `${k} => ${lit(v)}`).join(", ")})`);
      const scalar = rows.length === 1 && Object.keys(rows[0]).length === 1 && Object.keys(rows[0])[0] === name;
      // The API answers with 1,000 rows at most.
      return { data: scalar ? rows[0][name] : rows.slice(0, 1000), error: null };
    } catch (err: any) {
      return { data: null, error: { code: err.code, message: err.message } };
    } finally {
      await db.owner("reset role");
    }
  },
} as any;

const list = async (bucket: string) => (await s3.send(new ListObjectsV2Command({ Bucket: bucket }))).Contents ?? [];
const head = (k: string) => s3.send(new HeadObjectCommand({ Bucket: BUCKET.silo, Key: k }));
const delivery = async () => (await sql(`select status, silo_status from public.deliveries where id = '${D}'`))[0];
const due = () => sql("update public.silo_objects set check_after = now() where check_after is not null; update public.silo_jobs set next_attempt_at = now() - interval '1 second'");
const job = async () => (await sql("select state, last_error, message from public.silo_jobs order by created_at desc limit 1"))[0];
/** Runs the worker until nothing is due or `done`, as the scheduler would. */
const work = async (done: () => Promise<boolean>, seconds = 150) => {
  const until = Date.now() + seconds * 1000;
  while (Date.now() < until) {
    await due();
    await silo.run();
    if (await done()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Not done in time: ${JSON.stringify(await job())}`);
};
const finished = async () => ["done", "failed"].includes((await job()).state);

beforeAll(async () => {
  const up = await fetch(ENDPOINT, { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!up) throw new Error(`Floci isn't running at ${ENDPOINT}. Start it first (docs/silo-operations.md).`);
  for (const bucket of Object.values(BUCKET)) await s3.send(new CreateBucketCommand({ Bucket: bucket }));
  for (const file of Object.values(FILES)) {
    await s3.send(new PutObjectCommand({ Bucket: BUCKET.r2, Key: file.key, Body: file.body, ContentType: file.type }));
  }
  db = await createTestDatabase();
  await sql(`
    set session_replication_role = replica;
    insert into auth.users (id, email) values ('${U}', 'o');
    insert into public.plans (name, slug, features) values ('S', 'starter', '{"client_links": 2, "storage_gb": 100}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W}', '${U}', 'W', 'w');
    insert into public.workspace_members (workspace_id, user_id, role) values ('${W}', '${U}', 'owner');
    insert into public.deliveries (id, workspace_id, title, share_token, status) values ('${D}', '${W}', 'Spot', 'tok', 'approved');
    insert into public.assets (id, workspace_id, delivery_id, title, type) values ('${A.film}', '${W}', '${D}', 'Film', 'video'), ('${A.photo}', '${W}', '${D}', 'Still', 'photo_gallery');
    insert into public.asset_versions (id, asset_id, version_number, raw_file_url, file_size_bytes, transcoding_status, is_active_version) values
      ('${V.film}', '${A.film}', 1, '${FILES.film.key}', ${FILES.film.body.length}, 'ready', false),
      ('${V.cut}', '${A.film}', 2, '${FILES.cut.key}', ${FILES.cut.body.length}, 'ready', true),
      ('${V.photo}', '${A.photo}', 1, '${FILES.photo.key}', ${FILES.photo.body.length}, 'ready', true);
    set session_replication_role = origin;
    insert into public.workspace_addons (stripe_subscription_id, workspace_id, kind, silo_tb, status) values ('s', '${W}', 'silo', 1, 'active');`);
  env.isSiloEnabled = true;
  glacier = new AwsSiloGlacierProvider({ region: "us-east-1", ...credentials, bucket: BUCKET.silo, endpoint: ENDPOINT });
  r2 = new CloudflareR2StorageProvider({ endpoint: ENDPOINT, ...credentials, publicBucket: BUCKET.r2, privateBucket: BUCKET.r2 } as any);
  silo = new SiloService({ repo: new SiloRepository(client), glacier, storage: r2 as any, notify: async (e) => void events.push(e) });
});

afterAll(async () => {
  env.isSiloEnabled = wasEnabled;
  // Only the two buckets this run made.
  for (const bucket of Object.values(BUCKET)) {
    const objects = await list(bucket).catch(() => []);
    if (objects.length) await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects.map((o) => ({ Key: o.Key! })) } }));
    await s3.send(new DeleteBucketCommand({ Bucket: bucket })).catch(() => undefined);
  }
  await db?.close();
});

const checkRestored = async () => {
  for (const [name, file] of Object.entries(FILES)) {
    const got = await s3.send(new GetObjectCommand({ Bucket: BUCKET.r2, Key: file.key }));
    expect(sha(Buffer.from(await got.Body!.transformToByteArray())), name).toBe(SUMS[name]);
  }
};

// One story, in order.
describe("The Silo on Floci", () => {
  let first: string[] = [];

  it("archives every version in Deep Archive and empties active storage", async () => {
    const started = Date.now();
    expect(await silo.requestArchive(D, U)).toEqual({ ok: true });
    await work(finished);
    expect(await job()).toMatchObject({ state: "done" });
    expect(await delivery()).toEqual({ status: "archived", silo_status: "archived" });
    expect(await list(BUCKET.r2)).toHaveLength(0);
    const objects = await list(BUCKET.silo);
    first = objects.map((o) => o.Key!).sort();
    expect(objects.map((o) => o.Size).sort()).toEqual(Object.values(FILES).map((f) => f.body.length).sort());
    for (const k of first) expect((await head(k)).StorageClass, k).toBe("DEEP_ARCHIVE");
    expect((await s3.send(new ListMultipartUploadsCommand({ Bucket: BUCKET.silo }))).Uploads ?? []).toHaveLength(0);
    console.info(`Archived ${FILM_MB} MB + 2 files in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  });

  it("can't be read before it's thawed, and says so", async () => {
    await expect(glacier.getObjectStream(first[0])).rejects.toMatchObject({ name: "InvalidObjectState" });
    expect(await glacier.checkRestoreStatus(first[0])).toMatchObject({ isRestored: false, inProgress: false, status: "archived" });
  });

  it("reports an object that isn't there as missing, not as an error", async () => {
    expect(await glacier.checkRestoreStatus("silo/none")).toMatchObject({ status: "not_found" });
    expect(await glacier.getArchiveObjectInfo("silo/none")).toBeNull();
  });

  it("thaws, copies back byte for byte, and gives the delivery its status back", async () => {
    const started = Date.now();
    expect(await silo.requestRestore(D, U, 100 * 1024 ** 3)).toEqual({ ok: true });
    const states = new Set<string>();
    await work(async () => (states.add((await job()).state), finished()));
    expect(await job()).toMatchObject({ state: "done" });
    expect(await delivery()).toEqual({ status: "approved", silo_status: "restored" });
    await checkRestored();
    // With a restore delay set in Floci, the job has to wait for it.
    if (process.env.FLOCI_RESTORE_DELAY) expect(states).toContain("waiting");
    console.info(`Restored in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  });

  it("asking again for something thawed or thawing isn't an error", async () => {
    // Still thawed: AWS sends no event for it, so it must not be waited for.
    expect(await glacier.requestRestore({ key: first[0], tier: "Bulk", days: 7 })).toMatchObject({ status: "already_restored" });
  });

  it("archives again without uploading what's already there", async () => {
    const uploads = vi.spyOn(glacier, "archiveStream");
    expect(await silo.requestArchive(D, U)).toEqual({ ok: true });
    await work(finished);
    expect(uploads).not.toHaveBeenCalled();
    uploads.mockRestore();
    expect((await list(BUCKET.silo)).map((o) => o.Key!).sort()).toEqual(first);
    expect(await list(BUCKET.r2)).toHaveLength(0);
  });

  it("throws away a copy that was damaged on the way, then succeeds", async () => {
    expect(await silo.requestRestore(D, U, 100 * 1024 ** 3)).toEqual({ ok: true });
    const real = glacier.getObjectStream.bind(glacier);
    const spy = vi.spyOn(glacier, "getObjectStream").mockImplementationOnce(async (k) => {
      const object = await real(k);
      const chunks: Buffer[] = [];
      for await (const chunk of object.stream) chunks.push(Buffer.from(chunk as Buffer));
      const body = Buffer.concat(chunks);
      body[0] ^= 1;
      return { ...object, stream: Readable.from([body]) };
    });
    let damaged = false;
    await work(async () => {
      if (/isn't the file/.test((await job()).last_error ?? "")) damaged = true;
      return finished();
    });
    spy.mockRestore();
    expect(damaged).toBe(true);
    expect(await job()).toMatchObject({ state: "done" });
    await checkRestored();
  });

  it("leaves nothing behind when an upload breaks halfway", async () => {
    const before = (await list(BUCKET.silo)).length;
    async function* broken() {
      yield randomBytes(12 * 1024 * 1024);
      throw new Error("connection lost");
    }
    await expect(
      glacier.archiveStream({ stream: Readable.from(broken()), targetKey: "silo/broken", contentLength: 40 * 1024 * 1024 })
    ).rejects.toThrow("connection lost");
    expect(await list(BUCKET.silo)).toHaveLength(before);
    expect((await s3.send(new ListMultipartUploadsCommand({ Bucket: BUCKET.silo }))).Uploads ?? []).toHaveLength(0);
  });

  it("deletes an archived project's copies for good", async () => {
    expect(await silo.requestArchive(D, U)).toEqual({ ok: true });
    await work(finished);
    await silo.compare();
    expect(await silo.checkStatus()).toMatchObject({ open: 0, error: null });
    const cover = `private/workspaces/${W}/deliveries/${D}/cover/a/1.jpg`;
    const thumb = `private/workspaces/${W}/deliveries/${D}/assets/${A.film}/thumbnails/1.jpg`;
    const other = `private/workspaces/${W}/deliveries/${D.replace(/^./, "e")}/cover/a/1.jpg`;
    for (const Key of [cover, thumb, other]) await s3.send(new PutObjectCommand({ Bucket: BUCKET.r2, Key, Body: "x" }));
    expect(await silo.deleteArchived(D, U)).toBe(true);
    await sql("update public.silo_leftovers set next_at = now()");
    await silo.run();
    expect(await list(BUCKET.silo)).toHaveLength(0);
    expect((await list(BUCKET.r2)).map((o) => o.Key)).toEqual([other]);
    // A stray object and a lost one, over the real list.
    await s3.send(new PutObjectCommand({ Bucket: BUCKET.silo, Key: "silo/stray é", Body: "x" }));
    await sql("update public.silo_checks set started_at = started_at - interval '25 hours'");
    await silo.compare();
    expect((await silo.checkStatus())!.sample).toMatchObject([{ archive_key: "silo/stray é", problem: "extra" }]);
    expect(await list(BUCKET.silo)).toHaveLength(1);
    expect(events).not.toContain("failed");
  });
});
