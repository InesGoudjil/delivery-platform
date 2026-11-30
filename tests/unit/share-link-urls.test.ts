import { afterEach, describe, expect, it, vi } from "vitest";
import { clientLinkUrl, roomUrl, shortLinksEnabled } from "@/lib/share-links/urls";
import { displayUrl, fullShareLinkUrl, shareLinkUrl } from "@/lib/share-links/format";
import { shareRoomOnWhatsApp } from "@/app/(workspace)/[workspaceSlug]/deliveries/_components/delivery-list-parts";
import type { DeliveryProjectItem } from "@/lib/deliveries/list-view";

/** Client links: short once NEXT_PUBLIC_SHORT_LINKS is on and the link has a code, long otherwise. */

const LINK = { token: "agency_token_room_a_00001", shortCode: "Xk7pQ2mA9d" };
const ORIGIN = "https://cinespace.pro";
const saved = process.env.NEXT_PUBLIC_SHORT_LINKS;

function setShortLinks(value: string | undefined) {
  if (value === undefined) delete process.env.NEXT_PUBLIC_SHORT_LINKS;
  else process.env.NEXT_PUBLIC_SHORT_LINKS = value;
}

afterEach(() => {
  setShortLinks(saved);
  vi.unstubAllGlobals();
});

describe("shortLinksEnabled", () => {
  it("is off unless NEXT_PUBLIC_SHORT_LINKS says on", () => {
    setShortLinks(undefined);
    expect(shortLinksEnabled()).toBe(false);
    for (const value of ["", "off", "false", "0", "yes"]) {
      setShortLinks(value);
      expect(shortLinksEnabled(), value).toBe(false);
    }
    for (const value of ["on", "true", "1", " ON "]) {
      setShortLinks(value);
      expect(shortLinksEnabled(), value).toBe(true);
    }
  });
});

describe("client link URLs", () => {
  it("stay long while short links are off, code or not", () => {
    setShortLinks(undefined);
    expect(clientLinkUrl(LINK, ORIGIN)).toBe(`${ORIGIN}/deliver/${LINK.token}`);
    expect(shareLinkUrl(LINK, ORIGIN)).toBe(`${ORIGIN}/deliver/${LINK.token}`);
  });

  it("are short once short links are on, for a link that has a code", () => {
    setShortLinks("on");
    expect(clientLinkUrl(LINK, ORIGIN)).toBe(`${ORIGIN}/r/Xk7pQ2mA9d`);
    expect(clientLinkUrl(LINK)).toBe("/r/Xk7pQ2mA9d");
    expect(shareLinkUrl(LINK, ORIGIN)).toBe(`${ORIGIN}/r/Xk7pQ2mA9d`);
  });

  it("stay long for a link without a code", () => {
    setShortLinks("on");
    expect(clientLinkUrl({ token: LINK.token, shortCode: null }, ORIGIN)).toBe(`${ORIGIN}/deliver/${LINK.token}`);
    expect(clientLinkUrl({ token: LINK.token }, ORIGIN)).toBe(`${ORIGIN}/deliver/${LINK.token}`);
  });

  it("keep the room's own URL long, for the studio's Open buttons and Copy full link", () => {
    setShortLinks("on");
    expect(roomUrl(LINK.token, ORIGIN)).toBe(`${ORIGIN}/deliver/${LINK.token}`);
    expect(fullShareLinkUrl(LINK, ORIGIN)).toBe(`${ORIGIN}/deliver/${LINK.token}`);
  });

  it("read without the scheme on screen", () => {
    expect(displayUrl("https://cinespace.pro/r/Xk7pQ2mA9d")).toBe("cinespace.pro/r/Xk7pQ2mA9d");
    expect(displayUrl("http://localhost:3000/r/Xk7pQ2mA9d")).toBe("localhost:3000/r/Xk7pQ2mA9d");
  });
});

describe("sharing a room on WhatsApp from the deliveries list", () => {
  const item = (shortCode: string | null) =>
    ({ id: "d1", title: "Wedding film", clientName: "Sara", shareToken: LINK.token, shortCode }) as unknown as DeliveryProjectItem;

  function sharedUrl(shortCode: string | null): string {
    const open = vi.fn();
    vi.stubGlobal("window", { location: { origin: ORIGIN }, open });
    shareRoomOnWhatsApp(item(shortCode));
    return decodeURIComponent(String(open.mock.calls[0][0]));
  }

  it("sends the short link once short links are on", () => {
    setShortLinks("on");
    expect(sharedUrl("Xk7pQ2mA9d")).toContain(`${ORIGIN}/r/Xk7pQ2mA9d`);
  });

  it("sends the long link when short links are off, or the room has no code", () => {
    setShortLinks(undefined);
    expect(sharedUrl("Xk7pQ2mA9d")).toContain(`${ORIGIN}/deliver/${LINK.token}`);
    setShortLinks("on");
    expect(sharedUrl(null)).toContain(`${ORIGIN}/deliver/${LINK.token}`);
  });
});
