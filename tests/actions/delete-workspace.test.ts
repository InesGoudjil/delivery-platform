import { beforeEach, describe, expect, it, vi } from "vitest";
import { deleteWorkspaceAction } from "@/app/actions/workspaces";
import * as guards from "@/core/security/guards";

const request = vi.fn();
const signIn = (extra: { owner?: string; minutesAgo?: number | null; role?: string } = {}) => {
  const { owner = "u1", minutesAgo = 5 } = extra;
  return vi.spyOn(guards, "requireWorkspaceMember").mockResolvedValue({
    services: { workspaceDeletion: { request } },
    user: { id: "u1", last_sign_in_at: minutesAgo === null ? undefined : new Date(Date.now() - minutesAgo * 60_000).toISOString() },
    workspace: { id: "w1", ownerId: owner, brandName: "Acme Films" },
    role: "owner",
  } as any);
};

beforeEach(() => {
  vi.restoreAllMocks();
  request.mockReset().mockResolvedValue(undefined);
});

describe("deleteWorkspaceAction", () => {
  it("deletes for its owner, recently signed in, who typed the name", async () => {
    const guard = signIn();
    expect(await deleteWorkspaceAction("w1", " Acme Films ")).toEqual({ success: true });
    expect(guard).toHaveBeenCalledWith("w1", "owner");
    expect(request).toHaveBeenCalledWith("w1", "u1");
  });

  it.each([
    ["a co-owner", { owner: "u2" }, "Acme Films"],
    ["a wrong name", {}, "acme films"],
    ["an empty name", {}, ""],
    ["an old session", { minutesAgo: 16 }, "Acme Films"],
    ["a session without a sign-in time", { minutesAgo: null }, "Acme Films"],
  ])("refuses %s", async (_label, state, name) => {
    signIn(state);
    expect(await deleteWorkspaceAction("w1", name)).toMatchObject({ success: false });
    expect(request).not.toHaveBeenCalled();
  });

  it("refuses whoever the guard refuses", async () => {
    vi.spyOn(guards, "requireWorkspaceMember").mockRejectedValue(new Error("Forbidden"));
    expect(await deleteWorkspaceAction("w1", "Acme Films")).toEqual({ success: false, error: "Forbidden" });
  });
});
