import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const purchase = { eventId: "pur_cs_1", planId: "plan_pro", planName: "Pro", value: 29, currency: "USD" };

describe("trackPurchase", () => {
  let trackPurchase: typeof import("@/lib/meta/pixel").trackPurchase;
  let win: any;

  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    vi.stubEnv("NEXT_PUBLIC_META_PIXEL_ID", "123");
    const stored = new Map<string, string>();
    win = {
      location: { pathname: "/ws-1/subscription" },
      localStorage: {
        getItem: (key: string) => stored.get(key) ?? null,
        setItem: (key: string, value: string) => void stored.set(key, value),
      },
    };
    vi.stubGlobal("window", win);
    ({ trackPurchase } = await import("@/lib/meta/pixel"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("waits for the pixel, then sends the purchase once", () => {
    trackPurchase(purchase);
    vi.advanceTimersByTime(1000);
    win.fbq = vi.fn();
    vi.advanceTimersByTime(1000);
    trackPurchase(purchase);
    vi.advanceTimersByTime(1000);

    expect(win.fbq).toHaveBeenCalledTimes(1);
    expect(win.fbq).toHaveBeenCalledWith(
      "track",
      "Purchase",
      { content_ids: ["plan_pro"], content_name: "Pro", content_type: "subscription", value: 29, currency: "USD", num_items: 1 },
      { eventID: "pur_cs_1" }
    );
  });

  it("sends nothing once cancelled, and gives up when the pixel is blocked", () => {
    trackPurchase(purchase)();
    trackPurchase(purchase);
    vi.advanceTimersByTime(11_000);
    expect(vi.getTimerCount()).toBe(0);
    win.fbq = vi.fn();
    vi.advanceTimersByTime(5000);
    expect(win.fbq).not.toHaveBeenCalled();
  });

  it("still sends when browser storage is blocked", () => {
    Object.defineProperty(win, "localStorage", { get: () => { throw new Error("denied"); } });
    win.fbq = vi.fn();
    trackPurchase(purchase);
    expect(win.fbq).toHaveBeenCalledTimes(1);
  });
});
