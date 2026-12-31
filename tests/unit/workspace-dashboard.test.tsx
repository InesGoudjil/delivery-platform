import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const { services } = vi.hoisted(() => ({
  services: {
    auth: { getCurrentUser: vi.fn() },
    workspace: { getWorkspaceBySlug: vi.fn() },
    subscription: { getPlanAndEntitlements: vi.fn() },
    delivery: { listWorkspaceDeliveries: vi.fn(), listWorkspaceDeliveriesSummary: vi.fn() },
    member: { getWorkspaceSeatStats: vi.fn() },
    shareLink: { primaryShortCodes: vi.fn() },
  },
}));
vi.mock("@/core/server", () => ({ getServerServices: async () => services }));
vi.mock("@/lib/share-links/urls", () => ({ shortLinksEnabled: () => false }));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/modals", () => ({ useModals: () => ({ setShowNewDeliveryModal: vi.fn() }) }));

import WorkspaceDashboardPage from "@/app/(workspace)/[workspaceSlug]/page";

const now = new Date().toISOString();
const room = (over: Record<string, unknown>) => ({
  id: "r", workspaceId: "w", title: "Room", shareToken: "t", status: "in_review", isDownloadAllowed: true,
  isCommentAllowed: true, passcodeProtected: false, clientName: "Client", assetsCount: 1, commentsCount: 0,
  openNotesCount: 0, createdAt: now, updatedAt: now, approvedAt: null, ...over,
});

/** Runs the page's async body, which static rendering can't wait for. */
async function render() {
  const page: any = await WorkspaceDashboardPage({ params: Promise.resolve({ workspaceSlug: "acme" }) });
  const [header, suspense] = page.props.children;
  const body = await suspense.props.children.type(suspense.props.children.props);
  return renderToStaticMarkup(<div className={page.props.className}>{header}{body}</div>);
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  services.auth.getCurrentUser.mockResolvedValue({ id: "u" });
  services.workspace.getWorkspaceBySlug.mockResolvedValue({ id: "w", slug: "acme", brandName: "Acme", storageUsedBytes: 5e9 });
  services.subscription.getPlanAndEntitlements.mockResolvedValue({ plan: { name: "Starter" }, entitlements: null });
  services.delivery.listWorkspaceDeliveries.mockResolvedValue([]);
  services.delivery.listWorkspaceDeliveriesSummary.mockResolvedValue([]);
});

describe("workspace dashboard", () => {
  it("doesn't flag a room whose notes are all resolved", async () => {
    services.delivery.listWorkspaceDeliveriesSummary.mockResolvedValue([room({ commentsCount: 4 })]);
    const html = await render();
    expect(html).toContain("all caught up");
    expect(html).toContain("No feedback waiting on you");
  });

  it("counts open notes in every unarchived room and links to Needs reply", async () => {
    services.delivery.listWorkspaceDeliveriesSummary.mockResolvedValue([
      room({ id: "a", commentsCount: 9, openNotesCount: 2 }),
      room({ id: "b", status: "approved", openNotesCount: 1 }),
      room({ id: "c", status: "archived", openNotesCount: 7 }),
    ]);
    const html = await render();
    expect(html).toContain("?status=needs_reply");
    expect(html).toContain("Open across 2 rooms");
    expect(html).toContain("2 open client notes from Client");
    expect(html).toContain('href="/acme/deliveries/a?notes=open"');
    expect(html).toContain("1 open client note from Client");
    expect(html).not.toContain("7 open client notes");
  });

  it("doesn't show zero when note counts are missing", async () => {
    services.delivery.listWorkspaceDeliveriesSummary.mockResolvedValue([room({ openNotesCount: undefined })]);
    const html = await render();
    expect(html).toContain("load note counts");
    expect(html).not.toContain("all caught up");
  });

  it("shows an error, not an empty workspace, when the rooms can't be read", async () => {
    services.delivery.listWorkspaceDeliveriesSummary.mockRejectedValue(new Error("down"));
    const html = await render();
    expect(html).toContain('role="alert"');
    expect(html).toContain("Try again");
    expect(html).not.toContain("all caught up");
    expect(html).not.toContain("Create your first delivery");
  });

  it("says expiry wasn't checked when only the deliveries fail", async () => {
    services.delivery.listWorkspaceDeliveries.mockRejectedValue(new Error("down"));
    services.delivery.listWorkspaceDeliveriesSummary.mockResolvedValue([room({})]);
    const html = await render();
    expect(html).toContain("link expiry dates");
    expect(html).not.toContain("all caught up");
    expect(html).not.toContain("sees an empty room");
  });

  it("offers New delivery as a button that opens the dialog", async () => {
    expect(await render()).toMatch(/<button[^>]*aria-haspopup="dialog"[^>]*>.*New delivery/);
  });
});
