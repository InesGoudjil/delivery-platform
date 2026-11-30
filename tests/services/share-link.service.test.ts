import { describe, it, expect, vi } from "vitest";
import { ShareLinkService } from "@/core/services/share-link.service";

/** Looking links up by short code: the shape check comes first, and the match must be exact. */

const CODE = "Xk7pQ2mA9d";

function serviceWith(reader: Record<string, unknown>) {
  return new ShareLinkService(reader as any, {} as any);
}

describe("ShareLinkService.findByShortCode", () => {
  it("never asks the database about a code of the wrong shape", async () => {
    const reader = { findByShortCodeWithDelivery: vi.fn() };
    const service = serviceWith(reader);
    for (const code of ["", "short", "Xk0pQ2mA9d", "Xk7pQ2mA9d/x", "../admin12", "Xk7pQ2mA9dZzQ"]) {
      expect(await service.findByShortCode(code)).toBeNull();
    }
    expect(reader.findByShortCodeWithDelivery).not.toHaveBeenCalled();
  });

  it("returns the link and its delivery when the stored code matches exactly", async () => {
    const found = { link: { id: "l1", shortCode: CODE }, delivery: { id: "d1" } };
    const reader = { findByShortCodeWithDelivery: vi.fn(async () => found) };
    expect(await serviceWith(reader).findByShortCode(CODE)).toBe(found);
    expect(reader.findByShortCodeWithDelivery).toHaveBeenCalledWith(CODE);
  });

  it("finds nothing when no link has the code, or the stored code differs", async () => {
    const none = { findByShortCodeWithDelivery: vi.fn(async () => null) };
    expect(await serviceWith(none).findByShortCode(CODE)).toBeNull();
    const other = { link: { id: "l1", shortCode: CODE.toLowerCase() }, delivery: { id: "d1" } };
    const mismatch = { findByShortCodeWithDelivery: vi.fn(async () => other) };
    expect(await serviceWith(mismatch).findByShortCode(CODE)).toBeNull();
  });

  it("passes database errors on, so a failed lookup is never mistaken for a dead link", async () => {
    const reader = {
      findByShortCodeWithDelivery: vi.fn(async () => {
        throw new Error("connection reset");
      }),
    };
    await expect(serviceWith(reader).findByShortCode(CODE)).rejects.toThrow("connection reset");
  });
});

describe("ShareLinkService primary short codes", () => {
  it("come from the reader", async () => {
    const codes = new Map([["d1", CODE]]);
    const reader = {
      listPrimaryShortCodes: vi.fn(async () => codes),
      findPrimaryShortCode: vi.fn(async () => CODE),
    };
    const service = serviceWith(reader);
    expect(await service.primaryShortCodes("w1")).toBe(codes);
    expect(await service.primaryShortCode("d1")).toBe(CODE);
    expect(reader.listPrimaryShortCodes).toHaveBeenCalledWith("w1");
    expect(reader.findPrimaryShortCode).toHaveBeenCalledWith("d1");
  });
});
