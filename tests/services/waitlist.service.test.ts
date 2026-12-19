import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WaitlistInputError, WaitlistService } from "@/core/services/waitlist.service";
import {
  WaitlistEmailService,
  firstName,
  renderBroadcast,
  unknownPlaceholders,
} from "@/core/services/waitlist-email.service";
import { defaultSiteSetting } from "@/lib/site-settings";

const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const ORIGIN = "https://app.test";

let repo: Record<string, ReturnType<typeof vi.fn>>;

beforeEach(() => {
  repo = {
    join: vi.fn().mockResolvedValue({ entryId: "id-0", created: true }),
    queueConfirmation: vi.fn().mockResolvedValue(true),
    queueReminders: vi.fn().mockResolvedValue(2),
    findByInviteTokenHash: vi.fn().mockResolvedValue(null),
    claim: vi.fn().mockResolvedValue(true),
    setLink: vi.fn().mockResolvedValue("2026-12-08T10:00:00Z"),
    replaceLink: vi.fn().mockResolvedValue({
      expiresAt: "2026-12-08T10:00:00Z",
      prevInviteTokenHash: null,
      prevReminderTokenHash: null,
      prevInviteExpiresAt: null,
    }),
    restoreLink: vi.fn().mockResolvedValue(true),
    claimDueMessages: vi.fn().mockResolvedValue([]),
    finishMessage: vi.fn().mockResolvedValue(undefined),
    releaseMessage: vi.fn().mockResolvedValue(undefined),
    setConfirmToken: vi.fn().mockResolvedValue(true),
  };
});

describe("WaitlistService", () => {
  const service = () => new WaitlistService(repo as never);
  const input = { email: " Ann@test.com ", referralCode: "ABCD1234", referralPoints: 10 };

  it("adds someone and queues their confirmation, the same for a repeat", async () => {
    expect(await service().join(input)).toEqual({ entryId: "id-0", created: true, emailQueued: true });
    repo.join.mockResolvedValue({ entryId: "id-0", created: false });
    expect(await service().join(input)).toEqual({ entryId: "id-0", created: false, emailQueued: true });
    expect(repo.queueConfirmation).toHaveBeenCalledWith("ann@test.com");
  });

  it("ignores referral codes while the program is off, and refuses disposable addresses", async () => {
    await service().join({ ...input, referralPoints: 0 });
    expect(repo.join).toHaveBeenCalledWith(expect.objectContaining({ referralCode: null }), 0);
    await expect(service().join({ ...input, email: "a@mailinator.com" })).rejects.toThrow(WaitlistInputError);
  });

  it("tells valid, expired, used and unknown links apart", async () => {
    const check = async (entry: unknown) => {
      repo.findByInviteTokenHash.mockResolvedValue(entry);
      return (await service().checkInvite("tok")).state;
    };
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    expect(await check({ status: "invited", inviteExpiresAt: at(60_000) })).toBe("valid");
    expect(await check({ status: "invited", inviteExpiresAt: at(-1) })).toBe("expired");
    expect(await check({ status: "invited", inviteExpiresAt: null })).toBe("expired");
    expect(await check({ status: "registered" })).toBe("used");
    expect(await check({ status: "rejected" })).toBe("unknown");
    expect(await check(null)).toBe("unknown");
    expect(repo.findByInviteTokenHash).toHaveBeenCalledWith(hash("tok"));
  });

  it("claims with the account's own address, and never without one", async () => {
    expect(await service().claimInvite("tok", { id: "u1", email: "ann@test.com" })).toBe(true);
    expect(repo.claim).toHaveBeenCalledWith(hash("tok"), "ann@test.com", "u1");
    expect(await service().claimInvite("tok", { id: "u1", email: null })).toBe(false);
  });
});

describe("WaitlistEmailService", () => {
  const sendEmail = vi.fn();
  const get = vi.fn();
  const service = () => new WaitlistEmailService(repo as never, { sendEmail }, { get } as never);
  const message = (kind: string, extra: object = {}) => ({
    id: "m1", kind, attempts: 1, entryId: "e1", email: "ann@test", name: "Ann Lee", status: "pending",
    referralCode: "ABCD1234", position: 4, unsubscribeToken: "u-1", subject: null, body: null,
    confirmedAt: "2026-12-01T10:00:00Z", ...extra,
  });
  const sendOne = async (m: object) => {
    repo.claimDueMessages.mockResolvedValue([m]);
    const result = await service().flush(`${ORIGIN}/`);
    return { result, email: sendEmail.mock.calls[0]?.[0] };
  };

  beforeEach(() => {
    sendEmail.mockReset().mockResolvedValue({ success: true });
    get.mockReset().mockResolvedValue(defaultSiteSetting("waitlist"));
  });

  it("emails a confirmation with the place and referral link", async () => {
    const { email } = await sendOne(message("confirmation"));
    expect(email.to).toBe("ann@test");
    expect(email.text).toContain("Hi Ann,");
    expect(email.text).toContain("at number 4.");
    expect(email.text).toContain(`${ORIGIN}/waitlist?ref=ABCD1234`);
    expect(email.text).toContain(`${ORIGIN}/waitlist/unsubscribe?t=u-1`);
    expect(repo.finishMessage).toHaveBeenCalledWith(expect.objectContaining({ id: "m1" }), null);
  });

  it("welcomes an unconfirmed person with the founder code and a confirmation link, with no place or referral link", async () => {
    const { email } = await sendOne(message("confirmation", { confirmedAt: null }));
    const token = email.text.match(/\/waitlist\/confirm\?token=([0-9a-f]{64})/)[1];
    expect(repo.setConfirmToken).toHaveBeenCalledWith("e1", hash(token));
    expect(email.subject).toContain("founder code");
    expect(email.text).toContain("FOUNDER50");
    expect(email.text).not.toContain("?ref=");
    expect(email.text).not.toContain("at number");
  });

  it("leaves out the referral link when the program is off, and the place once invited", async () => {
    get.mockResolvedValue({ ...defaultSiteSetting("waitlist"), referralsEnabled: false });
    expect((await sendOne(message("confirmation"))).email.text).not.toContain("?ref=");
    sendEmail.mockClear();
    const { email } = await sendOne(message("confirmation", { status: "invited", position: null }));
    expect(email.text).toContain("already been invited");
    expect(email.text).not.toContain("at number");
  });

  it("makes an invite's link as it sends it, and stores only its hash", async () => {
    const { email } = await sendOne(message("invite", { status: "invited" }));
    const token = email.text.match(/\/invite\/([0-9a-f]{64})/)[1];
    expect(repo.replaceLink).toHaveBeenCalledWith("e1", hash(token), 7, false);
    expect(email.text).toContain("for 7 days");
    expect(email.headers).toBeUndefined();
  });

  it("gives a reminder its own link, the date, and one-click unsubscribe", async () => {
    const { email } = await sendOne(message("reminder", { status: "invited" }));
    expect(repo.replaceLink).toHaveBeenCalledWith("e1", expect.any(String), 7, true);
    expect(email.subject).toBe("Your CineSpace invite expires on 8 December");
    expect(email.headers).toEqual({
      "List-Unsubscribe": `<${ORIGIN}/api/waitlist/unsubscribe?t=u-1>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("sends nothing to someone whose invite was taken back meanwhile", async () => {
    repo.replaceLink.mockResolvedValue(null);
    await sendOne(message("invite"));
    expect(sendEmail).not.toHaveBeenCalled();
    expect(repo.finishMessage).toHaveBeenCalledWith(expect.anything(), null);
  });

  it.each([
    ["refused", () => Promise.resolve({ success: false, error: "Refused" })],
    ["thrown", () => Promise.reject(new Error("Refused"))],
  ])("restores the previous invite link when an invite resend is %s", async (_name, fail) => {
    repo.replaceLink.mockResolvedValue({
      expiresAt: "2026-12-15T10:00:00Z",
      prevInviteTokenHash: "old-hash",
      prevReminderTokenHash: "old-rem",
      prevInviteExpiresAt: "2026-12-08T10:00:00Z",
    });
    sendEmail.mockImplementation(fail);
    const { result } = await sendOne(message("invite", { status: "invited" }));
    expect(result).toEqual({ sent: 0, failed: 1 });
    expect(repo.restoreLink).toHaveBeenCalledWith(
      expect.objectContaining({
        entryId: "e1",
        reminder: false,
        prevInviteTokenHash: "old-hash",
        prevReminderTokenHash: "old-rem",
        prevInviteExpiresAt: "2026-12-08T10:00:00Z",
      })
    );
  });

  it.each([
    ["refused", () => Promise.resolve({ success: false, error: "Refused" })],
    ["thrown", () => Promise.reject(new Error("Refused"))],
  ])("records a failure when the send is %s", async (_name, fail) => {
    sendEmail.mockImplementation(fail);
    expect((await sendOne(message("confirmation"))).result).toEqual({ sent: 0, failed: 1 });
    expect(repo.finishMessage).toHaveBeenCalledWith(expect.anything(), "Refused");
  });

  it("stops trying after three failures in a row, and releases untried messages without burning attempts", async () => {
    sendEmail.mockResolvedValue({ success: false, error: "Down" });
    repo.claimDueMessages.mockResolvedValue(Array.from({ length: 8 }, (_, i) => message("confirmation", { id: `m${i}` })));
    expect(await service().flush(ORIGIN)).toEqual({ sent: 0, failed: 3 });
    expect(sendEmail).toHaveBeenCalledTimes(3);
    expect(repo.finishMessage).toHaveBeenCalledTimes(3);
    expect(repo.releaseMessage).toHaveBeenCalledTimes(5);
  });

  it("queues reminders on the schedule, and works with defaults when settings can't be read", async () => {
    expect(await service().runScheduled(ORIGIN)).toEqual({ reminders: 2, sent: 0, failed: 0 });
    get.mockRejectedValue(new Error("no table"));
    await service().runScheduled(ORIGIN);
    expect(repo.queueReminders).toHaveBeenLastCalledWith(2);
  });
});

describe("broadcasts", () => {
  const values = { first_name: "<b>Ann</b>", signup_link: `${ORIGIN}/signup` };

  it("escapes text, keeps paragraphs, links addresses and adds unsubscribe", () => {
    const { subject, html, text } = renderBroadcast(
      "Hi {{first_name}}\nBcc: x@test",
      'Hello {{ first_name }},\r\n\r\nSee {{signup_link}}.\nAlso <script> and https://x.test/"onclick=',
      values,
      `${ORIGIN}/waitlist/unsubscribe?t=u&x="`
    );
    expect(subject).toBe("Hi <b>Ann</b> Bcc: x@test");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<b>Ann");
    expect(html).toContain(`<a href="${ORIGIN}/signup"`);
    expect(html).not.toMatch(/href="[^"]*"onclick/);
    expect(html).toContain("t=u&amp;x=&quot;");
    expect(text).toContain("Unsubscribe:");
  });

  it("spots placeholders that don't exist", () => {
    expect(unknownPlaceholders("{{first_name}} {{ signup_link }} {{frist_name}}")).toEqual(["frist_name"]);
  });

  it("finds a first name, or something to say instead", () => {
    expect([firstName("Ann Lee"), firstName("  "), firstName(null)]).toEqual(["Ann", "there", "there"]);
  });
});
