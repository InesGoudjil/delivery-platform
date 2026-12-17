import crypto from "crypto";
import type { IWaitlistRepository } from "@/core/repositories/waitlist.repository";
import { WaitlistBusyError, type WaitlistConfirmation, type WaitlistInviteCheck } from "@/core/entities/waitlist";

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "10minutemail.com",
  "throwawaymail.com",
  "sharklasers.com",
  "getairmail.com",
  "dispostable.com",
  "yopmail.com",
  "trashmail.com",
]);

/** Its message can be shown to the visitor. */
export class WaitlistInputError extends Error {}

/** What a visitor is told when too many people joined this hour. It says nothing about the cap. */
export const WAITLIST_TRY_AGAIN_MESSAGE = "Something went wrong. Please try again in a minute.";

export function hashInviteToken(token: string): string {
  return crypto.createHash("sha256").update(token.trim()).digest("hex");
}

export interface JoinWaitlistInput {
  email: string;
  name?: string | null;
  referralCode?: string | null;
  role?: string | null;
  /** 0 when the referral program is off. */
  referralPoints: number;
}

/** The waitlist's queue and invites. Its emails are sent by WaitlistEmailService. */
export class WaitlistService {
  constructor(private readonly waitlistRepo: IWaitlistRepository) {}

  /**
   * Adds someone and queues their confirmation. Someone already on the list gets the confirmation
   * again, at most once a day. Callers must answer both cases the same way.
   */
  async join(input: JoinWaitlistInput): Promise<{ entryId: string; created: boolean; emailQueued: boolean }> {
    const email = input.email.toLowerCase().trim();
    if (DISPOSABLE_DOMAINS.has(email.split("@")[1] ?? "")) {
      throw new WaitlistInputError("Temporary or disposable email addresses are not permitted.");
    }
    let joined: { entryId: string; created: boolean };
    try {
      joined = await this.waitlistRepo.join(
        {
          email,
          name: input.name,
          role: input.role,
          referralCode: input.referralPoints > 0 ? input.referralCode : null,
        },
        input.referralPoints
      );
    } catch (err) {
      if (err instanceof WaitlistBusyError) throw new WaitlistInputError(WAITLIST_TRY_AGAIN_MESSAGE);
      throw err;
    }
    // No consent and no referral credit yet: the emailed link confirms both.
    return { ...joined, emailQueued: await this.waitlistRepo.queueConfirmation(email) };
  }

  /** Emails someone their place. False when they aren't on the list or got it today already. */
  async queueStatusEmail(email: string): Promise<boolean> {
    return this.waitlistRepo.queueConfirmation(email.toLowerCase().trim());
  }

  /** A token for the confirmation link: the hash is stored, the token goes in the email. Null when nothing is left to confirm. */
  async issueConfirmToken(entryId: string): Promise<string | null> {
    const token = crypto.randomBytes(32).toString("hex");
    return (await this.waitlistRepo.setConfirmToken(entryId, hashInviteToken(token))) ? token : null;
  }

  /** What the confirmation link opens. Null for a link that isn't valid. Opening it again is harmless. */
  async confirm(token: string): Promise<WaitlistConfirmation | null> {
    return this.waitlistRepo.confirm(hashInviteToken(token));
  }

  /** Retention: old unconfirmed sign-ups, IP addresses and messages. For the scheduled route. */
  async purge(): Promise<{ entriesDeleted: number; piiCleared: number; messagesDeleted: number }> {
    return this.waitlistRepo.purge();
  }

  /** What an invite link's token opens. */
  async checkInvite(token: string): Promise<WaitlistInviteCheck> {
    const entry = await this.waitlistRepo.findByInviteTokenHash(hashInviteToken(token));
    if (!entry) return { state: "unknown" };
    if (entry.status === "registered") return { state: "used" };
    if (entry.status !== "invited") return { state: "unknown" };
    const expiresAt = entry.inviteExpiresAt ? Date.parse(entry.inviteExpiresAt) : 0;
    return expiresAt > Date.now() ? { state: "valid", entry } : { state: "expired" };
  }

  /** Uses an invite, for the address it was sent to. False when it's not theirs, expired or used. */
  async claimInvite(token: string, user: { id: string; email?: string | null }): Promise<boolean> {
    if (!user.email) return false;
    return this.waitlistRepo.claim(hashInviteToken(token), user.email, user.id);
  }

  /** Takes someone who got an account another way off the queue. The address must be confirmed. */
  async markRegistered(user: { id: string; email?: string | null }): Promise<boolean> {
    if (!user.email) return false;
    return this.waitlistRepo.markRegistered(user.email, user.id);
  }

  /** Lets an admin make an account for this address while sign-up is closed. */
  async allowSignup(email: string): Promise<void> {
    await this.waitlistRepo.allowSignup(email);
  }

  async unsubscribe(token: string): Promise<boolean> {
    return this.waitlistRepo.unsubscribe(token);
  }

  /** A link an admin sends another way (WhatsApp, say). Links emailed before stop working. */
  async issueLink(entryId: string, days: number): Promise<{ token: string; expiresAt: string } | null> {
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = await this.waitlistRepo.setLink(entryId, hashInviteToken(token), days, false);
    return expiresAt ? { token, expiresAt } : null;
  }

  /** How many people joined, for the public counter. */
  async publicCount(): Promise<number> {
    return (await this.waitlistRepo.getMetrics()).total;
  }

  /** The queue, invites and broadcasts, for the admin panel's audited actions. */
  get admin(): IWaitlistRepository {
    return this.waitlistRepo;
  }
}
