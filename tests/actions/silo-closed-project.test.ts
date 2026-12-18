import { beforeEach, describe, expect, it, vi } from "vitest";
import { approveCutAction, sendDeliveryEmailAction, sendDeliveryWhatsAppAction } from "@/app/actions/deliveries";
import { createShareLinkAction } from "@/app/actions/share-links";
import { getSiloStateAction } from "@/app/actions/silo";
import { normalizeActionError } from "@/app/actions/safe-action";
import { IN_SILO_LINK_MESSAGE, IN_SILO_MESSAGE, isInSilo } from "@/core/entities/delivery";
import * as guards from "@/core/security/guards";
import * as serverModule from "@/core/server";

const ID = "30000000-0000-4000-8000-000000000001";
let services: any;
const open = (siloStatus: string | null) =>
  vi.spyOn(guards, "requireDeliveryAccess").mockResolvedValue({
    services, delivery: { id: ID, workspaceId: "w", status: "approved", siloStatus } as any, workspace: { id: "w" } as any, role: "admin", user: { id: "u" } as any,
  });

beforeEach(() => {
  vi.restoreAllMocks();
  services = {
    delivery: { sendDeliveryEmail: vi.fn(), approveCut: vi.fn() },
    shareLink: { isInstalled: vi.fn().mockResolvedValue(true), create: vi.fn() },
    subscription: {},
  };
  vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(services);
});

describe.each(["archiving", "archived", "restoring"])("a project that is %s", (status) => {
  beforeEach(() => void open(status));

  it("can't have its closed link sent, or get new links", async () => {
    expect(await sendDeliveryEmailAction(ID, "client@test.com")).toEqual({ success: false, error: IN_SILO_LINK_MESSAGE });
    expect(await sendDeliveryWhatsAppAction(ID, { phone: "+971501234567", clientConsent: true })).toEqual({ success: false, error: IN_SILO_LINK_MESSAGE });
    const link = await createShareLinkAction(ID, {
      label: "For the client", recipientName: null, recipientEmail: null, expiresAt: null, passcode: null,
      canComment: true, canApprove: true, canDownload: true, notifyOnOpen: false, notifyOnDownload: false, notifyOnComment: false,
    } as any);
    expect(link).toEqual({ success: false, error: IN_SILO_LINK_MESSAGE });
    expect(services.delivery.sendDeliveryEmail).not.toHaveBeenCalled();
    expect(services.shareLink.create).not.toHaveBeenCalled();
  });

  it("can't be approved", async () => {
    expect(await approveCutAction(ID, "Sara")).toEqual({ error: IN_SILO_MESSAGE });
    expect(services.delivery.approveCut).not.toHaveBeenCalled();
  });

  it("says where it is to any member", async () => {
    expect(await getSiloStateAction(ID)).toEqual({ success: true, siloStatus: status });
    expect(guards.requireDeliveryAccess).toHaveBeenCalledWith(ID, "viewer");
  });
});

it("a project that came back is open again", () => {
  for (const siloStatus of [null, "restored"] as const) expect(isInSilo({ siloStatus })).toBe(false);
});

it("the database's own error never reaches a person", () => {
  expect(normalizeActionError(new Error("Error updating delivery: delivery_in_silo"))).toBe(IN_SILO_MESSAGE);
  expect(normalizeActionError("delivery_in_silo")).toBe(IN_SILO_MESSAGE);
  expect(normalizeActionError(new Error("Something else"))).toBe("Something else");
});
