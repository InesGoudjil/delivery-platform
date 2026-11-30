import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  archiveDeliveryAction, checkSiloArchiveAction, checkSiloRestoreAction, deleteArchivedDeliveryAction, restoreDeliveryFromSiloAction,
  setSiloCancellationAction,
} from "@/app/actions/silo";
import * as guards from "@/core/security/guards";
import { SILO_UNAVAILABLE_MESSAGE } from "@/core/providers/storage/silo-glacier.provider";
import { env } from "@/lib/env";

const DELIVERY = { id: "del_1", workspaceId: "ws_1", title: "Spot", siloStatus: "archived" };
const wasEnabled = env.isSiloEnabled;
let services: any;

beforeEach(() => {
  vi.restoreAllMocks();
  env.isSiloEnabled = true;
  services = {
    subscription: {
      isSiloArchiveAllowed: vi.fn().mockResolvedValue(true),
      getEntitlements: vi.fn().mockResolvedValue({ limits: { storageBytesMax: 1000 } }),
    },
    silo: {
      precheck: vi.fn().mockResolvedValue({ bytes: 5, files: 1, problems: [] }),
      usage: vi.fn().mockResolvedValue({ capacityBytes: 10, usedBytes: 4, reservedBytes: 1, allowanceBytes: 5, restoredBytes: 2 }),
      list: vi.fn().mockResolvedValue([{ delivery_id: "del_1", bytes: "7" }]),
      requestArchive: vi.fn().mockResolvedValue({ ok: true }),
      requestRestore: vi.fn().mockResolvedValue({ ok: true }),
      deleteArchived: vi.fn().mockResolvedValue(true),
    },
  };
  vi.spyOn(guards, "requireDeliveryAccess").mockResolvedValue({
    services, delivery: DELIVERY as any, workspace: { id: "ws_1" } as any, role: "admin", user: { id: "user_1" } as any,
  });
});
afterEach(() => {
  env.isSiloEnabled = wasEnabled;
});

const ALL: [string, () => Promise<any>][] = [
  ["check an archive", () => checkSiloArchiveAction("del_1")],
  ["archive", () => archiveDeliveryAction("del_1")],
  ["check a restore", () => checkSiloRestoreAction("del_1")],
  ["restore", () => restoreDeliveryFromSiloAction("del_1")],
  ["delete", () => deleteArchivedDeliveryAction("del_1", "Spot")],
];

describe.each(ALL)("%s", (_name, run) => {
  it("touches nothing while The Silo is off", async () => {
    env.isSiloEnabled = false;
    expect(await run()).toEqual({ success: false, error: SILO_UNAVAILABLE_MESSAGE });
    expect(guards.requireDeliveryAccess).not.toHaveBeenCalled();
  });

  it("needs a workspace admin", async () => {
    await run();
    expect(guards.requireDeliveryAccess).toHaveBeenCalledWith("del_1", "admin");
    vi.clearAllMocks();
    vi.mocked(guards.requireDeliveryAccess).mockRejectedValue(new Error("Forbidden"));
    expect((await run()).success).toBe(false);
    for (const fn of Object.values(services.silo) as any[]) expect(fn).not.toHaveBeenCalled();
  });
});

it("archives only on a plan with The Silo, but restores and deletes on any", async () => {
  services.subscription.isSiloArchiveAllowed.mockResolvedValue(false);
  expect((await archiveDeliveryAction("del_1")).error).toContain("isn't available on your plan");
  expect((await checkSiloArchiveAction("del_1")).success).toBe(false);
  expect(services.silo.requestArchive).not.toHaveBeenCalled();
  expect((await restoreDeliveryFromSiloAction("del_1")).success).toBe(true);
  expect((await deleteArchivedDeliveryAction("del_1", "Spot")).success).toBe(true);
  expect(services.silo.deleteArchived).toHaveBeenCalledWith("del_1", "user_1");
});

it("restores within the plan's own storage", async () => {
  await restoreDeliveryFromSiloAction("del_1");
  expect(services.silo.requestRestore).toHaveBeenCalledWith("del_1", "user_1", 1000);
});

it("passes on why something was refused", async () => {
  services.silo.requestArchive.mockResolvedValue({ ok: false, error: "No." });
  expect(await archiveDeliveryAction("del_1")).toEqual({ success: false, error: "No." });
});

it.each(["", "spot", "Spot 2", undefined as any])("deletes nothing when %s is typed instead of the name", async (typed) => {
  expect((await deleteArchivedDeliveryAction("del_1", typed)).success).toBe(false);
  expect(services.silo.deleteArchived).not.toHaveBeenCalled();
});

describe("cancelling the add-on", () => {
  beforeEach(() => {
    services.silo.billing = vi.fn().mockResolvedValue({ grantedTb: null, paid: { subscriptionId: "sub_silo" } });
    services.stripe = { setSiloCancellation: vi.fn().mockResolvedValue({ endsAt: "2027-01-01" }) };
    services.subscription.isSiloArchiveAllowed.mockResolvedValue(false);
    vi.spyOn(guards, "requireWorkspaceMember").mockResolvedValue({ services, user: { id: "user_1" }, role: "owner" } as any);
  });

  it("works on any plan, with the subscription we have on record", async () => {
    expect(await setSiloCancellationAction("ws_1", true)).toEqual({ success: true, endsAt: "2027-01-01" });
    expect(guards.requireWorkspaceMember).toHaveBeenCalledWith("ws_1", "owner");
    expect(services.stripe.setSiloCancellation).toHaveBeenCalledWith({ workspaceId: "ws_1", userId: "user_1", subscriptionId: "sub_silo", cancel: true });
  });

  it("does nothing for others, or where nothing is paid", async () => {
    vi.mocked(guards.requireWorkspaceMember).mockRejectedValueOnce(new Error("Forbidden"));
    expect((await setSiloCancellationAction("ws_1", true)).success).toBe(false);
    services.silo.billing.mockResolvedValue({ grantedTb: 2, paid: null });
    expect((await setSiloCancellationAction("ws_1", true)).success).toBe(false);
    expect(services.stripe.setSiloCancellation).not.toHaveBeenCalled();
  });
});
