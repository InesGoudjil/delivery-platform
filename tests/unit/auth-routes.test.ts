import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * The routes Supabase Auth sends people back to: /api/auth/confirm (email links with a token hash)
 * and /api/auth/callback (Google, with a PKCE code). The Supabase client and the services are
 * fakes; finishSignIn runs for real on top of them.
 */

const mocks = vi.hoisted(() => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));

import * as serverModule from "@/core/server";
import { GET as confirm } from "@/app/api/auth/confirm/route";
import { GET as callback } from "@/app/api/auth/callback/route";
import { TERMS_VERSION } from "@/lib/legal/terms";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const LOGIN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACME = { id: "ws-acme", slug: "acme" };

const userWith = (overrides: Record<string, unknown> = {}) => ({
  id: USER_ID,
  email: "ann@test.example",
  factors: [],
  user_metadata: { full_name: "Ann" },
  ...overrides,
});

function fakeServices() {
  return {
    session: { registerSession: vi.fn().mockResolvedValue({ isRevoked: false }) },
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

function fakeSupabase(result: { user?: unknown; error?: { message: string } | null }) {
  const auth = {
    verifyOtp: vi.fn().mockResolvedValue({
      data: { user: result.user ?? null, session: result.user ? {} : null },
      error: result.error ?? null,
    }),
    exchangeCodeForSession: vi.fn().mockResolvedValue({
      data: { user: result.user ?? null, session: result.user ? {} : null },
      error: result.error ?? null,
    }),
    getClaims: vi.fn().mockResolvedValue({ data: { claims: { sub: USER_ID, session_id: LOGIN } }, error: null }),
  };
  mocks.createClient.mockResolvedValue({ auth });
  return auth;
}

const get = (path: string) => new Request(`http://localhost:3000${path}`);
const target = (res: Response) => {
  const url = new URL(res.headers.get("location")!);
  return url.pathname + url.search;
};

describe("auth return routes", () => {
  let services: ReturnType<typeof fakeServices>;
  let adminServices: ReturnType<typeof fakeServices>;

  beforeEach(() => {
    vi.restoreAllMocks();
    mocks.createClient.mockReset();
    services = fakeServices();
    adminServices = fakeServices();
    vi.spyOn(serverModule, "getServerServices").mockResolvedValue(services as any);
    vi.spyOn(serverModule, "getServerAdminServices").mockResolvedValue(adminServices as any);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  describe("/api/auth/confirm", () => {
    it("checks a sign-up link, records the device and opens the workspace", async () => {
      const auth = fakeSupabase({ user: userWith() });

      const res = await confirm(get("/api/auth/confirm?token_hash=hash-1&type=email"));

      expect(auth.verifyOtp).toHaveBeenCalledWith({ token_hash: "hash-1", type: "email" });
      expect(target(res)).toBe("/acme");
      expect(services.session.registerSession).toHaveBeenCalledWith(
        expect.objectContaining({ userId: USER_ID, sessionTokenId: LOGIN })
      );
    });

    it("opens the page the person signed up from, kept in their metadata", async () => {
      fakeSupabase({ user: userWith({ user_metadata: { full_name: "Ann", signup_redirect: "/invite/abc123" } }) });

      const res = await confirm(get("/api/auth/confirm?token_hash=hash-1&type=email"));

      expect(target(res)).toBe("/invite/abc123");
    });

    it("ignores a stored or linked destination that would leave the site", async () => {
      fakeSupabase({ user: userWith({ user_metadata: { signup_redirect: "//evil.example" } }) });
      expect(target(await confirm(get("/api/auth/confirm?token_hash=h&type=email")))).toBe("/acme");

      fakeSupabase({ user: userWith() });
      expect(target(await confirm(get("/api/auth/confirm?token_hash=h&type=magiclink&next=https://evil.example")))).toBe(
        "/acme"
      );
    });

    it("sends a password reset to /reset-password, whatever `next` says", async () => {
      fakeSupabase({ user: userWith() });

      const res = await confirm(get("/api/auth/confirm?token_hash=hash-1&type=recovery&next=/elsewhere"));

      expect(target(res)).toBe("/reset-password");
    });

    it("asks a user with an authenticator for their code first, the reset included", async () => {
      fakeSupabase({ user: userWith({ factors: [{ status: "verified" }] }) });

      const res = await confirm(get("/api/auth/confirm?token_hash=hash-1&type=recovery"));

      expect(target(res)).toBe("/mfa?redirect=%2Freset-password");
      expect(adminServices.workspace.getUserWorkspaces).toHaveBeenCalledWith(USER_ID);
    });

    it("sends an email change to /email-change: partial after the first address, done after both", async () => {
      // First link: Supabase answers with a message and no session.
      const auth = fakeSupabase({ user: { msg: "Confirmation link accepted" } as any });
      auth.verifyOtp.mockResolvedValue({ data: { user: { msg: "Confirmation link accepted" }, session: null }, error: null });
      expect(target(await confirm(get("/api/auth/confirm?token_hash=h1&type=email_change")))).toBe("/email-change?status=partial");
      expect(services.session.registerSession).not.toHaveBeenCalled();

      // Second link: signed in with the new address.
      fakeSupabase({ user: userWith({ email: "new@test.example" }) });
      expect(target(await confirm(get("/api/auth/confirm?token_hash=h2&type=email_change")))).toBe("/email-change?status=done");

      fakeSupabase({ error: { message: "Email link is invalid or has expired" } });
      expect(new URL((await confirm(get("/api/auth/confirm?token_hash=old&type=email_change"))).headers.get("location")!).pathname).toBe(
        "/login"
      );
    });

    it("asks for the Terms when the account has no record of accepting them", async () => {
      adminServices.profile.getProfile.mockResolvedValue({ id: USER_ID, termsVersion: null });
      fakeSupabase({ user: userWith() });

      expect(target(await confirm(get("/api/auth/confirm?token_hash=h&type=email")))).toBe("/accept-terms?redirect=%2Facme");
    });

    it("sends expired, used or malformed links to /login with an explanation", async () => {
      fakeSupabase({ error: { message: "Email link is invalid or has expired" } });
      const expired = await confirm(get("/api/auth/confirm?token_hash=old&type=email"));
      expect(new URL(expired.headers.get("location")!).pathname).toBe("/login");
      expect(new URL(expired.headers.get("location")!).searchParams.get("error")).toMatch(/expired or was already used/);

      const auth = fakeSupabase({ user: userWith() });
      for (const path of ["/api/auth/confirm?type=email", "/api/auth/confirm?token_hash=h&type=sms"]) {
        const res = await confirm(get(path));
        expect(new URL(res.headers.get("location")!).pathname, path).toBe("/login");
      }
      expect(auth.verifyOtp).not.toHaveBeenCalled();
    });
  });

  describe("/api/auth/callback", () => {
    it("keeps working for Google: profile synced, invite or workspace next", async () => {
      fakeSupabase({ user: userWith({ user_metadata: { name: "Ann Lee", picture: "https://img.test/a.png" } }) });

      expect(target(await callback(get("/api/auth/callback?code=c1")))).toBe("/acme");
      expect(services.profile.syncOAuthProfile).toHaveBeenCalledWith(
        USER_ID,
        expect.objectContaining({ fullName: "Ann Lee", avatarUrl: "https://img.test/a.png" })
      );

      fakeSupabase({ user: userWith() });
      expect(target(await callback(get("/api/auth/callback?code=c1&invite_token=tok1")))).toBe("/invite/tok1");

      fakeSupabase({ user: userWith() });
      expect(target(await callback(get("/api/auth/callback?code=c1&next=//evil.example")))).toBe("/acme");
    });

    it("records the Terms a Google sign-up accepted on the sign-up page", async () => {
      adminServices.profile.getProfile.mockResolvedValue({ id: USER_ID, termsVersion: null });
      fakeSupabase({ user: userWith() });

      expect(target(await callback(get(`/api/auth/callback?code=c1&terms=${TERMS_VERSION}`)))).toBe("/acme");
      expect(adminServices.profile.recordTermsAcceptance).toHaveBeenCalledWith(USER_ID, TERMS_VERSION);

      // An outdated or made-up version isn't recorded: they're asked on /accept-terms.
      adminServices.profile.recordTermsAcceptance.mockClear();
      fakeSupabase({ user: userWith() });
      expect(target(await callback(get("/api/auth/callback?code=c1&terms=1999-01-01")))).toBe("/accept-terms?redirect=%2Facme");
      expect(adminServices.profile.recordTermsAcceptance).not.toHaveBeenCalled();
    });

    it("sends Google users with an authenticator to /mfa first, then to the Terms if needed", async () => {
      adminServices.profile.getProfile.mockResolvedValue({ id: USER_ID, termsVersion: null });
      fakeSupabase({ user: userWith({ factors: [{ status: "verified" }] }) });

      expect(target(await callback(get("/api/auth/callback?code=c1")))).toBe(
        `/mfa?redirect=${encodeURIComponent("/accept-terms?redirect=%2Facme")}`
      );
    });

    it("sends Google users with an authenticator to /mfa", async () => {
      fakeSupabase({ user: userWith({ factors: [{ status: "verified" }] }) });

      expect(target(await callback(get("/api/auth/callback?code=c1&redirect=/studio/members")))).toBe(
        "/mfa?redirect=%2Fstudio%2Fmembers"
      );
      expect(adminServices.profile.syncOAuthProfile).toHaveBeenCalled();
      expect(services.profile.syncOAuthProfile).not.toHaveBeenCalled();
    });

    it("sends a failed exchange to /login with the error", async () => {
      fakeSupabase({ error: { message: "bad code" } });

      const res = await callback(get("/api/auth/callback?error=access_denied"));

      expect(new URL(res.headers.get("location")!).pathname).toBe("/login");
      expect(new URL(res.headers.get("location")!).searchParams.get("error")).toMatch(/cancelled/);
    });
  });

  describe("the waitlist", () => {
    const now = () => new Date().toISOString();

    it("claims the invite for the Google account's own confirmed address", async () => {
      const user = userWith({ email_confirmed_at: now(), created_at: now() });
      fakeSupabase({ user });
      await callback(get("/api/auth/callback?code=c&waitlist_token=wl"));
      expect(services.waitlist.claimInvite).toHaveBeenCalledWith("wl", user);
      expect(services.waitlist.markRegistered).not.toHaveBeenCalled();
    });

    it("takes a new account off the queue without an invite, but leaves old accounts alone", async () => {
      fakeSupabase({ user: userWith({ email_confirmed_at: now(), created_at: now() }) });
      await callback(get("/api/auth/callback?code=c"));
      expect(services.waitlist.markRegistered).toHaveBeenCalledTimes(1);

      fakeSupabase({ user: userWith({ email_confirmed_at: now(), created_at: "2026-01-01T00:00:00Z" }) });
      await callback(get("/api/auth/callback?code=c"));
      expect(services.waitlist.markRegistered).toHaveBeenCalledTimes(1);
    });

    it("does nothing for an unconfirmed address, and never blocks the sign-in", async () => {
      fakeSupabase({ user: userWith({ created_at: now() }) });
      await callback(get("/api/auth/callback?code=c&waitlist_token=wl"));
      expect(services.waitlist.claimInvite).not.toHaveBeenCalled();

      services.waitlist.claimInvite.mockRejectedValue(new Error("down"));
      fakeSupabase({ user: userWith({ email_confirmed_at: now(), created_at: now() }) });
      expect(target(await callback(get("/api/auth/callback?code=c&waitlist_token=wl")))).toBe("/acme");
    });
  });
});
