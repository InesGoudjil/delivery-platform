import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("next/navigation", () => ({
  redirect: vi.fn((url: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;replace;${url};307;` });
  }),
}));

import { headers } from "next/headers";
import * as serverModule from "@/core/server";
import {
  acceptTermsAction,
  changeEmailAction,
  getAccountAction,
  removeProfilePhotoAction,
  setPasswordAction,
  updateProfileNameAction,
} from "@/app/actions/account";
import { breachedPasswordProblem } from "@/lib/security/breached-password";
import { InMemoryRatelimit } from "@/lib/upstash/ratelimit";
import { TERMS_VERSION } from "@/lib/legal/terms";

/** app/actions/account.ts: the caller's own email address, password and Terms acceptance. */

const USER_ID = "11111111-1111-4111-8111-111111111111";
const LOGIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user = {
  id: USER_ID,
  email: "ann@test.example",
  new_email: null as string | null,
  created_at: "2026-11-01T00:00:00Z",
  user_metadata: { full_name: "Old Copy" },
  identities: [{ provider: "email" }],
};

function fakeServices() {
  return {
    auth: {
      getCurrentUser: vi.fn().mockResolvedValue(user),
      getSessionIdentity: vi.fn().mockResolvedValue({ userId: USER_ID, sessionId: LOGIN }),
      updateUserPassword: vi.fn().mockResolvedValue({ data: { user }, error: null }),
      verifyPassword: vi.fn().mockResolvedValue({ ok: true }),
      updateUserMetadata: vi.fn().mockResolvedValue({ error: null }),
      requestEmailChange: vi.fn().mockResolvedValue({ data: { user }, error: null }),
      signOutOthers: vi.fn().mockResolvedValue({ error: null }),
    },
    session: { revokeAllOtherSessions: vi.fn().mockResolvedValue([]) },
    upload: { deleteProfilePhoto: vi.fn().mockResolvedValue(true) },
    profile: {
      getProfile: vi.fn().mockResolvedValue({ id: USER_ID, fullName: "Ann Lee", avatarUrl: null }),
      updateProfile: vi.fn().mockResolvedValue({}),
      hasPassword: vi.fn().mockResolvedValue(true),
      recordTermsAcceptance: vi.fn().mockResolvedValue(undefined),
    },
    workspace: { getUserWorkspaces: vi.fn().mockResolvedValue([{ id: "ws-acme", slug: "acme" }]) },
  };
}

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

async function redirectOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (err: any) {
    if (typeof err?.digest === "string" && err.digest.startsWith("NEXT_REDIRECT")) return err.digest.split(";")[2];
    throw err;
  }
  throw new Error("Expected a redirect");
}

describe("app/actions/account", () => {
  let services: ReturnType<typeof fakeServices>;
  let adminServices: ReturnType<typeof fakeServices>;

  beforeEach(() => {
    vi.restoreAllMocks();
    InMemoryRatelimit.reset();
    vi.mocked(headers).mockResolvedValue(new Headers({ host: "app.test" }));
    services = fakeServices();
    adminServices = fakeServices();
    vi.spyOn(serverModule, "getServerServices").mockResolvedValue(services as any);
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(adminServices as any);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  describe("getAccountAction", () => {
    it("returns the caller's profile and sign-in details", async () => {
      services.auth.getCurrentUser.mockResolvedValue({
        ...user,
        new_email: "new@test.example",
        identities: [{ provider: "google" }],
      });
      adminServices.profile.hasPassword.mockResolvedValue(false);

      await expect(getAccountAction()).resolves.toEqual({
        success: true,
        data: {
          name: "Ann Lee",
          photoUrl: null,
          email: "ann@test.example",
          pendingEmail: "new@test.example",
          createdAt: "2026-11-01T00:00:00Z",
          hasPassword: false,
          hasGoogle: true,
        },
      });
      // Read with the service role, for the caller's own id.
      expect(adminServices.profile.hasPassword).toHaveBeenCalledWith(USER_ID);
    });

    it("says the password status is unknown when it can't be read", async () => {
      adminServices.profile.hasPassword.mockRejectedValue(new Error("function does not exist"));

      const res = await getAccountAction();
      expect(res.success && res.data.hasPassword).toBeNull();
    });

    it("refuses signed-out callers", async () => {
      services.auth.getCurrentUser.mockResolvedValue(null);

      await expect(getAccountAction()).resolves.toEqual({ success: false, error: "You must be signed in." });
    });
  });

  describe("profile", () => {
    it("saves the caller's own name, tidied, and its copy in Supabase Auth", async () => {
      expect((await updateProfileNameAction("  Ann   Marie Lee ")).success).toBeTruthy();
      expect(services.profile.updateProfile).toHaveBeenCalledWith(USER_ID, { fullName: "Ann Marie Lee" });
      expect(services.auth.updateUserMetadata).toHaveBeenCalledWith({ full_name: "Ann Marie Lee" });
    });

    it("refuses names that are too short or too long, and signed-out callers", async () => {
      expect((await updateProfileNameAction(" a ")).error).toMatch(/at least 2/);
      expect((await updateProfileNameAction("a".repeat(81))).error).toMatch(/at most 80/);
      services.auth.getCurrentUser.mockResolvedValue(null);
      expect((await updateProfileNameAction("Ann Lee")).error).toMatch(/signed in/);
      expect(services.profile.updateProfile).not.toHaveBeenCalled();
    });

    it("removes the caller's own photo everywhere", async () => {
      services.profile.getProfile.mockResolvedValue({ id: USER_ID, fullName: "Ann", avatarUrl: "r2://photo" });
      expect((await removeProfilePhotoAction()).success).toBeTruthy();
      expect(services.profile.updateProfile).toHaveBeenCalledWith(USER_ID, { avatarUrl: null });
      expect(services.auth.updateUserMetadata).toHaveBeenCalledWith({ avatar_url: null });
      expect(services.upload.deleteProfilePhoto).toHaveBeenCalledWith(USER_ID, "r2://photo");
    });
  });

  describe("setPasswordAction", () => {
    const setPassword = (fields: Record<string, string> = {}) =>
      setPasswordAction(null, form({ "new-password": "new password 22", "confirm-password": "new password 22", ...fields }));

    it("adds a password to an account that has none, and signs out the other devices", async () => {
      adminServices.profile.hasPassword.mockResolvedValue(false);

      const res = await setPassword();

      expect(res.success).toMatch(/Password set/);
      expect(services.auth.updateUserPassword).toHaveBeenCalledWith("new password 22");
      expect(services.session.revokeAllOtherSessions).toHaveBeenCalled();
      expect(services.auth.signOutOthers).toHaveBeenCalled();
    });

    it("refuses accounts that already have a password (they must give the current one)", async () => {
      adminServices.profile.hasPassword.mockResolvedValue(true);

      await expect(setPassword()).resolves.toEqual({
        error: "Your account already has a password. Change it with your current password.",
      });
      expect(services.auth.updateUserPassword).not.toHaveBeenCalled();
    });

    it("refuses a leaked password", async () => {
      adminServices.profile.hasPassword.mockResolvedValue(false);
      vi.mocked(breachedPasswordProblem).mockResolvedValueOnce("leaked password");

      expect((await setPassword()).error).toBe("leaked password");
      expect(services.auth.updateUserPassword).not.toHaveBeenCalled();
    });

    it("checks the new password before anything else", async () => {
      const res = await setPassword({ "new-password": "short", "confirm-password": "short" });

      expect(res.error).toMatch(/at least 10 characters/);
      expect(adminServices.profile.hasPassword).not.toHaveBeenCalled();
    });
  });

  describe("changeEmailAction", () => {
    const changeEmail = (email: string, password = "current pass 1") =>
      changeEmailAction(null, form({ email, "current-password": password, captcha_token: "token" }));

    it("checks the current password first", async () => {
      expect((await changeEmail("new@test.example", "")).error).toMatch(/current password/);

      services.auth.verifyPassword.mockResolvedValue({ ok: false, code: "invalid_credentials", message: "nope" } as any);
      expect((await changeEmail("new@test.example")).error).toBe("Your current password is incorrect.");
      expect(services.auth.verifyPassword).toHaveBeenCalledWith("ann@test.example", "current pass 1", "token");
      expect(services.auth.requestEmailChange).not.toHaveBeenCalled();
    });

    it("needs no password from Google-only accounts, and doesn't skip the check when that's unknown", async () => {
      adminServices.profile.hasPassword.mockResolvedValue(false);
      expect((await changeEmail("new@test.example", "")).success).toBeTruthy();

      vi.spyOn(console, "error").mockImplementation(() => {});
      adminServices.profile.hasPassword.mockRejectedValue(new Error("down"));
      expect((await changeEmail("new@test.example", "")).error).toBeTruthy();
      expect(services.auth.requestEmailChange).toHaveBeenCalledTimes(1);
    });

    it("starts the change and says to open both links", async () => {
      const res = await changeEmail("new@test.example");

      expect(res.success).toMatch(/new@test\.example/);
      expect(services.auth.requestEmailChange).toHaveBeenCalledWith("new@test.example", "https://app.test/api/auth/callback");
    });

    it("refuses the current address and invalid ones", async () => {
      await expect(changeEmail("ANN@test.example")).resolves.toEqual({ error: "That's already your email address." });
      expect((await changeEmail("not-an-email")).error).toMatch(/valid email/);
      expect(services.auth.requestEmailChange).not.toHaveBeenCalled();
    });

    it("explains an address another account uses", async () => {
      services.auth.requestEmailChange.mockResolvedValue({
        data: { user: null },
        error: { message: "A user with this email address has already been registered", code: "email_exists" },
      });

      await expect(changeEmail("taken@test.example")).resolves.toEqual({
        error: "Another CineSpace account already uses that address.",
      });
    });

    it("allows 3 changes per hour", async () => {
      for (let attempt = 0; attempt < 3; attempt++) await changeEmail(`n${attempt}@test.example`);

      expect((await changeEmail("n4@test.example")).error).toMatch(/Too many email changes/);
      expect(services.auth.requestEmailChange).toHaveBeenCalledTimes(3);
    });
  });

  describe("acceptTermsAction", () => {
    it("records the current version with the service role, then continues", async () => {
      expect(await redirectOf(acceptTermsAction(form({ accept_terms: "on", redirect: "/invite/abc123" })))).toBe(
        "/invite/abc123"
      );
      expect(adminServices.profile.recordTermsAcceptance).toHaveBeenCalledWith(USER_ID, TERMS_VERSION);

      expect(await redirectOf(acceptTermsAction(form({ accept_terms: "on" })))).toBe("/acme");
    });

    it("sends the user back when the box isn't ticked", async () => {
      expect(await redirectOf(acceptTermsAction(form({ redirect: "/invite/abc123" })))).toBe(
        "/accept-terms?redirect=%2Finvite%2Fabc123&error=required"
      );
      expect(adminServices.profile.recordTermsAcceptance).not.toHaveBeenCalled();
    });

    it("never redirects off the site", async () => {
      expect(await redirectOf(acceptTermsAction(form({ accept_terms: "on", redirect: "//evil.example" })))).toBe("/acme");
    });

    it("sends signed-out visitors to sign in first", async () => {
      services.auth.getCurrentUser.mockResolvedValue(null);

      const target = await redirectOf(acceptTermsAction(form({ accept_terms: "on" })));
      expect(target.startsWith("/login?redirect=")).toBe(true);
      expect(adminServices.profile.recordTermsAcceptance).not.toHaveBeenCalled();
    });
  });
});
