import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemberService } from "@/core/services/member.service";

/** Invitations: who may be invited, what the sender is told, and what still holds when one is accepted. */

const DAY = 86_400_000;
let rows: { userId: string; role: string; readOnlyAt?: string | null }[];
let invites: any[];
let workspace: any;
let send: ReturnType<typeof vi.fn>;
let service: MemberService;

beforeEach(() => {
  rows = [{ userId: "owner", role: "owner" }, { userId: "admin", role: "admin" }, { userId: "editor", role: "editor" }];
  invites = [];
  workspace = { id: "w", ownerId: "owner", brandName: "A", suspendedAt: null };
  send = vi.fn(async () => ({ success: true }));
  const live = (i: any) => i.status === "pending" && Date.parse(i.expiresAt) > Date.now();
  const members = {
    listByWorkspaceId: async () => rows,
    findByWorkspaceAndUserId: async (_w: string, id: string) => rows.find((r) => r.userId === id) ?? null,
    addMember: vi.fn(async (workspaceId: string, userId: string, role: string) => ({ workspaceId, userId, role })),
  };
  const repo = {
    create: async (dto: any) => {
      if (invites.some((i) => i.email === dto.email && i.status === "pending")) throw new Error("unique");
      const made = { ...dto, id: `i${invites.length}`, token: `t${invites.length}`, status: "pending", expiresAt: new Date(Date.now() + 7 * DAY).toISOString() };
      invites.push(made);
      return { ...made };
    },
    findById: async (id: string) => invites.find((i) => i.id === id) ?? null,
    findByToken: async (token: string) => invites.find((i) => i.token === token) ?? null,
    listPendingByWorkspaceId: async () => invites.filter(live),
    expireOverdue: async () => invites.forEach((i) => i.status === "pending" && !live(i) && (i.status = "expired")),
    extend: async (id: string, expiresAt: string) => Object.assign(invites.find((i) => i.id === id), { expiresAt }),
    updateStatus: async (id: string, status: string) => Object.assign(invites.find((i) => i.id === id), { status }),
    claimPendingByToken: async (token: string) => Object.assign(invites.find((i) => i.token === token), { status: "accepted" }),
  };
  service = new MemberService(
    members as any, repo as any, {} as any,
    // The invitee's own session can't read the workspace; the server's can.
    { findById: async () => workspace } as any,
    undefined,
    { sendMemberInvitationEmail: send } as any,
    members as any,
    { getFeatures: async () => ({ team_seats: 5 }) } as any,
    { emailsByUserId: async () => new Map([["owner", "owner@x"], ["editor", "Ed@x"]]) } as any,
    { findById: async () => workspace } as any
  );
});

const invite = (email = "new@x", by = "admin") => service.inviteMember("w", by, email, "admin");
const accept = () => service.acceptInvitation("t0", { id: "new", email: "new@x", emailConfirmedAt: "2026-01-01" });

describe("inviting", () => {
  it.each(["owner@x", "ed@X "])("refuses %s, who is already in the workspace", async (email) => {
    await expect(invite(email)).rejects.toThrow(/already a member/);
    expect(invites).toEqual([]);
  });

  it("says whether the email went out", async () => {
    expect((await invite()).emailSent).toBe(true);
    send.mockResolvedValueOnce({ success: false, error: "down" });
    expect((await invite("b@x")).emailSent).toBe(false);
    invites.length = 0;
    send.mockRejectedValueOnce(new Error("no address"));
    expect((await invite("c@x")).emailSent).toBe(false);
  });

  it("an expired invitation frees its seat and its address", async () => {
    await invite();
    invites[0].expiresAt = new Date(Date.now() - DAY).toISOString();
    expect((await service.getWorkspaceSeatStats("w")).usedSeats).toBe(3);
    await invite();
    expect(invites.map((i) => i.status)).toEqual(["expired", "pending"]);
  });
});

describe("sending again", () => {
  it("keeps the link and gives it 7 more days", async () => {
    await invite();
    invites[0].expiresAt = new Date(Date.now() + 1000).toISOString();
    const again = await service.resendInvitation("i0", "w", "owner");
    expect(again).toMatchObject({ token: "t0", emailSent: true });
    expect(Date.parse(again.expiresAt)).toBeGreaterThan(Date.now() + 6.9 * DAY);
  });

  it("is for owners and admins, in their own workspace", async () => {
    await invite();
    await expect(service.resendInvitation("i0", "w", "editor")).rejects.toThrow(/Permission denied/);
    await expect(service.resendInvitation("i0", "other", "owner")).rejects.toThrow(/not found/);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("accepting", () => {
  it("works while its sender manages the team", async () => {
    await invite();
    expect(await accept()).toMatchObject({ userId: "new", role: "admin" });
  });

  it.each([
    ["was removed", () => void rows.splice(1, 1)],
    ["was demoted", () => void (rows[1].role = "editor")],
    ["became read-only", () => void (rows[1].readOnlyAt = "2026-01-01")],
  ])("is refused when its sender %s", async (_label, change) => {
    await invite();
    change();
    await expect(accept()).rejects.toThrow(/revoked/);
    expect(invites[0].status).toBe("revoked");
  });

  it.each([
    ["suspended or deleted", () => void (workspace.suspendedAt = "2026-01-01")],
    ["gone", () => void (workspace = null)],
  ])("is refused, and left pending, when the workspace is %s", async (_label, change) => {
    await invite();
    change();
    await expect(accept()).rejects.toThrow(/closed/);
    expect(invites[0].status).toBe("pending");
  });
});

describe("the member list", () => {
  it("names people the viewer can't read, in a steady order, with addresses only when asked", async () => {
    const people = [
      { id: "3", userId: "late", role: "admin", joinedAt: "2026-03-01" },
      { id: "2", userId: "early", role: "editor", joinedAt: "2026-02-01" },
      { id: "1", userId: "owner", role: "owner", joinedAt: "2026-04-01" },
    ];
    const list = new MemberService(
      { listByWorkspaceId: async () => people } as any, {} as any, {} as any,
      { findById: async () => ({ id: "w", ownerId: "owner" }) } as any,
      { findById: async () => null } as any, // the viewer's session: other people's profiles are hidden
      undefined, undefined, undefined,
      { emailsByUserId: async (ids: string[]) => new Map(ids.map((id) => [id, `${id}@x`])) } as any,
      undefined,
      { findById: async (id: string) => ({ fullName: `Name ${id}` }) } as any
    );
    const named = await list.listMembers("w", { withEmails: true });
    expect(named.map((m) => [m.name, m.email])).toEqual([
      ["Name owner", "owner@x"], ["Name early", "early@x"], ["Name late", "late@x"],
    ]);
    expect((await list.listMembers("w")).map((m) => m.email)).toEqual([null, null, null]);
  });
});
