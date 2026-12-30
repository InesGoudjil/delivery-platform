import { describe, expect, it } from "vitest";
import { metaPurchaseFor } from "@/lib/meta/purchase";

const plan = { id: "plan_pro", name: "Pro" };
const session = (extra: Record<string, unknown> = {}) =>
  ({ id: "cs_1", livemode: true, payment_status: "paid", amount_total: 1450, currency: "eur", metadata: {}, ...extra }) as any;

describe("metaPurchaseFor", () => {
  it("reports what Stripe charged", () => {
    expect(metaPurchaseFor(session(), plan)).toEqual({
      eventId: "pur_cs_1", planId: "plan_pro", planName: "Pro", value: 14.5, currency: "EUR",
    });
  });

  it.each([
    ["a test-mode payment", { livemode: false }],
    ["an unpaid checkout", { payment_status: "unpaid" }],
    ["a free checkout", { payment_status: "no_payment_required", amount_total: 0 }],
    ["an add-on", { metadata: { type: "storage_addon" } }],
  ])("reports nothing for %s", (_label, extra) => {
    expect(metaPurchaseFor(session(extra), plan)).toBeNull();
  });
});
