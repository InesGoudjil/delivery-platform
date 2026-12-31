# Auth setup (Supabase)

What the app expects from each Supabase project (staging and production). The code lives in:
- `app/actions/auth.ts`;
- `app/api/auth/*`;
- `core/security/finish-sign-in.ts`;
- `app/actions/account.ts`: name, photo, email, password and terms;
- `lib/supabase/middleware.ts`;
- `lib/security/two-factor.ts`.

## Ways in

| Path | Where | Notes |
|---|---|---|
| Email and password | `loginAction` | Follows `?redirect=` (checked by `safeReturnPath`). Rate limit `authLogin`: per IP and email. |
| Sign-up | `signupAction` | Rate limit `authSignup`: per IP. Claims the waitlist invite straight away. Keeps the page to return to in the user's metadata (`signup_redirect`) for the confirmation link. |
| Google | `/api/auth/callback` | Takes a PKCE code. |
| Confirmation email again | `resendConfirmationAction` | On the sign-up form after signing up, and on the login form when the address isn't confirmed. Rate limit `emailConfirmation`: per IP and per address. |
| Email links | `/api/auth/confirm` | Takes a `token_hash`. Handles the sign-up confirmation and the password reset (`emails/supabase/README.md`). |
| Two-factor code | `/mfa` | For everyone with an authenticator, after any of the above. |

After each of these, `finishSignIn()` records the device and finds the workspace. It sends users with
an authenticator to `/mfa`, and anyone who hasn't accepted the current Terms to `/accept-terms`.
Password resets sign out every other device, as password changes do.

## Two-factor sign-in

Anyone can add authenticators on the Account & security page (`/<workspace>/security`): a first one,
then a backup on another device. Removing one takes a fresh code from any of them. An unfinished
set-up is removed on cancel, or when the next one starts. To make sign-in ask for the code:

1. Apply migration `20261116150000_two_factor_sign_in.sql`.
2. In the dashboard, go to Authentication → Auth Hooks, add the Custom Access Token hook, and choose the
   Postgres function `public.custom_access_token_hook`. Locally, in `supabase/config.toml`:

   ```toml
   [auth.hook.custom_access_token]
   enabled = true
   uri = "pg-functions://postgres/public/custom_access_token_hook"
   ```

3. Tokens get the new `mfa_enrolled` claim the next time they're issued: at sign-in, or at the
   hourly refresh.

With the hook on, a session awaiting its code is held at `/mfa` in three places:
- the middleware sends it there from any page that needs a signed-in user;
- `AuthService.getCurrentUser()` treats it as signed out;
- a restrictive RLS policy on every table refuses it, so the Data API is closed to it too.

Without the hook, sign-in still sends these users to `/mfa`, but nothing keeps them there.

Every new table with RLS needs the policy "Two-factor sign-in finished".
`tests/rls/two-factor.test.ts` fails until a new table has it.

To check it: sign in with a test account that has an authenticator. You should land on `/mfa`, and a
workspace URL opened directly should send you back there.

## Closing sign-up (waitlist mode)

`core/security/signup-gate.ts` checks for an invite on the sign-up page and in `signupAction`. Google
sign-up and direct calls to Supabase are stopped only by a Supabase Auth hook:

1. Apply `20261201130000_waitlist_signup_gate.sql`.
2. Supabase dashboard -> Authentication -> Hooks -> **Before User Created** -> Postgres function
   `public.waitlist_before_user_created`.
3. Check, with waitlist mode on: a Google account that isn't invited is refused, an invited one gets
   in, a workspace invitation works, and Admin -> Users -> New client still makes an account.

It follows the switch saved in Admin -> Waitlist (not the environment), and lets sign-up through if
the check itself fails.

## Bot check (Cloudflare Turnstile)

The widget is `components/security/turnstile-widget.tsx`. It's usually invisible, and it shows a
challenge only when Cloudflare isn't sure.

- **Sign-in, sign-up, password reset, and the current-password check on the Account & security page:** the
  token goes to Supabase, which checks it. Turn on Supabase's CAPTCHA protection with Turnstile and
  the secret key.
- **Waitlist, contact form, portfolio inquiries and partnerships:** the server checks the token itself
  (`lib/security/turnstile.ts`).
- **Keys:** `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (browser) and `TURNSTILE_SECRET_KEY` (server).
  - Leave both empty in development.
  - Once Supabase's CAPTCHA protection is on, the site key must be set, or nobody can sign in.
  - A token works once, so the forms ask for a new one after each attempt.
- **When the check can't run** (content blocker, VPN, Cloudflare error, no answer in 10 seconds): the
  form says so with a "Try again" link, and Sentry gets "Turnstile check failed" with Cloudflare's
  error code. The account forms can then be sent without a token, and Supabase accepts or refuses it.

## Passwords and email address

- **Minimum length:**
  - 10 characters for new passwords (`PASSWORD_MIN_LENGTH` in `lib/validations/auth.ts`);
  - set the same in Supabase: Authentication → Providers → Email.
  - Older, shorter passwords still sign in.
- **Leaked passwords:** `lib/security/breached-password.ts` refuses a new password found in Have I
  Been Pwned (sign-up, reset, setup link, set and change). Only the first 5 characters of its SHA-1
  hash are sent. If the service doesn't answer in 2.5 seconds, the password is allowed.
- **Changing the password (Account & security page):**
  - the current password is checked on a separate client, so this session keeps its two-factor
    level and isn't asked for the code again;
  - Supabase also checks it when "Require current password" is on;
  - every other device is signed out.
- **Google-only accounts** have no password. The page offers to add one instead
  (`auth_user_has_password()`, migration `20261116170000_account_settings.sql`).
- **Changing the email address:** needs the current password (not for Google-only accounts). Supabase emails a link to the new address and, with "Secure email
  change" on, one to the current address too. `/api/auth/confirm` sends the first click to
  `/email-change?status=partial` and the second to `?status=done`.

## Terms acceptance

- Sign-up needs the terms box ticked, for Google sign-up too. The server records
  `user_profiles.terms_version` and `terms_accepted_at`; a trigger stops users from changing them.
- After sign-in, anyone without the current version (`TERMS_VERSION` in `lib/legal/terms.ts`) goes
  to `/accept-terms` once. When the Terms change, update `TERMS_VERSION` with the date on `/terms`,
  and everyone is asked again.

## Session cookies

Supabase's auth cookies are `Secure` in production builds (`lib/supabase/cookie-options.ts`),
Vercel previews and staging included. Session lifetime and inactivity timeout are Pro plan settings
(Authentication → Sessions). They take effect at each user's next token refresh.

## Rate limits

- **App (Upstash, `lib/upstash/ratelimit-policies.ts`):**
  - `authLogin`: 5 per 15 minutes per IP and email.
  - `authSignup`: 5 per 15 minutes per IP.
  - `passwordReset`: 3 per 15 minutes per IP, and the same per email.
  - `passwordChange`: 5 per 15 minutes per user (change or set, and the password check of an email change).
  - `emailChange`: 3 per hour per user.
  - If the limiter fails, sign-in still goes through.
  - Production needs the Upstash keys: the in-memory fallback doesn't work on serverless.
- **Supabase:** these calls come from the app's server, so Supabase counts them against the server's
  IP, which all users share. Either raise "sign-ups and sign-ins" and "token refreshes" under
  Authentication → Rate Limits to fit, or turn on IP address forwarding there. Forwarding needs
  the new secret API key on the server; check that RLS still applies before you rely on it.

## Settings checklist

- **SMTP:** Zoho, sending from `contact@cinespace.pro`. Set it up before turning on "Confirm email": the
  built-in sender allows 2 emails an hour.
- **Email templates:** paste all of them from `emails/supabase`, and switch on the four security
  notifications.
- **Email provider:**
  - "Confirm email", "Secure email change" and "Require current password" on;
  - minimum password length 10.
- **CAPTCHA protection:** Turnstile with the secret key. Set `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and
  `TURNSTILE_SECRET_KEY` in the app first.
- **Sessions (Pro plan):** inactivity timeout and maximum session length.
- **URL configuration:**
  - Site URL `https://cinespace.pro`, with no trailing slash.
  - Redirect URLs: `https://cinespace.pro/**`, plus the staging host.
- **Auth Hooks:** Custom Access Token, set as described above.
- **JWT keys:** the ES256 key is the current one, so the server verifies tokens without calling Supabase.
