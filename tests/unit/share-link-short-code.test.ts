import { describe, it, expect } from "vitest";
import { isWellFormedShortCode, primaryLinkFromDelivery } from "@/core/entities/share-link";
import type { Delivery } from "@/core/entities/delivery";
import { mapShareLinkRow } from "@/core/repositories/share-link.repository";
import { toShareLinkView } from "@/lib/share-links/view";

/** Short codes in the app: their shape, and how one travels from a row to the studio's browser. */

describe("isWellFormedShortCode", () => {
  it("accepts 8 to 12 characters from the code alphabet", () => {
    for (const code of ["Xk7pQ2mA", "Xk7pQ2mA9d", "Xk7pQ2mA9dZz", "23456789", "zzzzzzzzzz"]) {
      expect(isWellFormedShortCode(code)).toBe(true);
    }
  });

  it("refuses lookalike characters, other lengths, padding, paths and anything that isn't a string", () => {
    const refused: unknown[] = [
      "Xk7pQ2m",
      "Xk7pQ2mA9dZzQ",
      "Xk0pQ2mA9d",
      "XkOpQ2mA9d",
      "Xk1pQ2mA9d",
      "XkIpQ2mA9d",
      "XklpQ2mA9d",
      "XkopQ2mA9d",
      "Xk7pQ2mA9-",
      "Xk7pQ2mA9_",
      " Xk7pQ2mA9d",
      "Xk7pQ2mA9d\n",
      "Xk7pQ2mA/d",
      "..%2Fadmin",
      "",
      null,
      undefined,
      1234567890,
      ["Xk7pQ2mA9d"],
    ];
    for (const value of refused) expect(isWellFormedShortCode(value)).toBe(false);
  });
});

const ROW = {
  id: "c0000000-0000-4000-8000-0000000000a1",
  workspace_id: "w1",
  delivery_id: "d1",
  token: "agency-token-a-0001",
  label: "Agency",
  created_at: "2026-11-28T09:00:00+00:00",
  updated_at: "2026-11-28T09:00:00+00:00",
};

describe("a link's short code", () => {
  it("comes from its row once the database has made one", () => {
    expect(mapShareLinkRow({ ...ROW, short_code: "Xk7pQ2mA9d" }).shortCode).toBe("Xk7pQ2mA9d");
  });

  it("is null before the short-codes migration, so the link keeps its long URL", () => {
    expect(mapShareLinkRow(ROW).shortCode).toBeNull();
    expect(mapShareLinkRow({ ...ROW, short_code: null }).shortCode).toBeNull();
  });

  it("reaches the studio's browser view", () => {
    expect(toShareLinkView(mapShareLinkRow({ ...ROW, short_code: "Xk7pQ2mA9d" })).shortCode).toBe("Xk7pQ2mA9d");
  });

  it("is null for a primary link read from the delivery's own columns", () => {
    const delivery = {
      id: "d1",
      workspaceId: "w1",
      shareToken: "token-d1",
      createdAt: ROW.created_at,
      updatedAt: ROW.updated_at,
    } as Delivery;
    expect(primaryLinkFromDelivery(delivery).shortCode).toBeNull();
  });
});
