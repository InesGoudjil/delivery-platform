import { afterEach, describe, expect, it, vi } from "vitest";
import { scrubSecretUrl, scrubSentryEvent } from "@/lib/observability/sentry-scrub";
import { runWithLogContext, dispatchExternalLog, registerExternalLogHandler } from "@/lib/logger";

describe("Sentry URL and event scrubbing", () => {
  it("masks secret room, short-link, invite, welcome, and download tokens", () => {
    expect(scrubSecretUrl("https://cinespace.pro/deliver/secretToken123")).toBe(
      "https://cinespace.pro/deliver/[secret]"
    );
    expect(scrubSecretUrl("/r/Xk7pQ2mA9d")).toBe("/r/[secret]");
    expect(scrubSecretUrl("/invite/inv_999?token=abc&foo=bar")).toBe(
      "/invite/[secret]?token=%5BREDACTED%5D&foo=bar"
    );
    expect(scrubSecretUrl("/api/links/dl/ticket_xyz?session_id=cs_123")).toBe(
      "/api/links/dl/[secret]?session_id=%5BREDACTED%5D"
    );
  });

  it("scrubs request URLs, sensitive headers, transactions, and breadcrumbs", () => {
    const scrubbed = scrubSentryEvent({
      transaction: "/deliver/my-secret-room",
      request: {
        url: "https://cinespace.pro/deliver/my-secret-room?passcode=1234",
        headers: {
          authorization: "Bearer secret",
          cookie: "sb-access-token=abc",
          "stripe-signature": "t=1,v1=sig",
          "user-agent": "Mozilla/5.0",
        },
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: {
            from: "/r/shortCode1",
            to: "/deliver/roomSecret2",
          },
        },
      ],
    });

    expect(scrubbed.transaction).toBe("/deliver/[secret]");
    expect(scrubbed.request.url).toBe("https://cinespace.pro/deliver/[secret]?passcode=%5BREDACTED%5D");
    expect(scrubbed.request.headers.authorization).toBe("[REDACTED]");
    expect(scrubbed.request.headers.cookie).toBe("[REDACTED]");
    expect(scrubbed.request.headers["stripe-signature"]).toBe("[REDACTED]");
    expect(scrubbed.request.headers["user-agent"]).toBe("Mozilla/5.0");
    expect(scrubbed.breadcrumbs[0].data.from).toBe("/r/[secret]");
    expect(scrubbed.breadcrumbs[0].data.to).toBe("/deliver/[secret]");
  });
});

describe("External log dispatch context enrichment", () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
  });

  it("merges AsyncLocalStorage log context and child bindings into dispatched entries", async () => {
    const received = vi.fn();
    cleanup = registerExternalLogHandler(received);

    runWithLogContext({ requestId: "req-123", workspaceId: "ws-456", userId: "usr-789" }, () => {
      dispatchExternalLog(50, [{ err: new Error("boom"), extra: 1 }, "Failed op"], {
        route: "api/webhooks/stripe",
      });
    });

    await new Promise((resolve) => setTimeout(resolve, 10));

    expect(received).toHaveBeenCalledTimes(1);
    const entry = received.mock.calls[0][0];
    expect(entry.level).toBe(50);
    expect(entry.message).toBe("Failed op");
    expect(entry.error).toBeInstanceOf(Error);
    expect(entry.data).toMatchObject({
      requestId: "req-123",
      workspaceId: "ws-456",
      userId: "usr-789",
      route: "api/webhooks/stripe",
      extra: 1,
    });
  });
});
