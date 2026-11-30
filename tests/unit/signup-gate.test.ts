import { beforeEach, describe, expect, it, vi } from "vitest";
import * as serverModule from "@/core/server";
import { SIGNUP_CLOSED_MESSAGE, SIGNUP_WRONG_EMAIL_MESSAGE, checkSignupGate } from "@/core/security/signup-gate";
import * as mode from "@/lib/middleware/waitlist-mode";

const soon = new Date(Date.now() + 60_000).toISOString();
const past = new Date(Date.now() - 60_000).toISOString();

describe("checkSignupGate", () => {
  const checkInvite = vi.fn();
  const getInvitationByToken = vi.fn();
  const set = (on: boolean) => vi.spyOn(mode, "getWaitlistMode").mockResolvedValue({ on, source: "saved" });
  const closed = { allowed: false, message: SIGNUP_CLOSED_MESSAGE };

  beforeEach(() => {
    vi.restoreAllMocks();
    checkInvite.mockReset().mockResolvedValue({ state: "unknown" });
    getInvitationByToken.mockReset().mockResolvedValue(null);
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue({
      waitlist: { checkInvite },
      member: { getInvitationByToken },
    } as never);
    set(true);
  });

  it("is open to everyone while the mode is off", async () => {
    set(false);
    expect(await checkSignupGate({})).toEqual({ allowed: true });
    expect(checkInvite).not.toHaveBeenCalled();
  });

  it("is closed without an invite, and with one that's unknown, used or expired", async () => {
    expect(await checkSignupGate({})).toEqual(closed);
    for (const state of ["unknown", "used", "expired"]) {
      checkInvite.mockResolvedValue({ state });
      expect(await checkSignupGate({ waitlistToken: "t" })).toEqual(closed);
    }
  });

  it("lets a waitlist invite in, with its own address only", async () => {
    checkInvite.mockResolvedValue({ state: "valid", entry: { email: "ann@test" } });
    expect(await checkSignupGate({ waitlistToken: "t" })).toEqual({ allowed: true });
    expect(await checkSignupGate({ waitlistToken: "t", email: " ANN@test " })).toEqual({ allowed: true });
    expect(await checkSignupGate({ waitlistToken: "t", email: "eve@test" })).toEqual({
      allowed: false,
      message: SIGNUP_WRONG_EMAIL_MESSAGE,
    });
  });

  it("lets a pending workspace invitation in, not one that's expired, used or someone else's", async () => {
    const invite = { email: "Bob@test", status: "pending", expiresAt: soon };
    getInvitationByToken.mockResolvedValue(invite);
    expect(await checkSignupGate({ returnTo: "/invite/abc?x=1", email: "bob@test" })).toEqual({ allowed: true });
    expect(getInvitationByToken).toHaveBeenCalledWith("abc");
    expect((await checkSignupGate({ returnTo: "/invite/abc", email: "eve@test" })).allowed).toBe(false);
    for (const change of [{ expiresAt: past }, { status: "accepted" }, { status: "revoked" }]) {
      getInvitationByToken.mockResolvedValue({ ...invite, ...change });
      expect(await checkSignupGate({ returnTo: "/invite/abc" })).toEqual(closed);
    }
    expect(await checkSignupGate({ returnTo: "/studio/invite/abc" })).toEqual(closed);
  });

  it("stays closed when the invite can't be checked", async () => {
    checkInvite.mockRejectedValue(new Error("down"));
    expect(await checkSignupGate({ waitlistToken: "t" })).toEqual(closed);
    expect(await checkSignupGate({ returnTo: "/invite/%E0%A4%A" })).toEqual(closed);
  });
});
