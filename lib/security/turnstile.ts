import { configuredAppOrigin } from "@/lib/app-origin";
import { createScopedLogger } from "@/lib/logger";
import { isProductionRuntime } from "@/lib/runtime";

const log = createScopedLogger({ module: "turnstile" });

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Shown when a form's bot check fails or is missing. */
export const CAPTCHA_FAILED_MESSAGE = "Please complete the security check and try again.";

/**
 * Checks a Cloudflare Turnstile token from one of our own forms (waitlist, contact, inquiries,
 * partnerships). Sign-in, sign-up and reset tokens go to Supabase Auth instead, which checks them
 * itself. A token works only once, so never check one here that Supabase will also check.
 *
 * Without TURNSTILE_SECRET_KEY, every request passes (development). Once the key is set, a
 * missing token fails, and so does Cloudflare being unreachable.
 *
 * With `opts.action`, the token must have been solved by a widget with that same action, so a token
 * from another form is refused. On Vercel production the token's hostname must also be the app's
 * (Preview hosts vary, so they only check `success` and `action`).
 */
export async function verifyTurnstileToken(
  token: string | null | undefined,
  ip?: string,
  opts?: { action?: string }
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    if (isProductionRuntime()) {
      log.error("TURNSTILE_SECRET_KEY is not configured in production; refusing verification");
      return false;
    }
    return true;
  }
  if (!token) return false;

  try {
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== "127.0.0.1") body.set("remoteip", ip);
    const res = await fetch(SITEVERIFY_URL, { method: "POST", body, signal: AbortSignal.timeout(5000) });
    const outcome = (await res.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
      "error-codes"?: string[];
    };
    if (outcome.success !== true) {
      log.info({ errorCodes: outcome["error-codes"] }, "Turnstile refused a token");
      return false;
    }
    if (opts?.action && outcome.action !== opts.action) {
      log.info({ expected: opts.action, got: outcome.action }, "Turnstile token came from another form");
      return false;
    }
    if (process.env.VERCEL_ENV === "production") {
      const origin = configuredAppOrigin();
      const expected = origin ? new URL(origin).hostname : null;
      if (expected && outcome.hostname !== expected) {
        log.info({ expected, got: outcome.hostname }, "Turnstile token came from another host");
        return false;
      }
    }
    return true;
  } catch (err) {
    log.warn({ err }, "Turnstile verification failed");
    return false;
  }
}
