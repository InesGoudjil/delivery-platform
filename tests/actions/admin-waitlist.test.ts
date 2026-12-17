import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ after: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<object>()), after: mocks.after }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import * as actions from "@/app/actions/admin-waitlist";
import { AUDIT_ACTION_LABELS } from "@/app/(admin)/_lib/format";
import * as adminContext from "@/core/admin/context";
import { defaultSiteSetting } from "@/lib/site-settings";
import * as rateLimit from "@/lib/upstash/assert-rate-limit";

const ID = "10000000-0000-4000-8000-000000000001";
const reason = "Launch week";
const person = { id: ID, email: "ann@test.com", name: "=HYPERLINK(1)", status: "pending", priorityScore: 5 };
const broadcast = { subject: "We're open", body: "Hi {{first_name}}, come in.", audienceStatus: "all", audienceRole: null };

const CASES: Record<string, object> = {
  inviteWaitlistCohortAction: { limit: 10, role: null },
  inviteWaitlistPeopleAction: { ids: [ID] },
  resendWaitlistInviteAction: { id: ID },
  copyWaitlistLinkAction: { id: ID },
  revokeWaitlistInviteAction: { ids: [ID] },
  rejectWaitlistPeopleAction: { ids: [ID] },
  restoreWaitlistPeopleAction: { ids: [ID] },
  setWaitlistPriorityAction: { id: ID, priority: 50 },
  setWaitlistNoteAction: { id: ID, note: "Met at a festival" },
  addToWaitlistAction: { email: "new@test.com", invite: true },
  deleteFromWaitlistAction: { id: ID, confirmEmail: "Ann@test.com" },
  exportWaitlistAction: { status: null },
  retryWaitlistEmailsAction: {},
  updateWaitlistSettingsAction: defaultSiteSetting("waitlist"),
  createWaitlistBroadcastAction: broadcast,
  testWaitlistBroadcastAction: { id: ID },
  sendWaitlistBroadcastAction: { id: ID, recipients: 3 },
  cancelWaitlistBroadcastAction: { id: ID },
  deleteWaitlistDraftAction: { id: ID },
};
const run = (name: string, input: object): Promise<any> => (actions as any)[name](input);

let repo: Record<string, ReturnType<typeof vi.fn>>;
let services: any;
let record: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.restoreAllMocks();
  mocks.after.mockReset();
  repo = {
    get: vi.fn().mockResolvedValue(person),
    list: vi.fn().mockResolvedValue({ rows: [person], total: 1 }),
    join: vi.fn().mockResolvedValue({ entryId: ID, created: true }),
    queueInvites: vi.fn().mockResolvedValue(1),
    queueResend: vi.fn().mockResolvedValue(true),
    setStatus: vi.fn().mockResolvedValue(1),
    update: vi.fn(),
    remove: vi.fn().mockResolvedValue(true),
    retryFailed: vi.fn().mockResolvedValue(2),
    saveBroadcast: vi.fn().mockResolvedValue(ID),
    getDraft: vi.fn().mockResolvedValue({ subject: "We're open", body: "Hi" }),
    markBroadcastTested: vi.fn(),
    startBroadcast: vi.fn().mockResolvedValue(3),
    cancelBroadcast: vi.fn().mockResolvedValue(2),
    deleteDraft: vi.fn().mockResolvedValue(true),
  };
  services = {
    waitlist: { admin: repo, issueLink: vi.fn().mockResolvedValue({ token: "secret-token", expiresAt: "2026-12-08T00:00:00Z" }) },
    waitlistEmail: { flush: vi.fn(), sendTest: vi.fn().mockResolvedValue(null) },
    siteSettings: {
      get: vi.fn().mockResolvedValue(defaultSiteSetting("waitlist")),
      set: vi.fn(async (_key: string, value: object) => ({ value })),
    },
  };
  record = vi.fn().mockResolvedValue(undefined);
  vi.spyOn(adminContext, "getPlatformAdminServices").mockResolvedValue({
    user: { id: "admin_1", email: "admin@test" },
    profile: { platformRole: "admin" },
    services,
    audit: { record },
  } as any);
});

const audited = () => record.mock.calls.at(-1)![0];

describe("every waitlist admin action", () => {
  it("is covered here", () => {
    expect(Object.keys(CASES).sort()).toEqual(Object.keys(actions).sort());
  });

  it.each(Object.entries(CASES))("%s works for an admin and is audited under a readable name", async (name, input) => {
    const result = await run(name, { ...input, reason });
    expect(result.error).toBeUndefined();
    expect(result.success).toBe(true);
    expect(audited()).toMatchObject({ actorId: "admin_1", reason, outcome: "succeeded" });
    expect(AUDIT_ACTION_LABELS[audited().action]).toBeTruthy();
  });

  it.each(Object.entries(CASES))("%s needs a reason", async (name, input) => {
    expect((await run(name, { ...input, reason: "ok" })).error).toMatch(/why/i);
  });

  it.each(Object.entries(CASES))("%s refuses everyone else, and touches nothing", async (name, input) => {
    vi.spyOn(adminContext, "getPlatformAdminServices").mockRejectedValue(new Error("Forbidden"));
    expect(await run(name, { ...input, reason })).toEqual({ success: false, error: "Forbidden" });
    for (const fn of Object.values(repo)) expect(fn).not.toHaveBeenCalled();
    expect(services.waitlistEmail.sendTest).not.toHaveBeenCalled();
    expect(services.siteSettings.set).not.toHaveBeenCalled();
    expect(record).not.toHaveBeenCalled();
  });
});

describe("waitlist admin details", () => {
  it.each([
    ["inviteWaitlistPeopleAction", "queueInvites", 0],
    ["inviteWaitlistCohortAction", "queueInvites", 0],
    ["resendWaitlistInviteAction", "queueResend", false],
    ["rejectWaitlistPeopleAction", "setStatus", 0],
    ["deleteWaitlistDraftAction", "deleteDraft", false],
    ["cancelWaitlistBroadcastAction", "cancelBroadcast", -1],
    ["sendWaitlistBroadcastAction", "startBroadcast", -1],
    ["sendWaitlistBroadcastAction", "startBroadcast", -2],
  ])("%s fails, audited, when %s changed nothing (%s)", async (name, fn, value) => {
    repo[fn].mockResolvedValue(value);
    expect((await run(name, { ...CASES[name], reason })).success).toBe(false);
    expect(audited().outcome).toBe("failed");
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("never puts the copied link in the audit log", async () => {
    const result = await run("copyWaitlistLinkAction", { id: ID, reason });
    expect(result.link).toBe("http://localhost:3000/invite/secret-token");
    expect(JSON.stringify(record.mock.calls)).not.toContain("secret-token");
  });

  it("deletes only when the typed email matches, and audits no address", async () => {
    expect((await run("deleteFromWaitlistAction", { id: ID, confirmEmail: "other@test.com", reason })).success).toBe(false);
    expect(repo.remove).not.toHaveBeenCalled();
    await run("deleteFromWaitlistAction", { id: ID, confirmEmail: "ann@test.com", reason });
    expect(JSON.stringify(record.mock.calls)).not.toContain("ann@test.com");
  });

  it("adds without inviting when asked, and refuses someone already there", async () => {
    await run("addToWaitlistAction", { email: "new@test.com", invite: false, reason });
    expect(repo.update).toHaveBeenCalledWith(ID, { source: "admin" });
    expect(repo.queueInvites).not.toHaveBeenCalled();
    repo.join.mockResolvedValue({ entryId: ID, created: false });
    repo.update.mockClear();
    expect((await run("addToWaitlistAction", { email: "new@test.com", reason })).error).toMatch(/already/);
    expect(repo.update).not.toHaveBeenCalled();
  });

  it("exports every page, safe to open in a spreadsheet, and says when it's cut off", async () => {
    repo.list.mockImplementation(async ({ offset }: { offset: number }) => ({
      rows: Array.from({ length: offset === 0 ? 500 : 1 }, () => person),
      total: 501,
    }));
    const result = await run("exportWaitlistAction", { status: "pending", reason });
    expect([result.rows, result.truncated]).toEqual([501, false]);
    expect(result.csv).toContain("'=HYPERLINK(1)");
    repo.list.mockImplementation(async () => ({ rows: Array.from({ length: 500 }, () => person), total: 20_000 }));
    const cut = await run("exportWaitlistAction", { status: null, reason });
    expect([cut.rows, cut.truncated]).toEqual([10_000, true]);
  });

  it("saves the settings without the reason, and refuses values out of range", async () => {
    const value = { ...defaultSiteSetting("waitlist"), enabled: true };
    await run("updateWaitlistSettingsAction", { ...value, reason });
    expect(services.siteSettings.set).toHaveBeenCalledWith("waitlist", value, "admin_1");
    for (const bad of [{ inviteDays: 0 }, { inviteDays: 91 }, { referralPoints: 0 }, { publicCountFrom: -1 }])
      expect((await run("updateWaitlistSettingsAction", { ...value, ...bad, reason })).success).toBe(false);
  });

  it("tests a broadcast on the admin only, and marks it tested only when that worked", async () => {
    await run("testWaitlistBroadcastAction", { id: ID, reason });
    expect(services.waitlistEmail.sendTest).toHaveBeenCalledWith("admin@test", "We're open", "Hi", "http://localhost:3000");
    repo.markBroadcastTested.mockClear();
    services.waitlistEmail.sendTest.mockResolvedValue("Refused");
    expect((await run("testWaitlistBroadcastAction", { id: ID, reason })).error).toContain("Refused");
    expect(repo.markBroadcastTested).not.toHaveBeenCalled();
  });

  it("refuses a broadcast with a placeholder that doesn't exist", async () => {
    const result = await run("createWaitlistBroadcastAction", { ...broadcast, body: "Hi {{frist_name}}, hello", reason });
    expect(result.error).toContain("frist_name");
    expect(repo.saveBroadcast).not.toHaveBeenCalled();
  });

  it("fails open if the admin rate limiter throws", async () => {
    vi.spyOn(rateLimit, "checkRateLimit").mockRejectedValueOnce(new Error("Redis unavailable"));
    const result = await run("inviteWaitlistPeopleAction", { ids: [ID], reason });
    expect(result.success).toBe(true);
  });
});
