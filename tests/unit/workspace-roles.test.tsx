import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock("@/components/modals", () => ({ useModals: () => ({ setShowNewDeliveryModal: vi.fn() }) }));

import { WorkspaceRoleProvider, roleAbilities } from "@/components/providers/workspace-role-provider";
import { NewDeliveryButton } from "@/app/(workspace)/[workspaceSlug]/_components/new-delivery-button";
import { DeliveriesHeader } from "@/app/(workspace)/[workspaceSlug]/deliveries/_components/deliveries-header";
import { DeliveryHeroBanner } from "@/app/(workspace)/[workspaceSlug]/deliveries/[projectId]/_components/delivery-hero-banner";
import { DeliveryProgressBar } from "@/app/(workspace)/[workspaceSlug]/deliveries/[projectId]/_components/delivery-progress-bar";
import { DeliveryProjectDetailsCard } from "@/app/(workspace)/[workspaceSlug]/deliveries/[projectId]/_components/delivery-project-details-card";
import { StorageUpgradeButton } from "@/app/(workspace)/[workspaceSlug]/storage/_components/storage-upgrade-button";
import { MembersClient } from "@/app/(workspace)/[workspaceSlug]/members/_components/members-client";
import { chooseHomeWorkspace, lastWorkspaceSlug } from "@/lib/workspaces/home-workspace";
import { studioAuthorName } from "@/lib/workspaces/member-name";
import type { WorkspaceRole } from "@/core/entities/workspace-member";

const as = (role: WorkspaceRole, node: React.ReactNode) =>
  renderToStaticMarkup(
    <WorkspaceRoleProvider role={role} memberName="Ann · Acme" workspaceSlug="acme">
      {node}
    </WorkspaceRoleProvider>
  );
const noop = () => {};

describe("what each role is offered", () => {
  it("ranks like the server", () => {
    const rank = (r: WorkspaceRole) => { const a = roleAbilities(r); return [a.canEdit, a.canAdmin, a.isOwner]; };
    expect(["viewer", "editor", "admin", "owner"].map((r) => rank(r as WorkspaceRole))).toEqual([
      [false, false, false], [true, false, false], [true, true, false], [true, true, true],
    ]);
  });

  it.each([["viewer", false], ["editor", true]] as const)("%s: editing controls shown is %s", (role, shown) => {
    const html = as(role, (
      <>
        <NewDeliveryButton label="Make one" />
        <DeliveriesHeader workspace={{ id: "w", brandName: "A", slug: "a" }} />
        <DeliveryProjectDetailsCard projectId="p" initialTitle="T" initialClientName="C" initialDescription="" onSaved={noop} triggerToast={noop} />
      </>
    ));
    expect(html.includes("Make one")).toBe(shown);
    expect(html.includes("New Delivery Room")).toBe(shown);
    expect(html.includes("Save Changes")).toBe(shown);
    expect(html.includes("readOnly")).toBe(!shown);
  });

  it("the room's banner and approval bar only show what they're given", () => {
    const banner = (extra: object) =>
      renderToStaticMarkup(
        <DeliveryHeroBanner coverThumbnailUrl="" projectTitle="T" projectStatus="draft" totalAssetsCount={1} approvedCount={0} shareUrl="/x"
          sendLink={{ token: "t", shortCode: null }} clientName="C" onOpenShareDialog={noop} onArchive={noop} {...extra} />
      );
    expect(banner({})).not.toMatch(/EDIT DELIVERY|PUBLISH TO PORTFOLIO|Delete delivery/);
    expect(banner({ onOpenEditDialog: noop, onOpenPublishDialog: noop, onDeleteDelivery: noop })).toMatch(/EDIT DELIVERY[\s\S]*PUBLISH TO PORTFOLIO[\s\S]*Delete delivery/);
    const bar = (canEdit: boolean) =>
      renderToStaticMarkup(<DeliveryProgressBar approvedCount={0} totalAssetsCount={1} projectStatus="draft" onApproveCut={noop} onToggleUploader={noop} canEdit={canEdit} />);
    expect(bar(false)).not.toMatch(/APPROVE CUT|UPLOAD ASSET/);
    expect(bar(true)).toMatch(/UPLOAD ASSET/);
  });

  it("only owners are offered paid storage", () => {
    expect(as("admin", <StorageUpgradeButton workspaceId="w" />)).not.toContain("Add +1 TB");
    expect(as("owner", <StorageUpgradeButton workspaceId="w" />)).toContain("Add +1 TB");
  });
});

describe("the Team page", () => {
  const member = (userId: string, role: WorkspaceRole, extra = {}) => ({
    id: userId, workspaceId: "w", userId, role, joinedAt: "2026-01-01T00:00:00Z", name: `Name ${userId}`, email: `${userId}@x.co`, ...extra,
  });
  const page = (me: string, role: WorkspaceRole, maxSeats = 5) =>
    renderToStaticMarkup(
      <MembersClient
        workspace={{ id: "w", brandName: "Acme", slug: "acme", ownerId: "owner" }}
        currentUser={{ id: me }} currentUserRole={role} canManage={role === "owner" || role === "admin"}
        seatStats={{ maxSeats, activeCount: 3, pendingCount: 0, usedSeats: 3, remainingSeats: 2, canInvite: true }}
        members={[member("owner", "owner"), member("admin", "admin"), member("editor", "editor", { readOnlyAt: "2026-02-01" })]}
        pendingInvitations={[]}
      />
    );

  it("shows who everyone is, and who is read-only", () => {
    const html = page("owner", "owner");
    expect(html).toContain("editor@x.co");
    expect(html.match(/Read-only/g)).toHaveLength(1);
  });

  it.each([["owner", 0], ["admin", 1], ["editor", 1]] as const)("offers Leave to the %s: %i", (role, count) => {
    expect(page(role, role).match(/Leave workspace/g) ?? []).toHaveLength(count);
  });

  it("doesn't let an admin demote or remove themselves by accident", () => {
    expect(page("admin", "admin").match(/<select/g)).toHaveLength(1);
  });

  it("warns when the plan covers fewer people", () => {
    expect(page("owner", "owner", 2)).toContain("its plan covers 2");
    expect(page("owner", "owner", 5)).not.toContain("its plan covers");
  });
});

describe("the workspace opened after sign-in", () => {
  const ws = (slug: string, ownerId: string, storageUsedBytes = 0) => ({ slug, ownerId, storageUsedBytes });
  const home = (list: ReturnType<typeof ws>[], last: string | null = null) => chooseHomeWorkspace(list, "me", last)?.slug;

  it("is the team's for someone whose own workspace is empty", () => expect(home([ws("mine", "me"), ws("team", "boss")])).toBe("team"));
  it("is their own once it's used", () => expect(home([ws("mine", "me", 5), ws("team", "boss")])).toBe("mine"));
  it("is their own when it's the only one", () => expect(home([ws("mine", "me")])).toBe("mine"));
  it("is the last one opened, whatever else", () => expect(home([ws("mine", "me", 5), ws("team", "boss")], "team")).toBe("team"));
  it("isn't one they were removed from", () => expect(home([ws("mine", "me")], "team")).toBe("mine"));
  it("is none without any", () => expect(home([])).toBeUndefined());
  it("reads the cookie, and survives a broken one", () => {
    expect(lastWorkspaceSlug("a=1; cs_last_workspace=acme-1; b=2")).toBe("acme-1");
    expect(lastWorkspaceSlug("xcs_last_workspace=acme")).toBeNull();
    expect(lastWorkspaceSlug("cs_last_workspace=%E0%A4%A")).toBeNull();
    expect(lastWorkspaceSlug(null)).toBeNull();
  });
});

describe("how a member's comment is signed", () => {
  it.each([
    ["Ann Lee", "Acme", "Ann Lee · Acme"],
    ["Ann Lee", "ann lee", "Ann Lee"],
    ["Creator", "Acme", "Acme"],
    [null, "Acme", "Acme"],
    ["Ann\nLee", null, "Ann Lee"],
    ["", "", "Studio"],
  ])("%s at %s", (name, brand, signed) => expect(studioAuthorName(name, brand)).toBe(signed));
  it("fits the 100 characters a name may have", () => expect(studioAuthorName("a".repeat(200), "b".repeat(200)).length).toBeLessThanOrEqual(100));
});
