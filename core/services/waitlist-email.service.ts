import crypto from "crypto";
import type { IWaitlistRepository, WaitlistLinkRollback } from "@/core/repositories/waitlist.repository";
import type { IEmailProvider } from "@/core/providers/email";
import type { WaitlistDueMessage } from "@/core/entities/waitlist";
import { renderLibraryEmail, type RenderedEmail } from "@/core/notifications/render-email";
import { wrapEmailTemplate } from "@/core/providers/email/templates";
import { env } from "@/lib/env";
import { createScopedLogger } from "@/lib/logger";
import { escapeHtml, oneLine } from "@/lib/security/html";
import { defaultSiteSetting, type SiteSettingValue } from "@/lib/site-settings";
import type { SiteSettingsService } from "./site-settings.service";
import { hashInviteToken } from "./waitlist.service";

const log = createScopedLogger({ service: "WaitlistEmailService" });

const SENDER = "Pedro from CineSpace";
/** Sends that fail in a row usually mean the provider is down: the rest wait for the next run. */
const MAX_FAILURES_IN_A_ROW = 3;

export interface WaitlistFlushResult {
  sent: number;
  failed: number;
}

/** "Ann" from "Ann Lee", or "there" ("Hi there,"). */
export function firstName(name: string | null | undefined): string {
  const word = oneLine(name ?? "", 60).split(" ")[0] ?? "";
  if (!word || /:\/\/|www\.|@|\b[a-z0-9-]+\.[a-z]{2,}\b/i.test(word)) return "there";
  return word;
}

export const BROADCAST_PLACEHOLDERS = ["first_name", "signup_link"] as const;

/** Placeholders a broadcast uses that don't exist, so a typo never reaches an inbox. */
export function unknownPlaceholders(text: string): string[] {
  const known = new Set<string>(BROADCAST_PLACEHOLDERS);
  return [...text.matchAll(/\{\{\s*([^{}]*?)\s*\}\}/g)].map((match) => match[1]).filter((name) => !known.has(name));
}

/** A broadcast: plain text in, the CineSpace layout out. Web addresses become links. */
export function renderBroadcast(
  subject: string,
  body: string,
  values: { first_name: string; signup_link: string },
  unsubscribeUrl: string
): RenderedEmail {
  const placeholder = /\{\{\s*(first_name|signup_link)\s*\}\}/g;
  const title = oneLine(
    subject.replace(placeholder, (_match, name: keyof typeof values) => values[name]),
    150
  );
  const text = body
    .replace(/\r\n/g, "\n")
    .replace(placeholder, (_match, name: keyof typeof values) => values[name])
    .trim();
  // Only the author's own addresses become links. signup_link is ours, so it is linked on purpose;
  // first_name (typed by the visitor) is escaped text that never becomes a link.
  const link = (escaped: string) =>
    escaped.replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}" style="color:#f5551d;">${url}</a>`);
  const signupLink = `<a href="${escapeHtml(values.signup_link)}" style="color:#f5551d;">${escapeHtml(values.signup_link)}</a>`;
  // Split on the placeholders so the author's pieces are linked and the values never are.
  const render = (paragraph: string) =>
    paragraph
      .split(/(\{\{\s*(?:first_name|signup_link)\s*\}\})/)
      .map((piece) => {
        const name = piece.match(/^\{\{\s*(first_name|signup_link)\s*\}\}$/)?.[1];
        if (name === "signup_link") return signupLink;
        if (name === "first_name") return escapeHtml(values.first_name);
        return link(escapeHtml(piece));
      })
      .join("")
      .replace(/\n/g, "<br/>");
  const contentHtml = body
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => `<p style="margin:0 0 16px;">${render(paragraph)}</p>`)
    .join("");
  return withUnsubscribe(
    {
      subject: title,
      html: wrapEmailTemplate({ title, previewText: "", brandName: "CineSpace", contentHtml, footerText: "CineSpace" }),
      text,
    },
    unsubscribeUrl
  );
}

/** Adds the unsubscribe line to the end of an email. */
export function withUnsubscribe(email: RenderedEmail, url: string): RenderedEmail {
  const line = `<p style="margin:24px 0;text-align:center;font-family:Arial,sans-serif;font-size:12px;color:#71717a;">You get this because you joined the CineSpace waitlist. <a href="${escapeHtml(url)}" style="color:#71717a;">Unsubscribe</a></p>`;
  const end = email.html.lastIndexOf("</body>");
  return {
    ...email,
    html: end < 0 ? email.html + line : email.html.slice(0, end) + line + email.html.slice(end),
    text: `${email.text}\n\nYou get this because you joined the CineSpace waitlist. Unsubscribe: ${url}`,
  };
}

/**
 * Sends the waitlist's outbox (waitlist_messages). Called right after a request queued something,
 * and by the scheduled notifications route, which also retries. A message is handed over to one
 * run only. The link in an invite is made here, so only its hash is ever stored.
 */
export class WaitlistEmailService {
  constructor(
    private readonly repo: IWaitlistRepository,
    private readonly emailProvider: Pick<IEmailProvider, "sendEmail">,
    private readonly siteSettings: Pick<SiteSettingsService, "get">
  ) {}

  /** Queues the reminders that are due, then sends. For the scheduled route. */
  async runScheduled(origin: string): Promise<WaitlistFlushResult & { reminders: number }> {
    const settings = await this.settings();
    const reminders = await this.repo.queueReminders(settings.reminderDays);
    return { reminders, ...(await this.flush(origin, 50)) };
  }

  async flush(origin: string, limit = 25): Promise<WaitlistFlushResult> {
    const result: WaitlistFlushResult = { sent: 0, failed: 0 };
    const settings = await this.settings();
    let failuresInARow = 0;

    for (const message of await this.repo.claimDueMessages(limit)) {
      // Provider looks down: put untried messages back without burning retry attempts.
      if (failuresInARow >= MAX_FAILURES_IN_A_ROW) {
        await this.repo.releaseMessage(message);
        continue;
      }
      let error: string | null = null;
      try {
        error = await this.send(message, origin.replace(/\/+$/, ""), settings);
      } catch (err) {
        error = err instanceof Error ? err.message : String(err);
      }
      await this.repo.finishMessage(message, error);
      if (error === null) {
        result.sent++;
        failuresInARow = 0;
      } else {
        result.failed++;
        failuresInARow++;
        log.error({ messageId: message.id, kind: message.kind, attempt: message.attempts, error }, "A waitlist email failed");
      }
    }
    return result;
  }

  /** A broadcast to one address, to look at before sending it to everyone. */
  async sendTest(to: string, subject: string, body: string, origin: string): Promise<string | null> {
    const email = renderBroadcast(
      subject,
      body,
      { first_name: "there", signup_link: `${origin}/signup` },
      `${origin}/waitlist/unsubscribe`
    );
    const sent = await this.emailProvider.sendEmail({
      to,
      ...email,
      subject: `[Test] ${email.subject}`,
      fromName: SENDER,
      replyTo: env.EMAIL_REPLY_TO || undefined,
    });
    return sent.success ? null : sent.error || "The email couldn't be sent.";
  }

  /** Null on success, otherwise why it failed. */
  private async send(
    message: WaitlistDueMessage,
    origin: string,
    settings: SiteSettingValue<"waitlist">
  ): Promise<string | null> {
    const unsubscribeUrl = `${origin}/waitlist/unsubscribe?t=${message.unsubscribeToken}`;
    const prepared = await this.render(message, origin, settings, unsubscribeUrl);
    if (!prepared) return null; // Not invited any more: nothing to send.

    const marketing = message.kind === "reminder" || message.kind === "broadcast";
    let sent: { success: boolean; error?: string };
    try {
      sent = await this.emailProvider.sendEmail({
        to: message.email,
        ...prepared.email,
        fromName: SENDER,
        replyTo: env.EMAIL_REPLY_TO || undefined,
        headers: marketing
          ? {
              "List-Unsubscribe": `<${origin}/api/waitlist/unsubscribe?t=${message.unsubscribeToken}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            }
          : undefined,
      });
    } catch (err) {
      if (prepared.rollback) await this.rollbackLink(prepared.rollback);
      throw err;
    }
    if (!sent.success) {
      if (prepared.rollback) await this.rollbackLink(prepared.rollback);
      return sent.error || "The email couldn't be sent.";
    }
    return null;
  }

  private async rollbackLink(rollback: WaitlistLinkRollback): Promise<void> {
    try {
      await this.repo.restoreLink(rollback);
    } catch (err) {
      log.warn({ err, entryId: rollback.entryId }, "Could not restore the previous waitlist invite link");
    }
  }

  private async render(
    message: WaitlistDueMessage,
    origin: string,
    settings: SiteSettingValue<"waitlist">,
    unsubscribeUrl: string
  ): Promise<{ email: RenderedEmail; rollback?: WaitlistLinkRollback } | null> {
    const layout = { kind: "cinespace" } as const;
    const first_name = firstName(message.name);

    if (message.kind === "broadcast") {
      return {
        email: renderBroadcast(
          message.subject ?? "",
          message.body ?? "",
          { first_name, signup_link: `${origin}/signup` },
          unsubscribeUrl
        ),
      };
    }

    if (message.kind === "confirmation") {
      if (!message.confirmedAt) {
        // Not proven to be theirs yet: only the confirmation link. No place, no referral link.
        const token = crypto.randomBytes(32).toString("hex");
        if (!(await this.repo.setConfirmToken(message.entryId, hashInviteToken(token)))) return null;
        return {
          email: withUnsubscribe(
            renderLibraryEmail(
              "waitlist-confirmation",
              { first_name, confirm_link: `${origin}/waitlist/confirm?token=${token}` },
              layout
            ),
            unsubscribeUrl
          ),
        };
      }
      const pending = message.status === "pending";
      return {
        email: withUnsubscribe(
          renderLibraryEmail(
            "waitlist-confirmation",
            {
              first_name,
              position: pending ? message.position : null,
              referral_link:
                pending && settings.referralsEnabled ? `${origin}/waitlist?ref=${message.referralCode}` : null,
              invited: message.status === "invited" ? "yes" : null,
              registered: message.status === "registered" ? "yes" : null,
            },
            layout
          ),
          unsubscribeUrl
        ),
      };
    }

    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = hashInviteToken(token);
    const isReminder = message.kind === "reminder";
    const snapshot = await this.repo.replaceLink(message.entryId, tokenHash, settings.inviteDays, isReminder);
    if (!snapshot) return null;
    const rollback: WaitlistLinkRollback = {
      entryId: message.entryId,
      expectedHash: tokenHash,
      reminder: isReminder,
      prevInviteTokenHash: snapshot.prevInviteTokenHash,
      prevReminderTokenHash: snapshot.prevReminderTokenHash,
      prevInviteExpiresAt: snapshot.prevInviteExpiresAt,
    };
    const invite_link = `${origin}/invite/${token}`;
    if (!isReminder) {
      return {
        email: renderLibraryEmail("waitlist-invite", { first_name, invite_link, invite_days: settings.inviteDays }, layout),
        rollback,
      };
    }
    const expires_on = new Date(snapshot.expiresAt).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    });
    return {
      email: withUnsubscribe(renderLibraryEmail("waitlist-reminder", { first_name, invite_link, expires_on }, layout), unsubscribeUrl),
      rollback,
    };
  }

  private async settings(): Promise<SiteSettingValue<"waitlist">> {
    return this.siteSettings.get("waitlist").catch((err: unknown) => {
      log.warn({ err }, "Could not read the waitlist settings; using the defaults");
      return defaultSiteSetting("waitlist");
    });
  }
}
