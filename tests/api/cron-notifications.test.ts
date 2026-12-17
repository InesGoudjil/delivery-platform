import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST, maxDuration } from "@/app/api/cron/notifications/route";
import * as serverModule from "@/core/server";
import { env } from "@/lib/env";

const SECRET = "c".repeat(40);
const URL_BASE = "http://localhost:3000/api/cron/notifications";

function request(headers: Record<string, string> = {}, method = "GET") {
  return new NextRequest(URL_BASE, { method, headers });
}

describe("/api/cron/notifications", () => {
  const saved = env.CRON_SECRET;
  let whatsapp: { isConfigured: ReturnType<typeof vi.fn>; flushQuietCommentBatches: ReturnType<typeof vi.fn> };
  let commentEmail: { flushDue: ReturnType<typeof vi.fn> };
  let waitlistEmail: { runScheduled: ReturnType<typeof vi.fn> };
  let waitlist: { purge: ReturnType<typeof vi.fn> };
  let billing: { run: ReturnType<typeof vi.fn>; watchSiloWorker: ReturnType<typeof vi.fn> };
  let workspaceDeletion: { purgeDue: ReturnType<typeof vi.fn> };
  let stripeCheck: { runIfDue: ReturnType<typeof vi.fn> };
  let heartbeat: { started: ReturnType<typeof vi.fn>; finished: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    vi.restoreAllMocks();
    (env as { CRON_SECRET: string }).CRON_SECRET = SECRET;
    whatsapp = {
      isConfigured: vi.fn(() => true),
      flushQuietCommentBatches: vi.fn(async () => ({ sent: 2, failed: 0 })),
    };
    commentEmail = { flushDue: vi.fn(async () => ({ sent: 1, skipped: 0, failed: 0 })) };
    waitlistEmail = { runScheduled: vi.fn(async () => ({ reminders: 0, sent: 3, failed: 0 })) };
    waitlist = { purge: vi.fn(async () => ({ entriesDeleted: 1, piiCleared: 0, messagesDeleted: 2 })) };
    billing = { watchSiloWorker: vi.fn().mockResolvedValue(false), run: vi.fn(async () => ({ sent: 0, failed: 0, seats: 0 })) };
    workspaceDeletion = { purgeDue: vi.fn(async () => ({ purged: 0, skipped: 0 })) };
    stripeCheck = { runIfDue: vi.fn(async () => null) };
    heartbeat = { started: vi.fn(async () => undefined), finished: vi.fn(async () => undefined) };
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue({ whatsapp, commentEmail, heartbeat, waitlistEmail, waitlist, billing, workspaceDeletion, stripeCheck } as never);
  });

  afterEach(() => {
    (env as { CRON_SECRET: string }).CRON_SECRET = saved;
  });

  it("refuses to run without a long enough CRON_SECRET", async () => {
    (env as { CRON_SECRET: string }).CRON_SECRET = "short";
    const res = await GET(request({ authorization: "Bearer short" }));
    expect(res.status).toBe(503);
    expect(commentEmail.flushDue).not.toHaveBeenCalled();
    expect(whatsapp.flushQuietCommentBatches).not.toHaveBeenCalled();
  });

  it("refuses callers without the secret", async () => {
    for (const headers of [{}, { authorization: `Bearer ${SECRET}x` }, { authorization: SECRET }, { "x-cron-secret": SECRET }]) {
      expect((await GET(request(headers))).status).toBe(401);
    }
    expect(commentEmail.flushDue).not.toHaveBeenCalled();
  });

  it("sends the studio's comment emails and the WhatsApp alerts that are due", async () => {
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      commentEmails: { sent: 1, skipped: 0, failed: 0 },
      whatsapp: { sent: 2, failed: 0 },
    });
    expect(commentEmail.flushDue).toHaveBeenCalledWith("http://localhost:3000");
    expect(whatsapp.flushQuietCommentBatches).toHaveBeenCalledWith("http://localhost:3000");
    expect((await POST(request({ authorization: `Bearer ${SECRET}` }, "POST"))).status).toBe(200);
  });

  it("still sends the studio's comment emails while WhatsApp isn't configured", async () => {
    whatsapp.isConfigured.mockReturnValue(false);
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(await res.json()).toEqual({
      ok: true,
      commentEmails: { sent: 1, skipped: 0, failed: 0 },
      whatsapp: "not configured",
    });
    expect(commentEmail.flushDue).toHaveBeenCalled();
    expect(whatsapp.flushQuietCommentBatches).not.toHaveBeenCalled();
  });

  it("reports a failed WhatsApp run without its details, and the comment emails still go out", async () => {
    whatsapp.flushQuietCommentBatches.mockRejectedValueOnce(new Error("relation does not exist"));
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, commentEmails: { sent: 1, skipped: 0, failed: 0 }, whatsapp: null });
    expect(JSON.stringify(body)).not.toContain("relation");
  });

  it("reports a failed comment email run without its details, and WhatsApp still runs", async () => {
    commentEmail.flushDue.mockRejectedValueOnce(new Error("rpc failed: internal detail"));
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toMatchObject({ ok: false, commentEmails: null, whatsapp: { sent: 2, failed: 0 } });
    expect(JSON.stringify(body)).not.toContain("internal detail");
    expect(whatsapp.flushQuietCommentBatches).toHaveBeenCalled();
  });

  it("records each run, so the admin panel can show when the scheduler last ran", async () => {
    await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(heartbeat.started).toHaveBeenCalledWith("notifications");
    expect(heartbeat.finished).toHaveBeenCalledWith(
      "notifications",
      "ok",
      { commentEmails: { sent: 1, skipped: 0, failed: 0 }, whatsapp: { sent: 2, failed: 0 } },
      null
    );

    commentEmail.flushDue.mockRejectedValueOnce(new Error("boom"));
    await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(heartbeat.finished).toHaveBeenLastCalledWith("notifications", "failed", expect.anything(), expect.any(String));
  });

  it("exports a 300s maxDuration for scheduled batches", () => {
    expect(maxDuration).toBe(300);
  });

  it("runs the waitlist emails under their own heartbeat, and their failure doesn't fail the other jobs", async () => {
    await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(waitlistEmail.runScheduled).toHaveBeenCalledWith("http://localhost:3000");
    expect(heartbeat.finished).toHaveBeenCalledWith(
      "waitlist",
      "ok",
      { reminders: 0, sent: 3, failed: 0, purge: { entriesDeleted: 1, piiCleared: 0, messagesDeleted: 2 } },
      null
    );

    waitlistEmail.runScheduled.mockResolvedValueOnce({ reminders: 0, sent: 2, failed: 1 });
    expect((await GET(request({ authorization: `Bearer ${SECRET}` }))).status).toBe(200);
    expect(heartbeat.finished).toHaveBeenCalledWith(
      "waitlist",
      "failed",
      { reminders: 0, sent: 2, failed: 1, purge: { entriesDeleted: 1, piiCleared: 0, messagesDeleted: 2 } },
      expect.any(String)
    );

    waitlistEmail.runScheduled.mockRejectedValueOnce(new Error("function missing"));
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(heartbeat.finished).toHaveBeenCalledWith("waitlist", "failed", null, expect.any(String));
  });

  it("a failed waitlist purge is reported but changes neither the emails nor the response", async () => {
    waitlist.purge.mockRejectedValueOnce(new Error("function missing"));
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(heartbeat.finished).toHaveBeenCalledWith(
      "waitlist",
      "ok",
      { reminders: 0, sent: 3, failed: 0, purge: null },
      null
    );
  });

  it("still runs the jobs when the heartbeat can't be written", async () => {
    heartbeat.started.mockRejectedValue(new Error("table missing"));
    heartbeat.finished.mockRejectedValue(new Error("table missing"));
    const res = await GET(request({ authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    expect(commentEmail.flushDue).toHaveBeenCalled();
  });

  it("runs billing, deletions and the Stripe check, and none of them can fail the notifications", async () => {
    billing.run.mockRejectedValueOnce(new Error("a"));
    workspaceDeletion.purgeDue.mockRejectedValueOnce(new Error("b"));
    stripeCheck.runIfDue.mockRejectedValueOnce(new Error("c"));
    expect((await GET(request({ authorization: `Bearer ${SECRET}` }))).status).toBe(200);
    expect(billing.run).toHaveBeenCalledWith("http://localhost:3000");
    expect(workspaceDeletion.purgeDue).toHaveBeenCalled();
    expect(stripeCheck.runIfDue).toHaveBeenCalled();
    expect(heartbeat.finished).toHaveBeenCalledWith("billing", "failed", null, expect.any(String));
  });
});
