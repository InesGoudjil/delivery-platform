"use server";

import { createHash } from "crypto";
import { headers } from "next/headers";
import { after } from "next/server";
import { getServerAdminServices, getServerServices } from "@/core/server";
import { WaitlistInputError } from "@/core/services/waitlist.service";
import { captchaTokenFrom, rateLimitRefusal } from "@/lib/auth/form-helpers";
import { configuredAppOrigin } from "@/lib/app-origin";
import { createScopedLogger } from "@/lib/logger";
import { sendServerEvent } from "@/lib/meta";
import { captureWaitlistConfirmed, captureWaitlistLead, flushServerEvents } from "@/lib/posthog";
import { CAPTCHA_FAILED_MESSAGE, verifyTurnstileToken } from "@/lib/security/turnstile";
import { defaultSiteSetting } from "@/lib/site-settings";
import { rateLimitIpKey } from "@/lib/security/client-ip";
import { getClientIp, RATELIMIT_POLICIES } from "@/lib/upstash";
import { checkStatusSchema, joinWaitlistSchema } from "@/lib/validations/waitlist";

const log = createScopedLogger({ action: "waitlist" });

export interface WaitlistActionState {
  success: boolean;
  error?: string;
  /** The same for a repeat, so it says nothing about whether the address was already there. */
  eventId?: string;
}

const FAILED = "Something went wrong. Please try again in a minute.";

/** Meta counts a Lead once per id, so someone joining twice is counted once. */
function leadEventId(email: string): string {
  return `lead_${createHash("sha256").update(`waitlist:${email.toLowerCase()}`).digest("hex").slice(0, 32)}`;
}

/** What the per-address limits count: a hash, so the address itself never sits in Redis. */
function emailLimitKey(email: string): string {
  return createHash("sha256").update(email.toLowerCase().trim()).digest("hex");
}

async function waitlistSettings() {
  try {
    const services = await getServerServices();
    return await services.siteSettings.get("waitlist");
  } catch (err) {
    log.warn({ err }, "Could not read the waitlist settings; using the defaults");
    return defaultSiteSetting("waitlist");
  }
}

/** Sends what was queued once the response is out. The scheduled route sends it otherwise. */
function flushAfterResponse() {
  const origin = configuredAppOrigin();
  if (!origin) return;
  after(async () => {
    try {
      const services = await getServerAdminServices();
      await services.waitlistEmail.flush(origin, 5);
    } catch (err) {
      log.error({ err }, "Could not send the waitlist emails; they stay queued");
    }
  });
}

/**
 * Joins the waitlist. Someone already on it gets exactly the same answer: their place and referral
 * link only ever go to their inbox.
 */
export async function joinWaitlistAction(formData: FormData): Promise<WaitlistActionState> {
  const field = (name: string) => String(formData.get(name) ?? "").trim() || undefined;
  const rawReferral = field("referralCode");
  const cleanReferral = rawReferral && /^[a-zA-Z0-9]{1,32}$/.test(rawReferral) ? rawReferral : undefined;
  const parsed = joinWaitlistSchema.safeParse({
    email: field("email") ?? "",
    name: field("name"),
    role: field("role"),
    referralCode: cleanReferral,
  });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form." };
  const { email, name, role, referralCode } = parsed.data;

  // Honeypot: people don't see this field. Bots get the same answer, and nothing happens.
  if (field("hp_field")) return { success: true, eventId: leadEventId(email) };

  const ip = await getClientIp();
  const limited =
    (await rateLimitRefusal(RATELIMIT_POLICIES.waitlistJoin, [rateLimitIpKey(ip)])) ??
    (await rateLimitRefusal(RATELIMIT_POLICIES.waitlistJoinEmail, [emailLimitKey(email)]));
  if (limited) return { success: false, error: limited };
  if (!(await verifyTurnstileToken(captchaTokenFrom(formData), ip, { action: "waitlist" }))) {
    return { success: false, error: CAPTCHA_FAILED_MESSAGE };
  }

  const settings = await waitlistSettings();
  if (!settings.joinsOpen) return { success: false, error: "The waitlist is closed to new people right now." };

  try {
    const services = await getServerServices();
    const { entryId, created, emailQueued } = await services.waitlist.join({
      email,
      name,
      role,
      referralCode,
      referralPoints: settings.referralsEnabled ? settings.referralPoints : 0,
    });
    if (emailQueued) flushAfterResponse();

    const eventId = leadEventId(email);
    if (created) {
      const headerList = await headers();
      after(async () => {
        try {
          captureWaitlistLead({ entryId, role, referralCode, status: "pending" });
          await sendServerEvent({
            eventName: "Lead",
            eventId,
            eventSourceUrl: headerList.get("referer") || undefined,
            actionSource: "website",
            userData: { email },
            customData: { content_name: "waitlist", content_category: "waitlist", status: "pending" },
            clientIp: ip,
            userAgent: headerList.get("user-agent") || undefined,
          });
        } catch (err) {
          log.warn({ err }, "Could not record the lead");
        } finally {
          await flushServerEvents();
        }
      });
    }
    return { success: true, eventId };
  } catch (err) {
    if (err instanceof WaitlistInputError) return { success: false, error: err.message };
    log.error({ err }, "Could not join the waitlist");
    return { success: false, error: FAILED };
  }
}

/** Emails someone their place in the queue. The answer is the same whether they're on it or not. */
export async function checkWaitlistStatusAction(formData: FormData): Promise<WaitlistActionState> {
  const parsed = checkStatusSchema.safeParse({ email: String(formData.get("email") ?? "") });
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Check the form." };

  const ip = await getClientIp();
  const limited =
    (await rateLimitRefusal(RATELIMIT_POLICIES.waitlistStatus, [rateLimitIpKey(ip)])) ??
    (await rateLimitRefusal(RATELIMIT_POLICIES.waitlistStatusEmail, [emailLimitKey(parsed.data.email)]));
  if (limited) return { success: false, error: limited };
  if (!(await verifyTurnstileToken(captchaTokenFrom(formData), ip, { action: "waitlist-status" }))) {
    return { success: false, error: CAPTCHA_FAILED_MESSAGE };
  }

  try {
    const services = await getServerServices();
    if (await services.waitlist.queueStatusEmail(parsed.data.email)) flushAfterResponse();
    return { success: true };
  } catch (err) {
    log.error({ err }, "Could not check the waitlist status");
    return { success: false, error: FAILED };
  }
}

/** The button on /waitlist/unsubscribe. The token in the email is the credential. */
export async function unsubscribeWaitlistAction(token: string): Promise<WaitlistActionState> {
  const limited = await rateLimitRefusal(RATELIMIT_POLICIES.waitlistStatus, ["unsubscribe", await getClientIp()]);
  if (limited) return { success: false, error: limited };
  try {
    const services = await getServerServices();
    const found = await services.waitlist.unsubscribe(String(token));
    return found ? { success: true } : { success: false, error: "This unsubscribe link isn't valid." };
  } catch (err) {
    log.error({ err }, "Could not unsubscribe");
    return { success: false, error: FAILED };
  }
}

export interface WaitlistConfirmState {
  success: boolean;
  error?: string;
  /** Place in the queue; null when they aren't pending any more. */
  position?: number | null;
  /** Their link to share; null while referrals are off. */
  referralLink?: string | null;
}

const CONFIRM_TOKEN = /^[0-9a-f]{64}$/;

/** The button on /waitlist/confirm. The token in the email is the credential. */
export async function confirmWaitlistAction(token: string): Promise<WaitlistConfirmState> {
  const invalid = "This confirmation link isn't valid. Join the waitlist again and we'll send a new one.";
  const value = String(token ?? "").trim();
  if (!CONFIRM_TOKEN.test(value)) return { success: false, error: invalid };

  const limited = await rateLimitRefusal(RATELIMIT_POLICIES.waitlistConfirm, [rateLimitIpKey(await getClientIp())]);
  if (limited) return { success: false, error: limited };

  try {
    const services = await getServerServices();
    const confirmation = await services.waitlist.confirm(value);
    if (!confirmation) return { success: false, error: invalid };

    if (!confirmation.alreadyConfirmed) {
      after(async () => {
        try {
          captureWaitlistConfirmed({ entryId: confirmation.entryId });
        } catch (err) {
          log.warn({ err }, "Could not record the confirmation");
        } finally {
          await flushServerEvents();
        }
      });
    }

    const settings = await waitlistSettings();
    const origin = configuredAppOrigin();
    return {
      success: true,
      position: confirmation.position,
      referralLink:
        settings.referralsEnabled && origin ? `${origin}/waitlist?ref=${confirmation.referralCode}` : null,
    };
  } catch (err) {
    log.error({ err }, "Could not confirm the waitlist spot");
    return { success: false, error: FAILED };
  }
}
