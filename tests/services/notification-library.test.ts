import { describe, expect, it, vi } from "vitest";
import { NotificationService } from "@/core/services/notification.service";

/** The library emails, sent through NotificationService with fake repositories. */

const WS = "10000000-0000-4000-8000-00000000000a";
const DEL = "30000000-0000-4000-8000-00000000000a";
const CLIENT = "70000000-0000-4000-8000-00000000000c";
const OWNER = "00000000-0000-4000-8000-0000000000a1";
const PASSCODE_HASH = "scrypt$v1$secret-hash-value";

function build(
  options: {
    plan?: string;
    passcode?: boolean;
    clientEmail?: string | null;
    /** The primary link's short code lookup. Only asked while short links are on. */
    primaryShortCode?: () => Promise<string | null>;
    /** The workspace's stored logo; left out: an outside https URL. */
    logoUrl?: string | null;
  } = {}
) {
  const sent: Array<{ to: unknown; subject: string; html: string; text?: string; fromName?: string; replyTo?: string }> = [];
  const logs: Array<Record<string, unknown>> = [];
  const workspace = {
    id: WS,
    slug: "syncopy",
    brandName: "Syncopy Films",
    ownerId: OWNER,
    logoUrl: options.logoUrl === undefined ? "https://cdn.test/logo.png" : options.logoUrl,
    accentColor: "#123456",
  };
  const delivery: Record<string, unknown> = {
    id: DEL,
    workspaceId: WS,
    title: "Omakase Counter Launch Film",
    shareToken: "share-1",
    clientId: CLIENT,
    status: "in_review",
    approvedAt: "2026-11-13T10:05:00.000Z",
    passcodeHash: options.passcode ? PASSCODE_HASH : null,
  };
  const clientEmail = options.clientEmail === undefined ? "client@studio.test" : options.clientEmail;
  const clients = {
    findById: vi.fn(async (id: string) => (id === CLIENT ? { id: CLIENT, name: "Lost in Tokyo Group", email: clientEmail } : null)),
  };
  const notificationRepo = {
    create: vi.fn(async (dto: Record<string, unknown>) => {
      logs.push(dto);
      return { id: "log-1", ...dto };
    }),
    hasSentEmailForDelivery: vi.fn(async () => false),
  };
  const deliveryRepo = {
    findById: vi.fn(async (id: string) => (id === DEL ? delivery : null)),
    listByWorkspaceId: vi.fn(async () => [delivery]),
  };
  const workspaceRepo = { findById: vi.fn(async () => workspace) };
  const emailProvider = {
    sendEmail: vi.fn(async (params: (typeof sent)[number]): Promise<{ success: boolean; messageId?: string; error?: string }> => {
      sent.push(params);
      return { success: true, messageId: `m-${sent.length}` };
    }),
  };
  const subscriptions = {
    getCurrentPlan: vi.fn(async () => ({ slug: options.plan ?? "starter" })),
    getPlanBySlug: vi.fn(async () => ({ slug: "basic", priceCents: 1200 })),
  };
  const authEmails = {
    emailsByUserId: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, `${id}@studio.test`]))),
  };
  const service = new NotificationService(
    notificationRepo as never,
    deliveryRepo as never,
    workspaceRepo as never,
    emailProvider as never,
    {
      clients,
      subscriptions,
      authEmails,
      shortCodes: { primaryShortCode: vi.fn(options.primaryShortCode ?? (async () => "Xk7pQ2mA9d")) },
    } as never
  );
  return { service, sent, logs, delivery, notificationRepo, emailProvider, deliveryRepo, subscriptions, authEmails };
}

describe("client emails from a filmmaker (library 30)", () => {
  it("sends the review link from the studio 'via CineSpace', with the owner as reply-to", async () => {
    const { service, sent, logs } = build();
    const result = await service.sendDeliveryEmail({
      deliveryId: DEL,
      recipientEmail: "Client@Studio.test",
      origin: "https://app.test",
    });

    expect(result.success).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "client@studio.test",
      fromName: "Syncopy Films via CineSpace",
      replyTo: `${OWNER}@studio.test`,
      subject: "Omakase Counter Launch Film is ready for you to review",
    });
    expect(sent[0].html).toContain("https://app.test/deliver/share-1");
    expect(sent[0].text).toContain("Hi Lost in Tokyo Group,");
    expect(logs[0]).toMatchObject({ workspaceId: WS, projectId: DEL, channel: "email", recipientEmail: "client@studio.test" });
  });

  it("uses the reply-to the filmmaker gave, when they gave one", async () => {
    const { service, sent } = build();
    await service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test", replyTo: "sender@studio.test" });
    expect(sent[0].replyTo).toBe("sender@studio.test");
  });

  it("gives Starter clients the Delivered with CineSpace line", async () => {
    const { service, sent } = build({ plan: "starter" });
    await service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test" });
    expect(sent[0].html).toContain("Delivered with CineSpace");
  });

  it("gives Studio clients the filmmaker's logo and colour instead of the footer", async () => {
    const { service, sent } = build({ plan: "studio" });
    await service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test" });
    expect(sent[0].html).toContain("https://cdn.test/logo.png");
    expect(sent[0].html).toContain("#123456");
    expect(sent[0].html).not.toContain("Delivered with CineSpace");
  });

  it("shows a logo stored in R2 by its absolute public URL, and leaves out logos email can't load", async () => {
    const LOGO = `public/workspaces/${WS}/branding/logo/60000000-0000-4000-8000-0000000000d1/1-brand-logo.jpg`;
    const send = async (logoUrl: string) => {
      const { service, sent } = build({ plan: "studio", logoUrl });
      await service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test", origin: "https://app.test" });
      return sent[0].html;
    };

    vi.stubEnv("NEXT_PUBLIC_CLOUDFLARE_R2_PUBLIC_DOMAIN", "https://media.test");
    try {
      expect(await send(LOGO)).toContain(`<img src="https://media.test/${LOGO}"`);
      expect(await send(`https://media.test/${LOGO}`)).toContain(`<img src="https://media.test/${LOGO}"`);
    } finally {
      vi.unstubAllEnvs();
    }
    // Without a public domain: the app's own media route, as an absolute URL.
    expect(await send(LOGO)).toContain(`<img src="https://app.test/api/media/${LOGO}"`);

    // Older data-URL logos (email clients don't show them) and private objects stay out.
    for (const logoUrl of ["data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ", `private/workspaces/${WS}/deliveries/${DEL}/cover/c/1-x.jpg`]) {
      const html = await send(logoUrl);
      expect(html).not.toContain("<img");
      expect(html).not.toContain("base64");
    }
  });

  it("says a passcode is needed without ever putting the passcode in the email", async () => {
    const { service, sent } = build({ passcode: true });
    await service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test" });
    expect(sent[0].text).toContain("This page needs a passcode.");
    expect(sent[0].html).not.toContain(PASSCODE_HASH);
    expect(sent[0].text).not.toContain(PASSCODE_HASH);
  });
});

describe("the studio's approval alert (library 27)", () => {
  it("sends one email to each recipient, greeted by first name, from Pedro", async () => {
    const { service, sent } = build();
    await service.notifyCutApproved({
      deliveryId: DEL,
      approvedByName: "Lost in Tokyo Group",
      recipients: [
        { userId: "u1", email: "nolan@studio.test", firstName: "Christopher" },
        { userId: "u2", email: "admin@studio.test", firstName: null },
      ],
      versionNumber: 3,
      origin: "https://app.test",
    });

    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      to: "nolan@studio.test",
      fromName: "Pedro from CineSpace",
      subject: "Lost in Tokyo Group approved Omakase Counter Launch Film",
    });
    expect(sent[0].text).toContain("Hi Christopher,");
    expect(sent[1].text).toContain("Hi there,");
    expect(sent[0].text).toContain("version 3 of Omakase Counter Launch Film");
    expect(sent[0].text).toContain("https://app.test/syncopy/deliveries/" + DEL);
  });
});

describe("the client's own emails (library 31, 32, 33)", () => {
  it("confirms an approval to the client, with the owner as reply-to", async () => {
    const { service, sent } = build();
    const outcome = await service.notifyClientOfApproval({ deliveryId: DEL, versionNumber: 2, origin: "https://app.test" });

    expect(outcome.sent).toBe(true);
    expect(sent[0]).toMatchObject({
      to: "client@studio.test",
      subject: "You approved Omakase Counter Launch Film",
      replyTo: `${OWNER}@studio.test`,
      fromName: "Syncopy Films via CineSpace",
    });
    expect(sent[0].text).toContain("This confirms you approved version 2 of Omakase Counter Launch Film");
  });

  it("sends a studio reply to the client who commented", async () => {
    const { service, sent } = build();
    const outcome = await service.notifyClientOfReply({ deliveryId: DEL, replyPreview: "Trim the intro\nplease" });

    expect(outcome.sent).toBe(true);
    expect(sent[0].subject).toBe("Syncopy Films replied to your comment");
    expect(sent[0].text).toContain('"Trim the intro please"');
  });

  it("sends nothing when the client has no email address", async () => {
    const { service, sent } = build({ clientEmail: null });
    const outcome = await service.notifyClientOfReply({ deliveryId: DEL, replyPreview: "Hi" });

    expect(outcome).toEqual({ sent: false, reason: "The client has no email address on file." });
    expect(sent).toHaveLength(0);
  });

  it("announces a new version only to a client who already has the link", async () => {
    const { service, sent, notificationRepo } = build();

    const before = await service.notifyClientOfNewVersion({ deliveryId: DEL, versionNumber: 2 });
    expect(before).toEqual({ sent: false, reason: "The client hasn't been sent the link by email yet." });
    expect(sent).toHaveLength(0);

    notificationRepo.hasSentEmailForDelivery.mockResolvedValueOnce(true);
    const after = await service.notifyClientOfNewVersion({ deliveryId: DEL, versionNumber: 2 });
    expect(after.sent).toBe(true);
    expect(sent[0].subject).toBe("Version 2 of Omakase Counter Launch Film is ready");
    expect(notificationRepo.hasSentEmailForDelivery).toHaveBeenCalledWith(DEL, "client@studio.test");
  });
});

describe("the second-client-link email (library 14)", () => {
  it("says the links are in use and prices the 16mm plan from the plan table", async () => {
    const { service, sent } = build();
    const outcome = await service.notifyFilmmakerOfDeliveryLimit({
      workspaceId: WS,
      recipientEmail: "owner@studio.test",
      firstName: "Aymen",
      origin: "https://app.test",
    });

    expect(outcome.sent).toBe(true);
    expect(sent[0]).toMatchObject({ to: "owner@studio.test", subject: "Need more client links?", fromName: "Pedro from CineSpace" });
    expect(sent[0].text).toContain("Hi Aymen,");
    expect(sent[0].text).toContain("both are in use.");
    expect(sent[0].text).toContain("16mm gives you unlimited client links for $12 a month");
    expect(sent[0].text).toContain("https://app.test/syncopy/subscription");
  });
});

describe("the team invite (library 29)", () => {
  it("names the inviter and the studio, and carries the join link", async () => {
    const { service, sent } = build();
    await service.sendMemberInvitationEmail({
      workspaceId: WS,
      recipientEmail: "editor@studio.test",
      inviterName: "Christopher Nolan",
      inviteToken: "token-1",
      role: "editor",
      origin: "https://app.test",
    });

    expect(sent[0].subject).toBe("Christopher Nolan invited you to Syncopy Films on CineSpace");
    expect(sent[0].text).toContain("https://app.test/invite/token-1");
    expect(sent[0].text).toContain("The invite works for 7 days.");
  });
});

describe("the studio's comment email (library 26)", () => {
  const TWO = [
    { userId: "u1", email: "nolan@studio.test", firstName: "Christopher" },
    { userId: "u2", email: "admin@studio.test", firstName: null },
  ];

  it("sends one email per recipient, from Pedro, with the count and the latest comment", async () => {
    const { service, sent } = build();
    const outcomes = await service.sendClientCommentsEmail({
      deliveryId: DEL,
      recipients: TWO,
      clientName: "Lost in Tokyo Group",
      commentCount: 3,
      preview: "Trim the intro\nplease",
      versionNumber: 2,
      origin: "https://app.test",
    });

    expect(outcomes).toEqual([{ sent: true }, { sent: true }]);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toMatchObject({
      to: "nolan@studio.test",
      fromName: "Pedro from CineSpace",
      subject: "Lost in Tokyo Group commented on Omakase Counter Launch Film",
    });
    expect(sent[0].text).toContain("Hi Christopher,");
    expect(sent[0].text).toContain("Lost in Tokyo Group left 3 comment(s) on Omakase Counter Launch Film, version 2:");
    expect(sent[0].text).toContain('"Trim the intro please"');
    expect(sent[0].text).toContain("https://app.test/syncopy/deliveries/" + DEL);
    expect(sent[1].text).toContain("Hi there,");
  });

  it("reports a recipient whose email failed, without stopping the others", async () => {
    const { service, emailProvider } = build();
    emailProvider.sendEmail.mockResolvedValueOnce({ success: false, error: "Mailbox full" });

    const outcomes = await service.sendClientCommentsEmail({
      deliveryId: DEL,
      recipients: TWO,
      clientName: "Lost in Tokyo Group",
      commentCount: 1,
      preview: "Hi",
      versionNumber: 1,
    });

    expect(outcomes[0]).toEqual({ sent: false, error: "Mailbox full" });
    expect(outcomes[1].sent).toBe(true);
  });
});

describe("short links in client emails", () => {
  async function withShortLinks(run: () => Promise<void>) {
    const saved = process.env.NEXT_PUBLIC_SHORT_LINKS;
    process.env.NEXT_PUBLIC_SHORT_LINKS = "on";
    try {
      await run();
    } finally {
      if (saved === undefined) delete process.env.NEXT_PUBLIC_SHORT_LINKS;
      else process.env.NEXT_PUBLIC_SHORT_LINKS = saved;
    }
  }

  it("carry the main link's short URL once short links are on", () =>
    withShortLinks(async () => {
      const { service, sent } = build();
      await service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test", origin: "https://app.test" });
      await service.notifyClientOfApproval({ deliveryId: DEL, versionNumber: 2, origin: "https://app.test" });
      for (const email of sent) {
        expect(email.html).toContain("https://app.test/r/Xk7pQ2mA9d");
        expect(email.html).not.toContain("/deliver/");
      }
      expect(sent).toHaveLength(2);
    }));

  it("carry a chosen link with its own code, never the main link's", () =>
    withShortLinks(async () => {
      const { service, sent } = build();
      const send = (link: { token: string; shortCode: string | null }) =>
        service.sendDeliveryEmail({
          deliveryId: DEL,
          recipientEmail: "client@studio.test",
          origin: "https://app.test",
          link: { ...link, hasPasscode: false },
        });
      await send({ token: "agency-1", shortCode: "Hn4tR8wZ2c" });
      await send({ token: "agency-2", shortCode: null });
      expect(sent[0].html).toContain("https://app.test/r/Hn4tR8wZ2c");
      expect(sent[1].html).toContain("https://app.test/deliver/agency-2");
      expect(sent[1].html).not.toContain("Xk7pQ2mA9d");
    }));

  it("keep the long link when the code can't be read, or short links are off", async () => {
    await withShortLinks(async () => {
      const failing = build({
        primaryShortCode: async () => {
          throw new Error("column share_links.short_code does not exist");
        },
      });
      await failing.service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test", origin: "https://app.test" });
      expect(failing.sent[0].html).toContain("https://app.test/deliver/share-1");
    });

    const off = build();
    await off.service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test", origin: "https://app.test" });
    expect(off.sent[0].html).toContain("https://app.test/deliver/share-1");
  });
});

describe("links in emails", () => {
  it("are only made on the app's own address: in production without it, nothing is sent", async () => {
    const saved = { nodeEnv: process.env.NODE_ENV, appUrl: process.env.NEXT_PUBLIC_APP_URL };
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    // What production gets when NEXT_PUBLIC_APP_URL isn't set (lib/env.ts defaults to localhost).
    process.env.NEXT_PUBLIC_APP_URL = "http://localhost:3000";
    try {
      const { service, sent } = build();
      await expect(service.sendDeliveryEmail({ deliveryId: DEL, recipientEmail: "client@studio.test" })).rejects.toThrow(
        "NEXT_PUBLIC_APP_URL"
      );
      await expect(service.notifyClientOfApproval({ deliveryId: DEL, versionNumber: 2 })).rejects.toThrow(
        "NEXT_PUBLIC_APP_URL"
      );
      expect(sent).toEqual([]);
    } finally {
      (process.env as Record<string, string | undefined>).NODE_ENV = saved.nodeEnv;
      if (saved.appUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
      else process.env.NEXT_PUBLIC_APP_URL = saved.appUrl;
    }
  });
});
