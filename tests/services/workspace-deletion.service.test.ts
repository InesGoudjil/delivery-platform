import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceDeletionService } from "@/core/services/workspace-deletion.service";

const W = "10000000-0000-4000-8000-000000000001";
const D = "30000000-0000-4000-8000-000000000001";
const STREAM = "a".repeat(32);

let order: string[];
let due: any[];
let assets: any[];
let versions: any[];
let marked: any[];
let columnError: any;
let deps: any;

/** Just enough of supabase-js: records writes, answers reads. */
function client() {
  return {
    from(table: string) {
      let op = "select";
      const filters: Record<string, unknown> = {};
      const result = () => {
        if (table === "workspaces" && op === "select") return { data: due, error: columnError };
        if (table === "workspaces" && op === "update") return (order.push("mark"), { data: marked, error: null });
        if (table === "workspaces") return (order.push("delete workspace"), { error: null });
        if (table === "assets" && op === "select") return { data: assets.slice(0, 100), error: null };
        if (table === "assets") {
          order.push("delete row");
          assets = assets.filter((a) => a.id !== filters.id);
          return { error: null };
        }
        return { data: versions, error: null };
      };
      const query: any = {
        then: (resolve: any) => resolve(result()),
        eq: (column: string, value: unknown) => ((filters[column] = value), query),
        update: () => ((op = "update"), query),
        delete: () => ((op = "delete"), query),
      };
      for (const name of ["select", "lt", "order", "limit", "not"]) query[name] = () => query;
      return query;
    },
  };
}

const build = (extra: any = {}) => new WorkspaceDeletionService({ ...deps, ...extra });

beforeEach(() => {
  order = [];
  due = [{ id: W }];
  assets = [{ id: "a1", workspace_id: W }];
  versions = [{ id: "v1", asset_id: "a1", raw_file_url: STREAM }];
  marked = [{ id: W }];
  columnError = null;
  deps = {
    supabase: client(),
    stripe: { cancelAllForWorkspace: vi.fn(async () => (order.push("stripe"), { cancelled: 1 })) },
    subscriptions: {
      findByWorkspaceId: vi.fn(async () => ({ id: "row", status: "active", paymentProviderSubId: "sub_1" })),
      update: vi.fn(async () => order.push("local")),
    },
    upload: { deleteStoredFiles: vi.fn(async () => (order.push("files"), { deleted: 1, skipped: 0 })) },
    storage: {
      deleteWorkspaceObjects: vi.fn(async () => (order.push("objects"), 3)),
      getStreamVideo: vi.fn(async () => null),
    },
    silo: { isConfigured: () => true, deleteArchiveObject: vi.fn(async () => order.push("silo")) },
    purgeEnabled: true,
  };
});

describe("deleting a workspace", () => {
  it("cancels at Stripe first, then hides it", async () => {
    await build().request(W, "owner");
    expect(order).toEqual(["stripe", "local", "mark"]);
    expect(deps.subscriptions.update).toHaveBeenCalledWith("row", { status: "canceled", graceEndsAt: null });
  });

  it("changes nothing when Stripe can't cancel", async () => {
    deps.stripe.cancelAllForWorkspace.mockRejectedValue(new Error("stripe down"));
    await expect(build().request(W, "owner")).rejects.toThrow(/nothing was deleted/);
    expect(order).toEqual([]);
  });

  it("doesn't touch Stripe before the migration", async () => {
    columnError = { code: "42703", message: "deletion_requested_at" };
    await expect(build().request(W, "owner")).rejects.toThrow(/isn't switched on/);
    expect(order).toEqual([]);
  });

  it("fails when the row isn't the owner's", async () => {
    marked = [];
    await expect(build().request(W, "someone")).rejects.toThrow(/could not be deleted/);
  });
});

describe("erasing it after 30 days", () => {
  it("is off unless it's switched on", async () => {
    expect(await build({ purgeEnabled: false }).purgeDue()).toEqual({ purged: 0, skipped: 0 });
    expect(order).toEqual([]);
  });

  it("cancels again, then files, rows, everything else, and the workspace last", async () => {
    expect(await build().purgeDue()).toEqual({ purged: 1, skipped: 0 });
    expect(order).toEqual(["stripe", "files", "delete row", "objects", "delete workspace"]);
  });

  it.each([
    ["Stripe fails", () => deps.stripe.cancelAllForWorkspace.mockRejectedValue(new Error("x"))],
    ["a Stream copy is still there", () => deps.storage.getStreamVideo.mockResolvedValue({ creator: W })],
    ["the bucket can't be emptied", () => deps.storage.deleteWorkspaceObjects.mockRejectedValue(new Error("x"))],
    ["the storage can't do it", () => delete deps.storage.deleteWorkspaceObjects],
    ["The Silo has copies but isn't configured", () => {
      versions = [{ id: "v", asset_id: "a1", silo_archive_key: `silo/workspaces/${W}/deliveries/${D}/f.mp4` }];
      deps.silo.isConfigured = () => false;
    }],
  ])("keeps the workspace when %s", async (_label, breakIt) => {
    breakIt();
    expect(await build().purgeDue()).toEqual({ purged: 0, skipped: 1 });
    expect(order).not.toContain("delete workspace");
  });

  it("keeps the row that says where a file is until the file is gone", async () => {
    deps.storage.getStreamVideo.mockResolvedValue({ creator: W });
    await build().purgeDue();
    expect(order).not.toContain("delete row");
  });

  it("goes on past another workspace's Stream video", async () => {
    deps.storage.getStreamVideo.mockResolvedValue({ creator: "someone-else" });
    expect(await build().purgeDue()).toMatchObject({ purged: 1 });
  });

  it("erases Silo copies of this workspace only", async () => {
    const key = (w: string) => `silo/workspaces/${w}/deliveries/${D}/f.mp4`;
    versions = [
      { id: "v", asset_id: "a1", silo_archive_key: key(W) },
      { id: "v2", asset_id: "a1", silo_archive_key: key("10000000-0000-4000-8000-0000000000ff") },
    ];
    await build().purgeDue();
    expect(deps.silo.deleteArchiveObject.mock.calls).toEqual([[key(W)]]);
  });

  it("takes a big workspace in several runs", async () => {
    assets = Array.from({ length: 150 }, (_, i) => ({ id: `a${i}`, workspace_id: W }));
    expect(await build().purgeDue()).toEqual({ purged: 0, skipped: 0 });
    expect(order).not.toContain("objects");
    expect(await build().purgeDue()).toEqual({ purged: 1, skipped: 0 });
  });

  it("never runs on something that isn't a workspace id", async () => {
    due = [{ id: "" }, { id: "../x" }];
    expect(await build().purgeDue()).toEqual({ purged: 0, skipped: 2 });
    expect(order).toEqual([]);
  });

  it("does nothing before the migration", async () => {
    columnError = { code: "PGRST204", message: "deletion_requested_at" };
    expect(await build().purgeDue()).toEqual({ purged: 0, skipped: 0 });
  });
});
