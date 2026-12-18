import { beforeEach, describe, expect, it, vi } from "vitest";
import * as serverModule from "@/core/server";
import { findOpenRoomToken, getClientRoom, linkRoomState } from "@/core/security/client-room";
import type { Delivery } from "@/core/entities/delivery";
import type { ShareLink } from "@/core/entities/share-link";

/**
 * Short codes and the room gate: a code leads to the room only when the gate would let a guest
 * in or ask for the passcode, and the gate itself never accepts a code.
 */

const WS = "10000000-0000-4000-8000-00000000000a";
const DEL = "30000000-0000-4000-8000-00000000000a";
const CODE = "Xk7pQ2mA9d";
const TOKEN = "agency_token_room_a_00001";
const now = new Date().toISOString();
const past = new Date(Date.now() - 60_000).toISOString();

const baseDelivery = {
  id: DEL,
  workspaceId: WS,
  title: "Wedding film",
  shareToken: "primary_token_room_a_0001",
  passcodeHash: null,
  status: "in_review",
  isDownloadAllowed: false,
  isCommentAllowed: true,
  notifyOnDownload: false,
  expiresAt: null,
  siloStatus: null,
  createdAt: now,
  updatedAt: now,
} as unknown as Delivery;

function makeLink(overrides: Partial<ShareLink> = {}): ShareLink {
  return {
    id: "c0000000-0000-4000-8000-0000000000a1",
    workspaceId: WS,
    deliveryId: DEL,
    token: TOKEN,
    shortCode: CODE,
    label: "Agency",
    recipientName: null,
    recipientEmail: null,
    isPrimary: false,
    passcodeHash: null,
    passcodeSealed: null,
    expiresAt: null,
    revokedAt: null,
    deletedAt: null,
    canComment: true,
    canApprove: true,
    canDownload: false,
    notifyOnOpen: false,
    notifyOnDownload: false,
    notifyOnComment: true,
    openCount: 0,
    downloadCount: 0,
    firstOpenedAt: null,
    lastOpenedAt: null,
    lastDownloadedAt: null,
    createdBy: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

let link: ShareLink;
let delivery: Delivery;
let suspendedAt: string | null;
let admin: any;

beforeEach(() => {
  vi.restoreAllMocks();
  link = makeLink();
  delivery = { ...baseDelivery };
  suspendedAt = null;
  admin = {
    shareLink: {
      findByShortCode: vi.fn(async (code: string) => (code === link.shortCode ? { link, delivery } : null)),
      findByToken: vi.fn(async (token: string) => (token === link.token ? { link, delivery } : null)),
    },
    delivery: { getDeliveryByShareToken: vi.fn(async () => null) },
    workspace: { getWorkspaceById: vi.fn(async () => ({ id: WS, suspendedAt })) },
    siteSettings: { get: vi.fn(async () => ({ deliveryId: null })) },
  };
});

describe("findOpenRoomToken", () => {
  it("gives the token of an open room, and of one that asks for a passcode", async () => {
    expect(await findOpenRoomToken(admin, CODE)).toBe(TOKEN);
    link = makeLink({ passcodeHash: "scrypt$agency" });
    expect(await findOpenRoomToken(admin, CODE)).toBe(TOKEN);
  });

  it("gives nothing for an unknown code or any closed room", async () => {
    expect(await findOpenRoomToken(admin, "Hn4tR8wZ2c")).toBeNull();
    const closed: Array<() => void> = [
      () => (link = makeLink({ revokedAt: now })),
      () => (link = makeLink({ expiresAt: past })),
      () => (delivery = { ...baseDelivery, status: "archived" } as Delivery),
      () => (delivery = { ...baseDelivery, siloStatus: "restoring" } as Delivery),
      () => (suspendedAt = now),
    ];
    for (const close of closed) {
      link = makeLink();
      delivery = { ...baseDelivery };
      suspendedAt = null;
      close();
      expect(await findOpenRoomToken(admin, CODE)).toBeNull();
    }
  });

  it("passes a failed lookup on, so it isn't taken for a dead link", async () => {
    admin.shareLink.findByShortCode.mockRejectedValue(new Error("connection reset"));
    await expect(findOpenRoomToken(admin, CODE)).rejects.toThrow("connection reset");
    admin.shareLink.findByShortCode.mockImplementation(async () => ({ link, delivery }));
    admin.workspace.getWorkspaceById.mockRejectedValue(new Error("timeout"));
    await expect(findOpenRoomToken(admin, CODE)).rejects.toThrow("timeout");
  });
});

describe("the room gate", () => {
  it("never opens a room by its short code", async () => {
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(admin);
    vi.spyOn(serverModule, "getServerServices").mockResolvedValue({
      auth: { getCurrentUser: vi.fn(async () => null) },
      member: { getMember: vi.fn(async () => null) },
    } as any);
    expect(await getClientRoom(CODE)).toBeNull();
    expect(admin.shareLink.findByShortCode).not.toHaveBeenCalled();
    expect((await getClientRoom(TOKEN))?.state).toBe("open");
  });
});

describe("linkRoomState", () => {
  it("puts a suspended studio first, then a turned-off link, then the delivery's own state", () => {
    const open = { suspended: false, hasUnlockCookie: false };
    expect(linkRoomState(baseDelivery, { revokedAt: null }, open)).toBe("open");
    expect(linkRoomState(baseDelivery, { revokedAt: now }, open)).toBe("revoked");
    expect(linkRoomState(baseDelivery, { revokedAt: now }, { ...open, suspended: true })).toBe("unavailable");
    const archived = { ...baseDelivery, status: "archived" } as Delivery;
    expect(linkRoomState(archived, { revokedAt: now }, open)).toBe("unavailable");
    const locked = { ...baseDelivery, passcodeHash: "scrypt$x" } as Delivery;
    expect(linkRoomState(locked, { revokedAt: null }, open)).toBe("locked");
    expect(linkRoomState(locked, { revokedAt: null }, { ...open, hasUnlockCookie: true })).toBe("open");
  });
});
