import { getServerAdminServices } from "@/core/server";
import { isInvitationExpired } from "@/core/services/member.service";
import { createScopedLogger } from "@/lib/logger";
import { getWaitlistMode } from "@/lib/middleware/waitlist-mode";

const log = createScopedLogger({ module: "signup-gate" });

export const SIGNUP_CLOSED_MESSAGE =
  "Sign-up is by invitation for now. Use the link in your invite, or join the waitlist at /waitlist.";
export const SIGNUP_WRONG_EMAIL_MESSAGE = "This invite is for another email address. Sign up with the address it was sent to.";

export type SignupGate = { allowed: true; message?: undefined } | { allowed: false; message: string };

/**
 * Whether someone may make an account. While waitlist mode is on they need a live waitlist invite or
 * workspace invitation. The page checks it without an address; the action checks it with one.
 *
 * Google sign-up and direct calls to Supabase don't pass here: the database's sign-up hook
 * (waitlist_before_user_created) is what stops those.
 */
export async function checkSignupGate(input: {
  waitlistToken?: string | null;
  /** The page to return to: /invite/<token> for a workspace invitation. */
  returnTo?: string | null;
  email?: string | null;
}): Promise<SignupGate> {
  if (!(await getWaitlistMode()).on) return { allowed: true };

  const email = input.email?.trim().toLowerCase();
  const closed: SignupGate = { allowed: false, message: SIGNUP_CLOSED_MESSAGE };
  const forAddress = (invited: string): SignupGate =>
    !email || invited.trim().toLowerCase() === email
      ? { allowed: true }
      : { allowed: false, message: SIGNUP_WRONG_EMAIL_MESSAGE };

  try {
    const services = await getServerAdminServices();
    if (input.waitlistToken) {
      const invite = await services.waitlist.checkInvite(input.waitlistToken);
      if (invite.state === "valid") return forAddress(invite.entry.email);
    }
    const token = input.returnTo?.match(/^\/invite\/([^/?#]+)/)?.[1];
    if (token) {
      const invite = await services.member.getInvitationByToken(decodeURIComponent(token));
      if (invite && invite.status === "pending" && !isInvitationExpired(invite)) return forAddress(invite.email);
    }
  } catch (err) {
    log.error({ err }, "Could not check whether sign-up is open to this person");
  }
  return closed;
}
