import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${url};307;` });
  }),
}));
vi.mock("@/lib/meta", () => ({ sendServerEvent: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/posthog", () => ({ captureLogin: vi.fn(), captureSignup: vi.fn() }));

import { headers } from "next/headers";
import * as serverModule from "@/core/server";
import * as signupGate from "@/core/security/signup-gate";
import { loginAction, signupAction, resendConfirmationAction, requestPasswordResetAction, changePasswordAction, resetPasswordAction } from "@/app/actions/auth";
import { breachedPasswordProblem } from "@/lib/security/breached-password";
import { InMemoryRatelimit } from "@/lib/upstash/ratelimit";
import { TERMS_VERSION } from "@/lib/legal/terms";

/**
 * app/actions/auth.ts: rate limits, the `redirect` field and the two-factor hand-off. The services
 * are fakes; finishSignIn (core/security/finish-sign-in.ts) runs for real on top of them.
 */

const USER_ID = "11111111-1111-4111-8111-111111111111";
const LOGIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACME = { id: "ws-acme", slug: "acme" };

const plainUser = { id: USER_ID, email: "ann@test.example", factors: [], user_metadata: { full_name: "Ann" } };
const twoFactorUser = { ...plainUser, factors: [{ id: "f1", status: "verified", factor_type: "totp" }] };

function fakeServices() {
  return {
    auth: {
      signInWithPassword: vi.fn().mockResolvedValue({ data: { user: plainUser, session: {} }, error: null }),
      signUp: vi.fn(),
      resendSignUpConfirmation: vi.fn().mockResolvedValue({ data: {}, error: null }),
      resetPasswordForEmail: vi.fn().mockResolvedValue({ data: {}, error: null }),
      getSessionIdentity: vi.fn().mockResolvedValue({ userId: USER_ID, sessionId: LOGIN }),
      getCurrentUser: vi.fn().mockResolvedValue(plainUser),
      verifyPassword: vi.fn().mockResolvedValue({ ok: true }),
      updateUserPassword: vi.fn().mockResolvedValue({ data: { user: plainUser }, error: null }),
      signOutOthers: vi.fn().mockResolvedValue({ error: null }),
    },
    session: {
      registerSession: vi.fn().mockResolvedValue({ isRevoked: false }),
      revokeAllOtherSessions: vi.fn().mockResolvedValue([]),
    },
    waitlist: {
      claimInvite: vi.fn().mockResolvedValue(true),
      markRegistered: vi.fn().mockResolvedValue(false),
    },
    profile: {
      syncOAuthProfile: vi.fn().mockResolvedValue({}),
      // Accepted the current Terms already, unless a test says otherwise.
      getProfile: vi.fn().mockResolvedValue({ id: USER_ID, termsVersion: TERMS_VERSION }),
      recordTermsAcceptance: vi.fn().mockResolvedValue(undefined),
    },
    workspace: {
      getUserWorkspaces: vi.fn().mockResolvedValue([ACME]),
      getOrCreateWorkspace: vi.fn().mockResolvedValue(ACME),
    },
  };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

const login = (fields: Record<string, string> = {}) =>
  loginAction(null, form({ email: "ann@test.example", password: "correct horse", ...fields }));

/** Where the action redirected to (Next's redirect() throws). */
async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err: any) {
    if (typeof err?.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")) return err.digest.split(";")[2];
    throw err;
  }
  throw new Error("Expected a redirect");
}

describe("app/actions/auth", () => {
  let services: ReturnType<typeof fakeServices>;
  let adminServices: ReturnType<typeof fakeServices>;

  beforeEach(() => {
    vi.restoreAllMocks();
    InMemoryRatelimit.reset();
    vi.spyOn(signupGate, "checkSignupGate").mockResolvedValue({ allowed: true });
    vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.7", host: "app.test" }));

    services = fakeServices();
    adminServices = fakeServices();
    vi.spyOn(serverModule, "getServerServices").mockResolvedValue(services as any);
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(adminServices as any);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  describe("loginAction", () => {
    it("goes to the user's workspace and records the device", async () => {
      expect(await redirectOf(login())).toBe("/acme");
      expect(services.session.registerSession).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID, sessionTokenId: LOGIN, ipAddress: "203.0.113.7" })
      );
    });

    it("follows a same-site redirect, such as the invite the user came from", async () => {
      expect(await redirectOf(login({ redirect: "/invite/abc123" }))).toBe("/invite/abc123");
    });

    it("ignores a redirect that would leave the site", async () => {
      for (const redirect of ["//evil.example", "https://evil.example", "/\t/evil.example"]) {
        expect(await redirectOf(login({ redirect })), redirect).toBe("/acme");
        InMemoryRatelimit.reset();
      }
    });

    it("sends a user with an authenticator to /mfa, then on to where they were going", async () => {
      services.auth.signInWithPassword.mockResolvedValue({ data: { user: twoFactorUser, session: {} }, error: null });

      expect(await redirectOf(login())).toBe("/mfa?redirect=%2Facme");
      expect(await redirectOf(login({ redirect: "/invite/abc123" }))).toBe("/mfa?redirect=%2Finvite%2Fabc123");

      // Their aal1 session can't read their own rows (RLS), so the lookup uses the service role,
      // and nothing is created for them.
      expect(adminServices.workspace.getUserWorkspaces).toHaveBeenCalledWith(USER_ID);
      expect(services.workspace.getUserWorkspaces).not.toHaveBeenCalled();
      expect(services.workspace.getOrCreateWorkspace).not.toHaveBeenCalled();
      expect(services.session.registerSession).toHaveBeenCalled();
    });

    it("passes the bot-check token to Supabase, and explains a failed check", async () => {
      await redirectOf(login({ captcha_token: "turnstile-token" }));
      expect(services.auth.signInWithPassword).toHaveBeenCalledWith("ann@test.example", "correct horse", "turnstile-token");

      services.auth.signInWithPassword.mockResolvedValue({
        data: { user: null, session: null },
        error: { message: "captcha protection: request disallowed (timeout-or-duplicate)", code: "captcha_failed" },
      });
      await expect(login()).resolves.toEqual({ error: "Please complete the security check and try again." });
    });

    it("asks a user who hasn't accepted the current Terms to accept them first", async () => {
      adminServices.profile.getProfile.mockResolvedValue({ id: USER_ID, termsVersion: null });

      expect(await redirectOf(login({ redirect: "/invite/abc123" }))).toBe("/accept-terms?redirect=%2Finvite%2Fabc123");
    });

    it("doesn't ask while the terms columns don't exist yet (migration not applied)", async () => {
      adminServices.profile.getProfile.mockResolvedValue({ id: USER_ID });

      expect(await redirectOf(login())).toBe("/acme");
    });

    it("returns Supabase's error without redirecting", async () => {
      services.auth.signInWithPassword.mockResolvedValue({
        data: { user: null, session: null },
        error: { message: "Invalid login credentials" },
      });

      await expect(login()).resolves.toEqual({ error: "Invalid login credentials" });
    });

    it("allows 5 attempts per visitor and address in 15 minutes, then refuses without asking Supabase", async () => {
      services.auth.signInWithPassword.mockResolvedValue({
        data: { user: null, session: null },
        error: { message: "Invalid login credentials" },
      });
      for (let attempt = 0; attempt < 5; attempt++) await login();

      const refused = await login();
      expect(refused.error).toMatch(/Too many login attempts/);
      expect(services.auth.signInWithPassword).toHaveBeenCalledTimes(5);

      // Another address from the same visitor has its own count.
      await expect(login({ email: "bob@test.example" })).resolves.toEqual({ error: "Invalid login credentials" });
    });
  });

  describe("signupAction", () => {
    const signup = (fields: Record<string, string> = {}) =>
      signupAction(
        null,
        form({
          name: "Ann Lee",
          email: "ann@test.example",
          password: "long-enough-1",
          "confirm-password": "long-enough-1",
          accept_terms: "on",
          ...fields,
        })
      );

    it("keeps the page to return to for the confirmation link, and claims the waitlist invite at once", async () => {
      services.auth.signUp.mockResolvedValue({
        data: { user: { ...plainUser, identities: [{ id: "i1" }] }, session: null },
        error: null,
      });

      const res = await signup({ redirect: "/invite/abc123", waitlist_token: "wl-token" });

      expect(res.success).toMatch(/Check your email/);
      expect(services.auth.signUp).toHaveBeenCalledWith("ann@test.example", "long-enough-1", "Ann Lee", {
        signupRedirect: "/invite/abc123",
        emailRedirectTo: "https://app.test/api/auth/callback?redirect=%2Finvite%2Fabc123",
        captchaToken: undefined,
      });
      expect(services.waitlist.claimInvite).toHaveBeenCalledWith(
        "wl-token",
        expect.objectContaining({ id: USER_ID, email: "ann@test.example" })
      );
    });

    it("refuses people without an invite before anything reaches Supabase", async () => {
      vi.spyOn(signupGate, "checkSignupGate").mockResolvedValue({ allowed: false, message: "By invitation" });
      await expect(signup({ waitlist_token: "wl", redirect: "/invite/abc" })).resolves.toEqual({ error: "By invitation" });
      expect(signupGate.checkSignupGate).toHaveBeenCalledWith({
        waitlistToken: "wl",
        returnTo: "/invite/abc",
        email: "ann@test.example",
      });
      expect(services.auth.signUp).not.toHaveBeenCalled();
    });

    it("needs the terms box ticked, and records the acceptance with the service role", async () => {
      await expect(signup({ accept_terms: "" })).resolves.toEqual({
        error: "Please accept the Terms of Service and Privacy Policy to create your account.",
      });
      expect(services.auth.signUp).not.toHaveBeenCalled();

      services.auth.signUp.mockResolvedValue({
        data: { user: { ...plainUser, identities: [{ id: "i1" }] }, session: null },
        error: null,
      });
      await signup({ captcha_token: "turnstile-token" });
      expect(services.auth.signUp).toHaveBeenCalledWith(
        "ann@test.example",
        "long-enough-1",
        "Ann Lee",
        expect.objectContaining({ captchaToken: "turnstile-token" })
      );
      expect(adminServices.profile.recordTermsAcceptance).toHaveBeenCalledWith(USER_ID, TERMS_VERSION);
    });

    it("claims nothing when the address already has an account (Supabase returns a user without identities)", async () => {
      services.auth.signUp.mockResolvedValue({
        data: { user: { ...plainUser, identities: [] }, session: null },
        error: null,
      });

      await signup({ waitlist_token: "wl-token" });

      expect(services.waitlist.claimInvite).not.toHaveBeenCalled();
      expect(adminServices.profile.recordTermsAcceptance).not.toHaveBeenCalled();
    });

    it("signs straight in when no confirmation is needed, to the requested page", async () => {
      services.auth.signUp.mockResolvedValue({
        data: { user: { ...plainUser, identities: [{ id: "i1" }] }, session: {} },
        error: null,
      });

      expect(await redirectOf(signup({ redirect: "/invite/abc123" }))).toBe("/invite/abc123");
      expect(services.session.registerSession).toHaveBeenCalled();
    });

    it("allows 5 sign-ups per visitor in 15 minutes", async () => {
      services.auth.signUp.mockResolvedValue({ data: { user: null, session: null }, error: { message: "nope" } });
      for (let attempt = 0; attempt < 5; attempt++) await signup({ email: `n${attempt}@test.example` });

      const refused = await signup({ email: "n6@test.example" });
      expect(refused.error).toMatch(/Too many signup attempts/);
      expect(services.auth.signUp).toHaveBeenCalledTimes(5);
    });
  });

  describe("an address that isn't confirmed yet", () => {
    const resend = (email = "ann@test.example") => resendConfirmationAction(null, form({ email, captcha_token: "token" }));

    it("is told so at sign-in, and offered the email again", async () => {
      services.auth.signInWithPassword.mockResolvedValue({
        data: { user: null, session: null },
        error: { message: "Email not confirmed", code: "email_not_confirmed" },
      });
      expect(await login()).toEqual({ error: expect.stringContaining("Confirm your email"), needsConfirmation: true });
    });

    it("gets the email again, through the bot check", async () => {
      expect((await resend()).success).toContain("Sent");
      expect(services.auth.resendSignUpConfirmation).toHaveBeenCalledWith(
        "ann@test.example",
        expect.stringContaining("/api/auth/callback"),
        "token"
      );
    });

    it("can't be flooded: 3 emails per address in 15 minutes, from any visitor", async () => {
      for (let i = 0; i < 4; i++) {
        vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": `203.0.113.${20 + i}`, host: "app.test" }));
        const res = await resend();
        if (i < 3) expect(res.success).toBeTruthy();
        else expect(res.error).toContain("Too many confirmation emails");
      }
      expect(services.auth.resendSignUpConfirmation).toHaveBeenCalledTimes(3);
    });

    it("says when the email limit is reached", async () => {
      services.auth.resendSignUpConfirmation.mockResolvedValue({ data: null, error: { code: "over_email_send_rate_limit", message: "email rate limit exceeded" } } as any);
      expect((await resend()).error).toContain("can't send another email just yet");
    });
  });

  describe("requestPasswordResetAction", () => {
    const reset = (email = "ann@test.example") => requestPasswordResetAction(null, form({ email }));

    it("limits reset emails per address, even when they come from different visitors", async () => {
      for (const ip of ["198.51.100.1", "198.51.100.2", "198.51.100.3"]) {
        vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": ip }));
        expect((await reset()).success).toBeTruthy();
      }

      vi.mocked(headers).mockResolvedValue(new Headers({ "x-forwarded-for": "198.51.100.4" }));
      expect((await reset()).error).toMatch(/Too many password reset requests/);
      expect(services.auth.resetPasswordForEmail).toHaveBeenCalledTimes(3);
    });

    it("limits a visitor across addresses", async () => {
      for (const email of ["a@test.example", "b@test.example", "c@test.example"]) await reset(email);

      expect((await reset("d@test.example")).error).toMatch(/Too many password reset requests/);
    });
  });

  describe("changePasswordAction", () => {
    const change = (fields: Record<string, string> = {}) =>
      changePasswordAction(
        null,
        form({
          "current-password": "old password 1",
          "new-password": "new password 22",
          "confirm-password": "new password 22",
          ...fields,
        })
      );

    it("checks the current password on a separate client, so this session keeps its two-factor level", async () => {
      await expect(change({ captcha_token: "turnstile-token" })).resolves.toEqual({
        success: "Password updated. Your other devices were signed out.",
      });

      expect(services.auth.verifyPassword).toHaveBeenCalledWith("ann@test.example", "old password 1", "turnstile-token");
      // Not a sign-in on the session's own client (that would replace it with an aal1 session).
      expect(services.auth.signInWithPassword).not.toHaveBeenCalled();
      expect(services.auth.updateUserPassword).toHaveBeenCalledWith("new password 22", "old password 1");
      expect(services.session.revokeAllOtherSessions).toHaveBeenCalledWith({ userId: USER_ID, sessionId: LOGIN });
      expect(services.auth.signOutOthers).toHaveBeenCalled();
    });

    it("refuses a wrong current password without changing anything", async () => {
      services.auth.verifyPassword.mockResolvedValue({ ok: false, code: "invalid_credentials", message: "Invalid login credentials" });

      await expect(change()).resolves.toEqual({ error: "Your current password is incorrect." });
      expect(services.auth.updateUserPassword).not.toHaveBeenCalled();
    });

    it("needs at least 10 characters for the new password", async () => {
      const res = await change({ "new-password": "short9chr", "confirm-password": "short9chr" });

      expect(res.error).toMatch(/at least 10 characters/);
      expect(services.auth.verifyPassword).not.toHaveBeenCalled();
    });

    it("allows 5 attempts per user in 15 minutes", async () => {
      services.auth.verifyPassword.mockResolvedValue({ ok: false, code: "invalid_credentials", message: "nope" });
      for (let attempt = 0; attempt < 5; attempt++) await change();

      expect((await change()).error).toMatch(/Too many password attempts/);
      expect(services.auth.verifyPassword).toHaveBeenCalledTimes(5);
    });
  });

  it("refuses a leaked password when resetting or changing one", async () => {
    vi.mocked(breachedPasswordProblem).mockResolvedValueOnce("leaked password").mockResolvedValueOnce("leaked password");
    const fields = (entries: Record<string, string>) => {
      const data = new FormData();
      for (const [name, value] of Object.entries(entries)) data.set(name, value);
      return data;
    };

    expect((await resetPasswordAction(null, fields({ password: "new password 22", "confirm-password": "new password 22" }))).error).toBe("leaked password");
    expect(
      (
        await changePasswordAction(
          null,
          fields({ "current-password": "old", "new-password": "new password 22", "confirm-password": "new password 22" })
        )
      ).error
    ).toBe("leaked password");
    expect(services.auth.updateUserPassword).not.toHaveBeenCalled();
  });
});
