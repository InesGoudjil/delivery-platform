import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { services } = vi.hoisted(() => ({
  services: {
    auth: { getCurrentUser: vi.fn() },
    workspace: { getUserWorkspaces: vi.fn(), getOrCreateWorkspace: vi.fn(), checkTeamWorkspaceEligibility: vi.fn() },
  },
}));
vi.mock("@/core/server", () => ({ getServerServices: async () => services }));
vi.mock("@/app/actions/workspaces", () => ({ createTeamWorkspaceAction: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirect:${url}`);
  },
  useRouter: () => ({ push: vi.fn(), back: vi.fn() }),
}));

import NewWorkspacePage from "@/app/new-workspace/page";

const own = { id: "w1", slug: "mine", ownerId: "u1" };
const render = async () => renderToStaticMarkup(await NewWorkspacePage());

describe("/new-workspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    services.auth.getCurrentUser.mockResolvedValue({ id: "u1", user_metadata: {} });
    services.workspace.getUserWorkspaces.mockResolvedValue([own]);
  });

  it("sends a plan without team seats to the plans of the visitor's own workspace", async () => {
    services.workspace.getUserWorkspaces.mockResolvedValue([{ id: "w0", slug: "theirs", ownerId: "u2" }, own]);
    services.workspace.checkTeamWorkspaceEligibility.mockResolvedValue({ eligible: false, blocker: "plan" });
    await expect(render()).rejects.toThrow("redirect:/mine/subscription");
  });

  it("doesn't send someone to the billing of a workspace they don't own", async () => {
    services.workspace.getUserWorkspaces.mockResolvedValue([{ id: "w0", slug: "theirs", ownerId: "u2" }]);
    services.workspace.checkTeamWorkspaceEligibility.mockResolvedValue({ eligible: false, blocker: "plan" });
    await expect(render()).rejects.toThrow(/redirect:\/theirs$/);
  });

  it("opens a new account's personal workspace instead of the team form", async () => {
    services.workspace.getUserWorkspaces.mockResolvedValue([]);
    services.workspace.getOrCreateWorkspace.mockResolvedValue(own);
    await expect(render()).rejects.toThrow(/redirect:\/mine$/);
  });

  it("shows the form to an eligible owner", async () => {
    services.workspace.checkTeamWorkspaceEligibility.mockResolvedValue({ eligible: true });
    const html = await render();
    expect(html).toContain("Create workspace");
    expect(html).toContain("starts on the free plan");
    expect(html).not.toMatch(/trial/i);
  });

  it("explains the limit, without the form", async () => {
    services.workspace.checkTeamWorkspaceEligibility.mockResolvedValue({ eligible: false, blocker: "limit", reason: "Five is the maximum." });
    const html = await render();
    expect(html).toContain("Five is the maximum.");
    expect(html).not.toContain("<form");
  });
});
