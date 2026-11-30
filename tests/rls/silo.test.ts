import { Readable } from "node:stream";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SiloNotInstalledError, SiloRepository } from "@/core/repositories/silo.repository";
import { SiloService } from "@/core/services/silo.service";
import { MockSiloGlacierProvider } from "@/core/providers/storage/silo-glacier.provider";
import { env } from "@/lib/env";
import { createTestDatabase, type TestDatabase } from "./supabase-test-db";

/** 20261210120000_silo.sql and the engine, together: the real service on the real functions. */

const id = (group: string, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const U = { owner: id("0", 1), admin: id("0", 2), stranger: id("0", 3) };
const W = id("1", 1);
const D = id("3", 1);
const A = { film: id("4", 1), photo: id("4", 2), trashed: id("4", 3) };
const V = { film1: id("5", 1), film2: id("5", 2), photo: id("5", 3), trashed: id("5", 4) };
const UID = "0123456789abcdef0123456789abcdef";
const raw = (asset: string, n: number, ext: string) => `private/workspaces/${W}/deliveries/${D}/assets/${asset}/v${n}/master.${ext}`;
const RAW = { film1: raw(A.film, 1, "mov"), film2: raw(A.film, 2, "mov"), photo: raw(A.photo, 1, "jpg") };
const TB = 1024 ** 4;
const MIGRATION_ERROR = "delivery_in_silo";

let db: TestDatabase;
beforeAll(async () => {
  db = await createTestDatabase();
}, 180_000);
afterAll(() => db?.close());

const rows = (sql: string) => db.owner(`reset role; ${sql}`);
const one = async (sql: string) => (await rows(sql))[0];

/** supabase-js's rpc, as the service role. */
const client = {
  rpc: async (name: string, args: Record<string, unknown>) => {
    const literal = (v: unknown) =>
      v === null || v === undefined ? "null" : Array.isArray(v) ? `'{${v.join(",")}}'` : typeof v === "number" || typeof v === "boolean" ? String(v) : `'${String(v).replace(/'/g, "''")}'`;
    const list = Object.entries(args).map(([key, value]) => `${key} => ${literal(value)}`).join(", ");
    try {
      const result = await db.owner(`set role service_role; select * from public.${name}(${list})`);
      const scalar = result.length === 1 && Object.keys(result[0]).length === 1 && Object.keys(result[0])[0] === name;
      // The API answers with 1,000 rows at most.
      return { data: scalar ? result[0][name] : result.slice(0, 1000), error: null };
    } catch (err: any) {
      return { data: null, error: { code: err.code, message: err.message } };
    } finally {
      await db.owner("reset role");
    }
  },
} as any;

class Glacier extends MockSiloGlacierProvider {
  thawed = false;
  isConfigured() {
    return true;
  }
  get objects() {
    return this.mockStore;
  }
  async checkRestoreStatus(key: string) {
    const status = await super.checkRestoreStatus(key);
    if (status.isRestored && !this.thawed) return { isRestored: false, inProgress: true, status: "restoring" as const };
    return status;
  }
  /** The seven days are over. */
  freeze() {
    for (const item of this.mockStore.values()) item.restoredUntil = undefined;
  }
}

let glacier: Glacier;
let r2: Map<string, Buffer>;
let videos: Map<string, string>;
let storage: any;
let events: string[];
let repo: SiloRepository;
let silo: SiloService;
const wasEnabled = env.isSiloEnabled;

beforeEach(async () => {
  env.isSiloEnabled = true;
  glacier = new Glacier();
  r2 = new Map([
    [RAW.film1, Buffer.from("film one!!")],
    [RAW.film2, Buffer.from("film two, longer")],
    [RAW.photo, Buffer.from("photo")],
  ]);
  videos = new Map([[UID, W]]);
  events = [];
  let made = 0;
  storage = {
    headObject: vi.fn(async (key: string) => (r2.has(key) ? { sizeBytes: r2.get(key)!.length, contentType: "video/quicktime" } : null)),
    getObjectStream: vi.fn(async (key: string) => ({ stream: Readable.from([r2.get(key)!]) })),
    putObjectStream: vi.fn(async (key: string, body: any) => {
      const chunks: Buffer[] = [];
      for await (const chunk of body) chunks.push(Buffer.from(chunk));
      r2.set(key, Buffer.concat(chunks));
    }),
    deleteAsset: vi.fn(async (key: string) => void (r2.delete(key), videos.delete(key))),
    getStreamVideo: vi.fn(async (uid: string) => (videos.has(uid) ? { uid, creator: videos.get(uid), workspaceId: null } : null)),
    listDeliveryObjects: vi.fn(async (w: string, d: string, part: any) => {
      const prefix = `private/workspaces/${w}/deliveries/${d}/${part.assetId ? `assets/${part.assetId}` : "cover"}/`;
      return [...r2.keys()].filter((key) => key.startsWith(prefix));
    }),
    getSecurePlaybackUrl: vi.fn(async (key: string) => `https://r2.test/${key}`),
    copyFromUrl: vi.fn(async (_url: string, meta: any) => {
      const uid = (++made).toString(16).padStart(32, "a");
      videos.set(uid, meta.creator);
      return { uid, status: "processing" };
    }),
  };
  repo = new SiloRepository(client);
  silo = new SiloService({ repo, glacier, storage, notify: async (event) => void events.push(event) });

  await rows(`
    set session_replication_role = replica;
    delete from public.silo_events; delete from public.silo_leftovers; delete from public.silo_checks; delete from public.silo_findings; delete from public.share_links; delete from public.silo_objects; delete from public.silo_jobs; delete from public.project_assets; delete from public.projects;
    delete from public.asset_versions; delete from public.assets; delete from public.deliveries; delete from public.workspace_addons;
    delete from public.workspace_features; delete from public.workspace_members; delete from public.subscriptions;
    delete from public.workspaces; delete from public.plans; delete from auth.users;
    insert into auth.users (id, email) values ('${U.owner}', 'o'), ('${U.admin}', 'a'), ('${U.stranger}', 's');
    insert into public.plans (name, slug, features) values ('S', 'starter', '{"client_links": 2, "team_seats": 5, "storage_gb": 10}');
    insert into public.workspaces (id, owner_id, brand_name, slug) values ('${W}', '${U.owner}', 'W', 'w');
    insert into public.workspace_members (workspace_id, user_id, role) values ('${W}', '${U.owner}', 'owner'), ('${W}', '${U.admin}', 'admin');
    insert into public.deliveries (id, workspace_id, title, share_token, status) values ('${D}', '${W}', 'Spot', 'tok', 'in_review');
    insert into public.assets (id, workspace_id, delivery_id, title, type, is_archived) values
      ('${A.film}', '${W}', '${D}', 'Film', 'video', false), ('${A.photo}', '${W}', '${D}', 'Photo', 'photo_gallery', false),
      ('${A.trashed}', '${W}', '${D}', 'Old', 'video', true);
    insert into public.asset_versions (id, asset_id, version_number, raw_file_url, hls_manifest_url, thumbnail_url, file_size_bytes, transcoding_status, is_active_version) values
      ('${V.film1}', '${A.film}', 1, '${RAW.film1}', null, null, 10, 'ready', false),
      ('${V.film2}', '${A.film}', 2, '${RAW.film2}', 'https://s.test/${UID}/manifest/video.m3u8', 'https://s.test/${UID}/thumbnails/t.jpg', 16, 'ready', true),
      ('${V.photo}', '${A.photo}', 1, '${RAW.photo}', null, '${RAW.photo}', 5, 'ready', true),
      ('${V.trashed}', '${A.trashed}', 1, '${raw(A.trashed, 1, "mov")}', null, null, 7, 'ready', true);
    set session_replication_role = origin;
    insert into public.workspace_addons (stripe_subscription_id, workspace_id, kind, silo_tb, status) values ('sub_silo', '${W}', 'silo', 1, 'active');
    select public.recalculate_workspace_storage('${W}');
  `);
});
afterAll(() => {
  env.isSiloEnabled = wasEnabled;
});

const delivery = () => one(`select status, silo_status, silo_previous_status from public.deliveries where id = '${D}'`);
const job = () => one(`select * from public.silo_jobs order by created_at desc, id limit 1`);
/** As if time passed: due again, and a lease left by a crash has run out. */
const due = () => rows(`update public.silo_objects set check_after = now() - interval '1 second' where check_after is not null; update public.silo_jobs set next_attempt_at = now() - interval '1 second', lease_until = now() - interval '1 second' where state in ('queued', 'waiting', 'cleanup')`);
const settle = async () => {
  for (let i = 0; i < 40; i++) {
    await due();
    if ((await silo.run()).steps === 0) return;
  }
};
const archive = async () => {
  expect(await silo.requestArchive(D, U.owner)).toEqual({ ok: true });
  await silo.run();
};
const GB10 = 10 * 1024 ** 3;
const restore = async () => {
  expect(await silo.requestRestore(D, U.owner, GB10)).toEqual({ ok: true });
  glacier.thawed = true;
  await settle();
};
const codes = async () => (await repo.precheck(D)).blockers.map((b) => b.code);

describe("archiving", () => {
  it("moves every version, frees the space, and deletes the originals and streaming copy", async () => {
    await archive();
    expect(await delivery()).toMatchObject({ status: "archived", silo_status: "archived", silo_previous_status: "in_review" });
    expect(r2.size).toBe(0);
    expect(videos.size).toBe(0);
    expect([...glacier.objects.values()].map((o) => o.buffer.toString()).sort()).toEqual(["film one!!", "film two, longer", "photo"]);
    expect((await rows(`select raw_file_url from public.asset_versions where id <> '${V.trashed}'`)).every((v) => v.raw_file_url.startsWith("silo://"))).toBe(true);
    expect(Number((await one(`select storage_used_bytes from public.workspaces`)).storage_used_bytes)).toBe(0);
    expect((await repo.usage(W)).usedBytes).toBe(31);
    expect(await job()).toMatchObject({ state: "done" });
    expect(events).toEqual(["archived"]);
  });

  it("leaves files that were in Trash where they are", async () => {
    await archive();
    expect(await one(`select in_silo, is_archived from public.assets where id = '${A.trashed}'`)).toEqual({ in_silo: false, is_archived: true });
    expect(await one(`select in_silo, is_archived from public.assets where id = '${A.film}'`)).toEqual({ in_silo: true, is_archived: true });
  });

  it("deletes nothing before all files are stored and the delivery has moved over", async () => {
    let wasCommitted = true;
    storage.deleteAsset.mockImplementation(async (key: string) => {
      if ((await delivery()).silo_status !== "archived") wasCommitted = false;
      r2.delete(key);
      videos.delete(key);
    });
    await archive();
    expect(storage.deleteAsset).toHaveBeenCalled();
    expect(wasCommitted).toBe(true);
  });

  it("doesn't delete another workspace's streaming copy", async () => {
    videos.set(UID, id("1", 9));
    await archive();
    expect(videos.has(UID)).toBe(true);
  });

  it.each([
    ["a truncated upload", () => vi.spyOn(glacier, "getArchiveObjectInfo").mockResolvedValue({ sizeBytes: 2, storageClass: "DEEP_ARCHIVE" })],
    ["Glacier being down", () => vi.spyOn(glacier, "archiveStream").mockRejectedValue(new Error("down"))],
  ])("gives up on %s with every file still in place", async (_name, breakIt) => {
    breakIt();
    await silo.requestArchive(D, U.owner);
    await settle();
    expect(await delivery()).toMatchObject({ status: "in_review", silo_status: null });
    expect(r2.size).toBe(3);
    expect(await job()).toMatchObject({ state: "failed" });
    expect(events).toEqual(["failed"]);
    expect((await rows("select 1 from public.silo_objects where state = 'uploading'"))).toHaveLength(0);
    vi.restoreAllMocks();
    await silo.run();
    expect(glacier.objects.size).toBe(0); // the leftovers were cleaned out of Glacier
  });

  it("keeps the original when its Glacier copy has disappeared before cleaning up", async () => {
    await silo.requestArchive(D, U.owner);
    const real = glacier.getArchiveObjectInfo.bind(glacier);
    vi.spyOn(glacier, "getArchiveObjectInfo").mockImplementation(async (key) =>
      (await delivery()).silo_status === "archived" ? null : real(key)
    );
    await settle();
    expect(r2.size).toBe(3);
    expect(await job()).toMatchObject({ state: "cleanup" });
  });

  it("survives a crash after any step", async () => {
    const names = ["begin", "stored", "commit", "sourceDeleted", "release"] as const;
    for (const name of names) {
      for (const when of ["before", "after"] as const) {
        await rows(`update public.deliveries set silo_status = null, status = 'in_review' where id = '${D}'`);
        const real = (repo as any)[name];
        let crashed = false;
        (repo as any)[name] = async (...args: any[]) => {
          if (crashed) return real(...args);
          crashed = true;
          if (when === "after") await real(...args);
          // A killed process does nothing more, not even let go of the job.
          const { release, fail } = repo as any;
          (repo as any).release = (repo as any).fail = async () => { throw new Error("killed"); };
          setTimeout(() => Object.assign(repo, { release, fail }), 0);
          throw new Error("killed");
        };
        await silo.requestArchive(D, U.owner);
        await silo.run().catch(() => undefined);
        await new Promise((resolve) => setTimeout(resolve, 5));
        (repo as any)[name] = real;
        expect(crashed, name).toBe(true);
        await settle();
        expect(await job(), `${name} ${when}`).toMatchObject({ state: "done" });
        expect([await delivery(), r2.size], `${name} ${when}`).toEqual([expect.objectContaining({ silo_status: "archived" }), 0]);
        // Back to the start for the next one.
        await rows(`
          set session_replication_role = replica;
          delete from public.silo_events; delete from public.silo_leftovers; delete from public.silo_checks; delete from public.silo_findings; delete from public.share_links; delete from public.silo_objects; delete from public.silo_jobs;
          update public.assets set in_silo = false, is_archived = false where id <> '${A.trashed}';
          update public.asset_versions set silo_archive_key = null, raw_file_url = case id when '${V.film1}' then '${RAW.film1}' when '${V.film2}' then '${RAW.film2}' when '${V.photo}' then '${RAW.photo}' else raw_file_url end;
          set session_replication_role = origin;`);
        r2.set(RAW.film1, Buffer.from("film one!!")).set(RAW.film2, Buffer.from("film two, longer")).set(RAW.photo, Buffer.from("photo"));
        glacier.objects.clear();
      }
    }
  }, 120_000);

  it("starts once, however often it's asked", async () => {
    const results = await Promise.all([silo.requestArchive(D, U.owner), silo.requestArchive(D, U.admin)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it("a run that lost its job to another one changes nothing more", async () => {
    await silo.requestArchive(D, U.owner);
    const stale = (await repo.claim())!;
    await due();
    const taken = (await repo.claim())!;
    expect(taken.id).toBe(stale.id);
    await expect(repo.commit(stale)).rejects.toThrow(/silo_lease_lost/);
    await expect(repo.begin(stale, V.film1, "silo/x", 1, null)).rejects.toThrow(/silo_lease_lost/);
  });

  it("a run whose time is up changes nothing more, even before another takes over", async () => {
    await silo.requestArchive(D, U.owner);
    const late = (await repo.claim())!;
    await due();
    await expect(repo.hold(late)).rejects.toThrow(/silo_lease_lost/);
  });

  it("refuses to commit while a version isn't stored", async () => {
    await silo.requestArchive(D, U.owner);
    const held = (await repo.claim())!;
    await expect(repo.commit(held)).rejects.toThrow(/silo_incomplete/);
  });
});

describe("what stands in the way", () => {
  it("nothing, for a finished delivery", async () => expect(await codes()).toEqual([]));
  it.each([
    ["uploading", `insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, transcoding_status, is_active_version) values ('${A.film}', 3, '${raw(A.film, 3, "mov")}', 1, 'pending', false)`],
    ["uploading", `update public.asset_versions set transcoding_status = 'processing' where id = '${V.film2}'`],
    ["no_master", `update public.asset_versions set raw_file_url = 'https://s.test/${UID}/manifest/video.m3u8' where id = '${V.film1}'`],
    ["no_master", `update public.asset_versions set raw_file_url = 'private/workspaces/${id("1", 9)}/deliveries/${D}/x.mov' where id = '${V.film1}'`],
    ["shared", `update public.asset_versions set raw_file_url = '${RAW.film2}' where id = '${V.film1}'`],
    ["empty", `update public.assets set is_archived = true`],
    ["busy", `update public.deliveries set status = 'archived'`],
    ["recovery", `update public.deliveries set is_recovery = true`],
    ["no_capacity", `delete from public.workspace_addons`],
    ["no_capacity", `update public.workspace_addons set status = 'canceled'`],
    ["capacity", `update public.asset_versions set file_size_bytes = ${2 * TB} where id = '${V.film1}'`],
    ["portfolio", `set session_replication_role = replica; insert into public.project_assets (project_id, asset_id) values ('${id("8", 1)}', '${A.film}'); set session_replication_role = origin`],
  ])("%s", async (code, sql) => {
    await rows(sql);
    expect(await codes()).toContain(code);
    expect((await silo.requestArchive(D, U.owner)).ok).toBe(false);
    expect((await delivery()).silo_status).toBeNull();
  });

  it("an upload abandoned a day ago doesn't", async () => {
    await rows(`insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, transcoding_status, created_at, is_active_version) values ('${A.film}', 3, 'x', 1, 'pending', now() - interval '2 days', false)`);
    expect(await codes()).toEqual([]);
    await archive();
    expect(await delivery()).toMatchObject({ silo_status: "archived" });
  });

  it("two archives that fit one at a time but not together", async () => {
    await rows(`
      update public.asset_versions set file_size_bytes = ${0.6 * TB} where id = '${V.film1}';
      insert into public.deliveries (id, workspace_id, title, share_token) values ('${id("3", 2)}', '${W}', 'Two', 'tok2');
      insert into public.assets (id, workspace_id, delivery_id, title, type) values ('${id("4", 9)}', '${W}', '${id("3", 2)}', 'F', 'video');
      insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, transcoding_status, is_active_version)
        values ('${id("4", 9)}', 1, 'private/workspaces/${W}/deliveries/${id("3", 2)}/f.mov', ${0.6 * TB}, 'ready', true)`);
    expect((await silo.requestArchive(D, U.owner)).ok).toBe(true);
    const second = await silo.requestArchive(id("3", 2), U.owner);
    expect(second).toMatchObject({ ok: false, error: expect.stringContaining("Not enough Silo storage") });
  });
});

describe("restoring", () => {
  it("brings everything back as it was: files, status, quota and a playable copy", async () => {
    await archive();
    await restore();
    expect(await delivery()).toMatchObject({ status: "in_review", silo_status: "restored", silo_previous_status: null });
    expect([...r2.entries()].map(([k, v]) => [k, v.toString()]).sort()).toEqual(
      [[RAW.film1, "film one!!"], [RAW.film2, "film two, longer"], [RAW.photo, "photo"]].sort()
    );
    const film = await one(`select * from public.asset_versions where id = '${V.film2}'`);
    expect(film).toMatchObject({ raw_file_url: RAW.film2, silo_archive_key: null, transcoding_status: "processing" });
    expect(film.hls_manifest_url).toMatch(/[a-f0-9]{32}\/manifest/);
    expect(film.thumbnail_url).toMatch(/[a-f0-9]{32}\/thumbnails/);
    expect(await one(`select raw_file_url, thumbnail_url from public.asset_versions where id = '${V.photo}'`)).toEqual({ raw_file_url: RAW.photo, thumbnail_url: RAW.photo });
    expect(Number((await one(`select storage_used_bytes as n from public.workspaces`)).n)).toBe(16 + Math.round(16 * 0.35) + 5);
    expect(events).toEqual(["archived", "ready"]);
  });

  it("waits while AWS thaws, and looks at once when AWS says it's done", async () => {
    await archive();
    await silo.requestRestore(D, U.owner, GB10);
    await silo.run();
    expect(await job()).toMatchObject({ state: "waiting" });
    expect(r2.size).toBe(0);
    glacier.thawed = true;
    expect((await silo.run()).steps).toBe(0);
    expect(await silo.wake("silo/someone/else")).toBe(false);
    for (const key of glacier.objects.keys()) expect(await silo.wake(key)).toBe(true);
    await silo.run();
    expect((await delivery()).silo_status).toBe("restored");
  });

  it("doesn't wait for a copy that is still thawed from last time", async () => {
    await archive();
    await silo.requestRestore(D, U.owner, GB10);
    glacier.thawed = true;
    vi.spyOn(glacier, "requestRestore").mockImplementation(async ({ key }) => {
      glacier.objects.get(key)!.restoredUntil = new Date(Date.now() + 1e9);
      return { status: "already_restored", estimatedHours: 0, tier: "Bulk" };
    });
    await silo.run();
    expect((await delivery()).silo_status).toBe("restored");
  });

  it("asks again when the thawed copy has gone cold", async () => {
    await archive();
    await silo.requestRestore(D, U.owner, GB10);
    await silo.run();
    glacier.freeze();
    const asked = vi.spyOn(glacier, "requestRestore");
    await due();
    await silo.run();
    expect(asked).toHaveBeenCalledTimes(3);
    glacier.thawed = true;
    await settle();
    expect((await delivery()).silo_status).toBe("restored");
  });

  it("never accepts a copy that isn't the file", async () => {
    await archive();
    const key = [...glacier.objects.keys()][0];
    const object = glacier.objects.get(key)!;
    object.buffer = Buffer.alloc(object.buffer.length, "x");
    await restore();
    expect(await job()).toMatchObject({ state: "failed" });
    expect(await delivery()).toMatchObject({ status: "archived", silo_status: "archived" });
    expect((await rows(`select raw_file_url from public.asset_versions where id <> '${V.trashed}'`)).every((v) => v.raw_file_url.startsWith("silo://"))).toBe(true);
  });

  it("says so when an object is missing, and keeps the delivery archived", async () => {
    await archive();
    glacier.objects.delete([...glacier.objects.keys()][0]);
    await restore();
    expect(await job()).toMatchObject({ state: "failed", message: expect.stringContaining("can't be found") });
    expect((await delivery()).silo_status).toBe("archived");
  });

  it("waits for a free room instead of failing", async () => {
    await archive();
    await rows(`insert into public.deliveries (workspace_id, title, share_token) values ('${W}', 'b', 'b'), ('${W}', 'c', 'c')`);
    await silo.requestRestore(D, U.owner, GB10);
    glacier.thawed = true;
    for (let i = 0; i < 12; i++) { await due(); await silo.run(); }
    expect(await job()).toMatchObject({ message: expect.stringContaining("no free room") });
    expect((await delivery()).silo_status).toBe("restoring");
    await rows(`delete from public.deliveries where share_token = 'c'`);
    await settle();
    expect((await delivery()).silo_status).toBe("restored");
  });

  it("finishes without a streaming copy rather than never", async () => {
    await archive();
    storage.copyFromUrl.mockRejectedValue(new Error("Stream is down"));
    await restore();
    expect((await delivery()).silo_status).toBe("restored");
    expect(await job()).toMatchObject({ state: "done" });
    expect(events).toContain("ready");
  });

  it("needs the active storage for it", async () => {
    await archive();
    expect(await silo.requestRestore(D, U.owner, 20)).toMatchObject({ ok: false, error: expect.stringContaining("more free storage") });
    expect((await delivery()).silo_status).toBe("archived");
  });

  it("counts against half of what was bought, for a year, failed restores aside", async () => {
    await archive();
    await rows(`insert into public.silo_jobs (workspace_id, delivery_id, kind, state, bytes) values ('${W}', '${id("3", 9)}', 'restore', 'done', ${TB / 2})`);
    expect(await silo.requestRestore(D, U.owner, GB10)).toMatchObject({ ok: false, error: expect.stringContaining("free restores left") });
    await rows(`update public.silo_jobs set state = 'failed' where kind = 'restore'`);
    expect((await repo.usage(W)).restoredBytes).toBe(0);
    await rows(`update public.silo_jobs set state = 'done', created_at = now() - interval '366 days' where kind = 'restore'`);
    expect((await silo.requestRestore(D, U.owner, GB10)).ok).toBe(true);
  });

  it("stays possible for 90 days after the add-on ends, then locks, and opens again on renewal", async () => {
    await archive();
    await rows(`update public.workspace_addons set status = 'canceled'`);
    expect(await repo.usage(W)).toMatchObject({ capacityBytes: 0, allowanceBytes: TB / 2 });
    // A repeated event doesn't start the 90 days again.
    await rows(`alter table public.workspace_addons disable trigger user; update public.workspace_addons set lapsed_at = now() - interval '91 days'; alter table public.workspace_addons enable trigger user`);
    await rows(`update public.workspace_addons set status = 'canceled', updated_at = now()`);
    expect(await silo.requestRestore(D, U.owner, GB10)).toMatchObject({ ok: false, error: expect.stringContaining("your files are kept") });
    await rows(`update public.workspace_addons set status = 'active'`);
    expect((await silo.requestRestore(D, U.owner, GB10)).ok).toBe(true);
    expect((await repo.usage(W)).lapsedAt).toBeNull();
  });

  it("gets the same 90 days when an active add-on goes to 0 TB", async () => {
    await archive();
    await rows(`update public.workspace_addons set silo_tb = 0`);
    const usage = await repo.usage(W);
    expect(usage).toMatchObject({ capacityBytes: 0, allowanceBytes: TB / 2 });
    expect(usage.lapsedAt).not.toBeNull();
    // Cancelled after that: still counted from the first day.
    await rows(`alter table public.workspace_addons disable trigger user; update public.workspace_addons set lapsed_at = now() - interval '91 days'; alter table public.workspace_addons enable trigger user`);
    await rows(`update public.workspace_addons set status = 'canceled'`);
    expect(await silo.requestRestore(D, U.owner, GB10)).toMatchObject({ ok: false });
    await rows(`update public.workspace_addons set status = 'active', silo_tb = 2`);
    expect(await repo.usage(W)).toMatchObject({ capacityBytes: 2 * TB, allowanceBytes: TB, lapsedAt: null });
  });

  it("says what is paid, when it ends, and since when a payment fails", async () => {
    expect(await repo.billing(W)).toEqual({ grantedTb: null, paid: { subscriptionId: "sub_silo", tb: 1, status: "active", renewsAt: null, cancelAt: null } });
    const since = async () => (await rows(`select past_due_at::text as at from public.workspace_addons`))[0].at;
    await rows(`update public.workspace_addons set status = 'past_due', cancel_at = '2027-01-01'`);
    const first = await since();
    expect(first).not.toBeNull();
    await rows(`update public.workspace_addons set updated_at = now()`);
    expect(await since()).toBe(first);
    expect((await repo.billing(W)).paid).toMatchObject({ status: "past_due", cancelAt: expect.anything() });
    await rows(`update public.workspace_addons set status = 'active'`);
    expect(await since()).toBeNull();
    await rows(`update public.workspace_addons set status = 'canceled'; insert into public.workspace_features (workspace_id, features) values ('${W}', '{"silo_tb": 3}')`);
    expect(await repo.billing(W)).toEqual({ grantedTb: 3, paid: null });
    await rows(`delete from public.workspace_addons`);
    expect(await repo.billing(W)).toEqual({ grantedTb: 3, paid: null });
  });

  it("keeps the billing from signed-in members", async () => {
    for (const role of ["anon", "authenticated"]) {
      const [row] = await rows(`select has_function_privilege('${role}', 'public.silo_billing(uuid)', 'execute') as billing, has_function_privilege('${role}', 'public.silo_usage(uuid)', 'execute') as usage`);
      expect(row).toEqual({ billing: false, usage: false });
    }
  });
});

describe("archiving again", () => {
  it("uses the kept copy when the file is the same, and frees the space again", async () => {
    await archive();
    await restore();
    await rows(`update public.asset_versions set transcoding_status = 'ready' where transcoding_status = 'processing'`);
    const uploads = vi.spyOn(glacier, "archiveStream");
    await settle();
    await archive();
    expect(uploads).not.toHaveBeenCalled();
    expect(r2.size).toBe(0);
    expect(Number((await one(`select storage_used_bytes as n from public.workspaces`)).n)).toBe(0);
    expect((await repo.usage(W)).usedBytes).toBe(31);
    glacier.freeze();
    await restore();
    expect(r2.get(RAW.film2)!.toString()).toBe("film two, longer");
  });

  it("doesn't trust the kept copy for a file that changed", async () => {
    await archive();
    await restore();
    await rows(`update public.asset_versions set transcoding_status = 'ready' where transcoding_status = 'processing'`);
    r2.set(RAW.photo, Buffer.from("PHOTO"));
    await archive();
    expect(glacier.objects.size).toBe(3);
    glacier.freeze();
    await restore();
    expect(r2.get(RAW.photo)!.toString()).toBe("PHOTO");
  });
});

describe("large projects", () => {
  const N = 1300;
  const big = async () => {
    const key = (i: number) => `private/workspaces/${W}/deliveries/${D}/assets/p${i}.jpg`;
    await rows(`
      with a as (insert into public.assets (workspace_id, delivery_id, title, type, sort_order)
        select '${W}', '${D}', 'p', 'photo_gallery', g from generate_series(1, ${N}) g returning id, sort_order)
      insert into public.asset_versions (asset_id, version_number, raw_file_url, thumbnail_url, file_size_bytes, transcoding_status, is_active_version)
      select id, 1, k, k, 5, 'ready', true from a, lateral (select 'private/workspaces/${W}/deliveries/${D}/assets/p' || sort_order || '.jpg' as k) x`);
    for (let i = 1; i <= N; i++) r2.set(key(i), Buffer.from("photo"));
    return key;
  };

  it("archives and restores more files than an API answer holds, looking at each once", async () => {
    const key = await big();
    expect(await silo.requestArchive(D, U.owner)).toEqual({ ok: true });
    await settle();
    expect(await job()).toMatchObject({ state: "done" });
    expect(glacier.objects.size).toBe(N + 3);
    expect(r2.size).toBe(0);
    expect(Number((await one("select storage_used_bytes as n from public.workspaces")).n)).toBe(0);

    glacier.thawed = true;
    const looks = vi.spyOn(glacier, "checkRestoreStatus");
    const asks = vi.spyOn(glacier, "requestRestore");
    await restore();
    expect((await delivery()).silo_status).toBe("restored");
    expect(r2.size).toBe(N + 3);
    expect(r2.has(key(N))).toBe(true);
    expect(asks).toHaveBeenCalledTimes(N + 3);
    expect(looks).toHaveBeenCalledTimes(N + 3);
    expect(Number((await one("select storage_used_bytes as n from public.workspaces")).n)).toBe(16 + Math.round(16 * 0.35) + 5 + N * 5);
  }, 120_000);

  it("looks only at files that are due while the rest is thawing", async () => {
    await archive();
    await silo.requestRestore(D, U.owner, GB10);
    await silo.run();
    const looks = vi.spyOn(glacier, "checkRestoreStatus");
    await rows("update public.silo_jobs set next_attempt_at = now()");
    await silo.run();
    expect(looks).not.toHaveBeenCalled();
    await silo.wake([...glacier.objects.keys()][0]);
    await silo.run();
    expect(looks).toHaveBeenCalledTimes(1);
  });

  it("works on several jobs at once, and never twice on one", async () => {
    const others = [2, 3].map((n) => id("3", n));
    for (const other of others) {
      const k = `private/workspaces/${W}/deliveries/${other}/f.jpg`;
      r2.set(k, Buffer.from("photo"));
      await rows(`
        update public.plans set features = features || '{"client_links": -1}';
        insert into public.deliveries (id, workspace_id, title, share_token) values ('${other}', '${W}', 'x', '${other}');
        with a as (insert into public.assets (workspace_id, delivery_id, title, type) values ('${W}', '${other}', 'f', 'photo_gallery') returning id)
        insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes, transcoding_status, is_active_version) select id, 1, '${k}', 5, 'ready', true from a`);
    }
    for (const d of [D, ...others]) expect((await silo.requestArchive(d, U.owner)).ok).toBe(true);
    let busy = 0;
    let most = 0;
    const real = glacier.archiveStream.bind(glacier);
    vi.spyOn(glacier, "archiveStream").mockImplementation(async (p) => {
      most = Math.max(most, ++busy);
      await new Promise((resolve) => setTimeout(resolve, 20));
      try { return await real(p); } finally { busy--; }
    });
    await silo.run();
    expect(most).toBeGreaterThan(3);
    expect(await rows("select distinct silo_status from public.deliveries")).toEqual([{ silo_status: "archived" }]);
    expect(glacier.objects.size).toBe(5);
    expect(events).toHaveLength(3);
  });

  it("doesn't start a file this run has no time to finish", async () => {
    await rows(`update public.asset_versions set file_size_bytes = 5000000000 where id = '${V.film1}'`);
    await silo.requestArchive(D, U.owner);
    const uploads = vi.spyOn(glacier, "archiveStream");
    let t = 0;
    const result = await silo.run(1e9, () => (t += 70_000));
    expect(result.failed).toBe(0);
    expect(uploads).not.toHaveBeenCalled();
    expect(await job()).toMatchObject({ state: "queued", attempts: 0 });
  });
});

describe("what needs a person", () => {
  const problems = async () => (await silo.problems()).map((p) => p.problem);

  it("nothing, normally", async () => {
    await archive();
    await silo.requestRestore(D, U.owner, GB10);
    await silo.run();
    expect(await problems()).toEqual([]);
  });

  it.each([
    ["not thawed after 72 hours", "kind = 'restore', state = 'waiting', thaw_requested_at = now() - interval '73 hours'"],
    ["keeps failing", "attempts = 5"],
    ["running for over 7 days", "created_at = now() - interval '8 days'"],
    ["failed", "state = 'failed', finished_at = now()"],
  ])("%s", async (problem, set) => {
    await silo.requestArchive(D, U.owner);
    await rows(`update public.silo_jobs set ${set}`);
    expect(await problems()).toEqual([problem]);
    await rows("update public.silo_jobs set finished_at = now() - interval '8 days' where state = 'failed'");
    if (problem === "failed") expect(await problems()).toEqual([]);
  });

  it.each(["suspended_at", "deletion_requested_at"])("a workspace with %s: its work waits where it is", async (column) => {
    await silo.requestArchive(D, U.owner);
    await rows(`update public.workspaces set ${column} = now()`);
    expect((await silo.run()).steps).toBe(0);
    expect(r2.size).toBe(3);
    expect(await problems()).toEqual([]);
    await rows(`update public.workspaces set ${column} = null`);
    await silo.run();
    expect((await delivery()).silo_status).toBe("archived");
  });
});

describe("deleting from Glacier", () => {
  const age = (days: number) => rows(`update public.silo_objects set restored_at = now() - interval '${days} days'`);

  it("keeps a restored copy for 180 days", async () => {
    await archive();
    await restore();
    await age(179);
    await silo.run();
    expect(glacier.objects.size).toBe(3);
    await age(181);
    await silo.run();
    expect(glacier.objects.size).toBe(0);
    expect((await repo.usage(W)).usedBytes).toBe(0);
  });

  it("never deletes what a delivery still needs, whatever the dates say", async () => {
    await archive();
    await age(1000);
    await rows(`update public.silo_objects set orphaned_at = now() - interval '1000 days'`);
    await silo.run();
    expect(glacier.objects.size).toBe(3);
  });

  it("deletes a lost object only 30 days after its file is gone", async () => {
    await archive();
    await rows(`delete from public.asset_versions where id = '${V.photo}'`);
    await silo.run();
    expect(glacier.objects.size).toBe(3);
    await rows(`update public.silo_objects set orphaned_at = now() - interval '31 days' where version_id = '${V.photo}'`);
    await silo.run();
    expect(glacier.objects.size).toBe(2);
  });

  it("deletes an archived delivery for good, but not files that were in Trash", async () => {
    await archive();
    expect(await silo.deleteArchived(D, U.owner)).toBe(true);
    await silo.run();
    expect(glacier.objects.size).toBe(0);
    expect(await rows(`select id from public.deliveries`)).toHaveLength(0);
    expect((await rows(`select id from public.assets`)).map((a) => a.id)).toEqual([A.trashed]);
  });

  describe("what a deleted project leaves in active storage", () => {
    const dir = `private/workspaces/${W}/deliveries/${D}`;
    const keep = [
      `${dir}/assets/${A.trashed}/v1/master.mov`,
      `private/workspaces/${W}/deliveries/${id("3", 2)}/cover/x.jpg`,
      `public/workspaces/${W}/portfolio/covers/x.jpg`,
    ];
    const junk = [`${dir}/cover/a/1.jpg`, `${dir}/cover/a/2.jpg`, `${dir}/assets/${A.film}/thumbnails/1.jpg`, `${dir}/assets/${A.photo}/v1/half-restored.jpg`];
    const later = () => rows(`update public.silo_leftovers set next_at = now()`);
    const deleted = async () => {
      await archive();
      for (const key of [...keep, ...junk]) r2.set(key, Buffer.from("x"));
      expect(await silo.deleteArchived(D, U.owner)).toBe(true);
    };

    it("goes after an hour: covers, cropped thumbnails and half-restored files, and nothing else", async () => {
      await deleted();
      await silo.run();
      expect(junk.every((key) => r2.has(key))).toBe(true);
      await later();
      await silo.run();
      expect([...r2.keys()].sort()).toEqual([...keep].sort());
      expect(await rows(`select * from public.silo_leftovers`)).toHaveLength(0);
    });

    it("stays when something else in the workspace shows it", async () => {
      await deleted();
      await rows(`update public.asset_versions set thumbnail_url = '/api/media/${junk[2]}' where id = '${V.trashed}'`);
      await later();
      await silo.run();
      expect([...r2.keys()].sort()).toEqual([...keep, junk[2]].sort());
    });

    it("is tried again when it couldn't be deleted", async () => {
      await deleted();
      await later();
      storage.deleteAsset.mockRejectedValueOnce(new Error("R2 down"));
      await silo.run();
      expect(await rows(`select * from public.silo_leftovers where next_at > now()`)).toHaveLength(1);
      await later();
      await silo.run();
      expect(junk.some((key) => r2.has(key))).toBe(false);
    });

    it("isn't touched when the list answers with someone else's key", async () => {
      await deleted();
      await later();
      storage.listDeliveryObjects.mockResolvedValue([`private/workspaces/${id("1", 9)}/deliveries/${D}/cover/x.jpg`, keep[1]]);
      storage.deleteAsset.mockClear();
      await silo.run();
      expect(storage.deleteAsset).not.toHaveBeenCalled();
    });
  });

  it("refuses to delete one that's on its way", async () => {
    expect(await silo.deleteArchived(D, U.owner)).toBe(false);
    await silo.requestArchive(D, U.owner);
    expect(await silo.deleteArchived(D, U.owner)).toBe(false);
  });

  it("erases a deleted workspace's copies, and only a deleted one's", async () => {
    await archive();
    await expect(silo.eraseWorkspace(W)).rejects.toThrow(/workspace_not_deleted/);
    await rows(`update public.workspaces set deletion_requested_at = now() - interval '31 days'`);
    expect(await silo.eraseWorkspace(W)).toBe(true);
    expect(glacier.objects.size).toBe(0);
  });

  it("outlives the rows of a delivery that disappeared", async () => {
    await archive();
    await rows(`delete from public.deliveries where id = '${D}'`);
    expect(await rows(`select 1 from public.silo_objects where state = 'stored'`)).toHaveLength(3);
  });
});

describe("what members can't do", () => {
  const as = (sql: string, user = U.owner) => db.as("authenticated", user, sql);
  const blocked = async (sql: string) => {
    const outcome = await as(sql);
    expect(outcome.error, sql).toContain(MIGRATION_ERROR);
  };

  it.each(["silo_jobs", "silo_objects"])("read or write %s", async (table) => {
    for (const sql of [`select * from public.${table}`, `delete from public.${table}`, `update public.${table} set state = 'done'`]) {
      expect((await as(sql)).error, sql).toMatch(/permission denied/);
    }
  });

  it("call any of its functions", async () => {
    const list = await rows(`select p.oid::regprocedure::text as f, p.proname from pg_proc p where p.pronamespace = 'public'::regnamespace and proname like 'silo\\_%'`);
    expect(list.length).toBeGreaterThan(20);
    for (const role of ["authenticated", "anon"]) {
      for (const { f, proname } of list) {
        const allowed = (await one(`select has_function_privilege('${role}', '${f}', 'execute') as ok`)).ok;
        expect(allowed, `${role} ${f}`).toBe(role === "authenticated" && proname.startsWith("silo_locked"));
      }
    }
  });

  it.each(["archiving", "archived", "restoring"])("change a delivery that is %s", async (state) => {
    await rows(`update public.deliveries set silo_status = '${state}'`);
    await blocked(`update public.deliveries set status = 'approved'`);
    await blocked(`delete from public.deliveries`);
    await blocked(`update public.assets set is_archived = true where id = '${A.film}'`);
    await blocked(`update public.assets set is_archived = false where id = '${A.trashed}'`);
    await blocked(`update public.assets set delivery_id = null where id = '${A.film}'`);
    await blocked(`delete from public.assets where id = '${A.film}'`);
    await blocked(`insert into public.assets (workspace_id, delivery_id, title, type) values ('${W}', '${D}', 'x', 'video')`);
    await blocked(`delete from public.asset_versions where id = '${V.film1}'`);
    await blocked(`update public.asset_versions set is_active_version = false where id = '${V.film2}'`);
    const server = await db.as("service_role", null, `insert into public.asset_versions (asset_id, version_number, raw_file_url, file_size_bytes) values ('${A.film}', 9, 'x', 1)`);
    expect(server.error).toContain(MIGRATION_ERROR);
  });

  it("but can still rename it, and change everything once it's back", async () => {
    await rows(`update public.deliveries set silo_status = 'archived'`);
    expect((await as(`update public.deliveries set title = 'x'`)).affected).toBe(1);
    await rows(`update public.deliveries set silo_status = 'restored'`);
    expect((await as(`update public.deliveries set status = 'approved'`)).affected).toBe(1);
    expect((await as(`update public.assets set is_archived = true where id = '${A.film}'`)).affected).toBe(1);
  });

  it("mark files as being in The Silo, or take them out of it", async () => {
    expect((await as(`update public.assets set in_silo = true where id = '${A.film}'`)).error).toMatch(/set by the server/);
    expect((await as(`insert into public.assets (workspace_id, title, type, in_silo) values ('${W}', 'x', 'video', true)`)).error).toMatch(/set by the server/);
    expect((await as(`update public.deliveries set silo_previous_status = 'approved'`)).error).toMatch(/can't be changed/);
  });

  it("give themselves capacity", async () => {
    expect((await as(`update public.workspace_addons set silo_tb = 50`)).error).toMatch(/permission denied/);
  });
});

describe("the record of who did what", () => {
  const log = async () => (await repo.activity(W, 50)).map((e) => `${e.action} ${e.actor} ${e.title} ${e.bytes}`).reverse();

  it("names the person, the project and its size, all the way to its deletion", async () => {
    await archive();
    await settle();
    await restore();
    await settle();
    await rows(`update public.asset_versions set transcoding_status = 'ready'`);
    expect(await silo.requestArchive(D, U.admin)).toEqual({ ok: true });
    await settle();
    expect(await silo.deleteArchived(D, U.admin)).toBe(true);
    expect(await log()).toEqual([
      "archive_started o Spot 31", "archived o Spot 31", "restore_started o Spot 31", "restored o Spot 31",
      "archive_started a Spot 31", "archived a Spot 31", "deleted a Spot 31",
    ]);
    await rows(`set session_replication_role = replica; delete from auth.users where id = '${U.admin}'; set session_replication_role = origin`);
    expect((await log()).at(-1)).toBe("deleted A former member Spot 31");
  });

  it("records a job that failed, and nothing for a refused one", async () => {
    await silo.requestArchive(D, U.owner);
    await silo.requestArchive(D, U.owner);
    r2.delete(RAW.film1);
    await settle();
    expect(await log()).toEqual(["archive_started o Spot 31", "archive_failed o Spot 31"]);
  });

  it.each(["insert into public.silo_events (workspace_id, delivery_id, title, action) select id, id, 'x', 'deleted' from public.workspaces",
    "update public.silo_events set title = 'x'", "delete from public.silo_events", "delete from public.silo_findings", "delete from public.silo_leftovers"])(
    "can't be changed, even by the server: %s", async (sql) => {
      await archive();
      expect((await db.as("service_role", null, sql)).error).toMatch(/permission denied/);
    });

  it.each(["silo_events", "silo_leftovers", "silo_checks", "silo_findings"])("keeps %s from members", async (table) => {
    expect((await db.as("authenticated", U.owner, `select * from public.${table}`)).error).toMatch(/permission denied/);
  });
});

describe("comparing AWS with the database", () => {
  const found = async () => (await rows(`select archive_key, problem from public.silo_findings where resolved_at is null order by problem`)) as any[];
  const again = () => rows(`update public.silo_checks set started_at = started_at - interval '25 hours', finished_at = finished_at - interval '25 hours'`);
  const keys = () => [...glacier.objects.keys()].sort();
  beforeEach(async () => {
    await archive();
    await rows(`update public.silo_objects set stored_at = now() - interval '1 hour'`);
  });

  it("finds nothing when they agree, and runs once a day", async () => {
    const list = vi.spyOn(glacier, "listArchive");
    await silo.compare();
    await silo.compare();
    expect(list).toHaveBeenCalledTimes(1);
    expect(await silo.checkStatus()).toMatchObject({ objects: 3, open: 0, untold: 0, error: null, partial: false, finished_at: expect.any(String) });
    await again();
    await silo.compare();
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("finds what's missing, extra, of another size or class, or has no record: and deletes nothing", async () => {
    const [gone, short, dear] = keys();
    glacier.objects.delete(gone);
    glacier.objects.get(short)!.buffer = Buffer.from("x");
    glacier.objects.set("silo/stray", { buffer: Buffer.from("y"), contentType: "x" });
    await rows(`update public.silo_objects set storage_class = 'GLACIER' where archive_key = '${dear}'`);
    await rows(`set session_replication_role = replica; update public.asset_versions set raw_file_url = 'silo://silo/nowhere' where id = '${V.photo}'; set session_replication_role = origin`);
    const before = keys();
    await silo.compare();
    expect(Object.fromEntries((await found()).map((f) => [f.problem, f.archive_key]))).toEqual({
      missing: gone, size: short, class: dear, extra: "silo/stray", lost: "silo://silo/nowhere",
    });
    expect(keys()).toEqual(before);
    expect(await silo.checkStatus()).toMatchObject({ open: 5, untold: 5 });
  });

  it("tells each thing once, forgets what's solved, and tells it again when it comes back", async () => {
    const [gone] = keys();
    const kept = glacier.objects.get(gone)!;
    const next = async () => (await again(), await silo.compare(), await silo.checkStatus())!;
    glacier.objects.delete(gone);
    expect(await next()).toMatchObject({ open: 1, untold: 1 });
    await silo.checkTold();
    expect(await next()).toMatchObject({ open: 1, untold: 0 });
    glacier.objects.set(gone, kept);
    expect(await next()).toMatchObject({ open: 0, untold: 0 });
    await silo.checkTold();
    glacier.objects.delete(gone);
    expect(await next()).toMatchObject({ open: 1, untold: 1 });
  });

  it("doesn't believe a list that leaves one out: it asks for the object", async () => {
    vi.spyOn(glacier, "listArchive").mockResolvedValue({ objects: [], more: false });
    await silo.compare();
    expect(await found()).toEqual([]);
  });

  it("isn't confused by what changes meanwhile", async () => {
    const [deletedNow, uploading] = keys();
    await rows(`update public.silo_objects set state = 'uploading', stored_at = null where archive_key = '${uploading}'`);
    const list = glacier.listArchive.bind(glacier);
    vi.spyOn(glacier, "listArchive").mockImplementation(async (after) => {
      const page = await list(after);
      await rows(`update public.silo_objects set state = 'deleted', deleted_at = now() where archive_key = '${deletedNow}'`);
      return page;
    });
    await silo.compare();
    expect((await found()).filter((f) => f.problem !== "lost")).toEqual([]);
  });

  it("goes over many pages, across runs, and picks up where it stopped", async () => {
    const all = keys();
    const list = vi.spyOn(glacier, "listArchive").mockImplementation(async (after) => {
      const rest = keys().filter((k) => k > after);
      return { objects: rest.slice(0, 1).map((key) => ({ key, sizeBytes: glacier.objects.get(key)!.buffer.length, storageClass: "DEEP_ARCHIVE" })), more: rest.length > 1 };
    });
    glacier.objects.delete(all[1]);
    const clock = [0, 0, 100_000];
    await silo.compare(50_000, () => clock.shift() ?? 100_000);
    expect(await silo.checkStatus()).toMatchObject({ finished_at: null });
    list.mockRejectedValueOnce(new Error("AccessDenied"));
    await silo.compare();
    expect(await silo.checkStatus()).toMatchObject({ error: "AccessDenied" });
    // It waits ten minutes before it tries again.
    const calls = list.mock.calls.length;
    await silo.compare();
    expect(list.mock.calls.length).toBe(calls);
    await rows(`update public.silo_checks set lease_until = now()`);
    await silo.compare();
    expect(await found()).toEqual([{ archive_key: all[1], problem: "missing" }]);
    expect(await silo.checkStatus()).toMatchObject({ error: null, objects: 2, finished_at: expect.any(String) });
  });

  it("is held by one run at a time", async () => {
    const first = await repo.claimCheck();
    expect(await repo.claimCheck()).toBeNull();
    await rows(`update public.silo_checks set lease_until = now() - interval '1 second'`);
    const second = await repo.claimCheck();
    expect(second!.check_id).toBe(first!.check_id);
    await expect(repo.checkNext(first!, null, 0, [], false)).rejects.toThrow(/silo_lease_lost/);
  });

  it("with the wrong bucket, reports a lot and takes nothing as solved", async () => {
    await rows(`insert into public.silo_objects (workspace_id, delivery_id, asset_id, version_id, job_id, archive_key, bytes, source_url, state, stored_at)
      select '${W}', '${D}', '${A.film}', gen_random_uuid(), gen_random_uuid(), 'silo/z' || n, 1, 'x', 'stored', now() - interval '1 hour' from generate_series(1, 300) n`);
    glacier.objects.clear();
    await silo.compare();
    expect(await silo.checkStatus()).toMatchObject({ open: 200, partial: true });
  });

  it("does nothing before its migration", async () => {
    vi.spyOn(repo, "claimCheck").mockRejectedValue(new SiloNotInstalledError());
    await silo.compare();
    vi.spyOn(repo, "checkStatus").mockRejectedValue(new SiloNotInstalledError());
    expect(await silo.checkStatus()).toBeNull();
  });
});

it("does nothing while it's switched off", async () => {
  env.isSiloEnabled = false;
  await expect(silo.requestArchive(D, U.owner)).rejects.toThrow(/unavailable/);
  expect((await silo.compare(), await silo.run())).toEqual({ steps: 0, failed: 0, deleted: 0 });
});
