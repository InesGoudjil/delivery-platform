import { beforeEach, describe, expect, it, vi } from "vitest";

const { services } = vi.hoisted(() => ({
  services: { auth: { getCurrentUser: vi.fn() }, workspace: { getWorkspaceBySlug: vi.fn() } },
}));
vi.mock("@/core/server", () => ({ getServerServices: async () => services }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`REDIRECT ${to}`);
  }),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
  usePathname: () => "/studio",
  useSearchParams: () => new URLSearchParams(),
}));

import WorkspaceLayout from "@/app/(workspace)/[workspaceSlug]/layout";
import WorkspaceDashboardPage from "@/app/(workspace)/[workspaceSlug]/page";

const params = Promise.resolve({ workspaceSlug: "studio" });
const open = {
  layout: () => WorkspaceLayout({ children: null, params }),
  page: () => WorkspaceDashboardPage({ params }),
};

describe.each(["layout", "page"] as const)("the workspace %s", (part) => {
  beforeEach(() => {
    // What the database answers a signed-out visitor.
    services.workspace.getWorkspaceBySlug.mockImplementation(async () => {
      throw new Error("permission denied for table workspaces");
    });
  });

  it("sends a signed-out visitor to login, and back afterwards", async () => {
    services.auth.getCurrentUser.mockResolvedValue(null);
    await expect(open[part]()).rejects.toThrow("REDIRECT /login?redirect=/studio");
  });

  it("still reports a failed read to a signed-in user", async () => {
    services.auth.getCurrentUser.mockResolvedValue({ id: "u" });
    await expect(open[part]()).rejects.toThrow("permission denied");
  });
});
