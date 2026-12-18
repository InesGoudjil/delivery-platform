"use client";

import { useId, useRef, useState, useTransition, type RefObject } from "react";
import Link from "next/link";
import { ArrowRight, Check } from "lucide-react";
import { checkWaitlistStatusAction, joinWaitlistAction } from "@/app/actions/waitlist";
import { TurnstileWidget, isCaptchaEnabled, type TurnstileHandle } from "@/components/security/turnstile-widget";
import { Button } from "@/components/ui/button";
import { WAITLIST_ROLES, type WaitlistRole } from "@/core/entities/waitlist";
import { trackLead } from "@/lib/meta/pixel";
import "./waitlist.css";

type View = "join" | "status" | "joined" | "emailed";

/**
 * The waitlist form, on the page and in the landing page's dialog. What it shows after a submit is
 * the same whether or not the address was on the list: the place and referral link go by email.
 */
export function WaitlistForm({
  referralCode = "",
  joinsOpen = true,
  emailRef,
  footer,
}: {
  referralCode?: string;
  joinsOpen?: boolean;
  emailRef?: RefObject<HTMLInputElement | null>;
  /** Below the form and the thank-you, such as how many people are waiting. */
  footer?: React.ReactNode;
}) {
  const id = useId();
  const [view, setView] = useState<View>(joinsOpen ? "join" : "status");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<WaitlistRole>("Filmmaker");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // Bot check; the server verifies the token, which works once.
  const captchaRef = useRef<TurnstileHandle>(null);
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);

  function show(next: View) {
    setError(null);
    setCaptchaToken(null); // The widget's action follows the view, and a token only fits its own action.
    setView(next);
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const joining = view === "join";
    const formData = new FormData(event.currentTarget);
    if (captchaToken) formData.set("captcha_token", captchaToken);
    setError(null);

    startTransition(async () => {
      try {
        const result = joining ? await joinWaitlistAction(formData) : await checkWaitlistStatusAction(formData);
        if (!result.success) {
          setError(result.error ?? "Something went wrong. Please try again.");
          return;
        }
        if (joining && result.eventId) trackLead({ email, eventId: result.eventId });
        show(joining ? "joined" : "emailed");
      } catch {
        setError("We couldn't reach the server. Please try again.");
      } finally {
        captchaRef.current?.reset();
      }
    });
  }

  if (view === "joined" || view === "emailed") {
    return (
      <div className="wl-success" role="status">
        <div className="wl-check">
          <Check size={30} strokeWidth={2.6} aria-hidden />
        </div>
        <h2>{view === "joined" ? "Check your inbox." : "Look for our email."}</h2>
        <p>
          {view === "joined" ? (
            <>
              Check your inbox to confirm your spot. We&apos;re sending a link to <b>{email}</b>. You&apos;re on the list once you open it.
            </>
          ) : (
            <>
              If <b>{email}</b> is on the list, we&apos;ve emailed its place. We send that at most once a day.
            </>
          )}
        </p>
        {footer}
        <Button
          variant="ghost"
          className="wl-ghost h-auto"
          onClick={() => {
            setEmail("");
            setName("");
            show(joinsOpen ? "join" : "status");
          }}
        >
          Use another email
        </Button>
      </div>
    );
  }

  const joining = view === "join";
  return (
    <form onSubmit={handleSubmit}>
      {!joinsOpen && (
        <p className="wl-closed">The waitlist is closed to new people right now. Already on it? We can email you your place.</p>
      )}
      {joining && (
        <>
          {/* Honeypot: people don't see it, bots fill it in. */}
          <div aria-hidden style={{ position: "absolute", left: "-9999px" }}>
            <input type="text" name="hp_field" tabIndex={-1} autoComplete="off" aria-hidden="true" />
          </div>
          <input type="hidden" name="referralCode" value={referralCode} />
          <div className="wl-field">
            <label htmlFor={`${id}-name`}>
              Name <span className="opt">(optional)</span>
            </label>
            <input
              id={`${id}-name`}
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your name"
              autoComplete="name"
              maxLength={100}
            />
          </div>
        </>
      )}

      <div className="wl-field">
        <label htmlFor={`${id}-email`}>Email</label>
        <input
          id={`${id}-email`}
          ref={emailRef}
          name="email"
          type="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@studio.com"
          autoComplete="email"
          aria-describedby={error ? `${id}-error` : undefined}
        />
      </div>

      {joining && (
        <div className="wl-field" role="group" aria-labelledby={`${id}-role`}>
          <label id={`${id}-role`}>I&apos;m a…</label>
          <input type="hidden" name="role" value={role} />
          <div className="wl-roles">
            {WAITLIST_ROLES.map((option) => (
              <Button
                key={option}
                type="button"
                variant="ghost"
                aria-pressed={role === option}
                className={"wl-role h-auto " + (role === option ? "on" : "")}
                onClick={() => setRole(option)}
              >
                {option}
              </Button>
            ))}
          </div>
        </div>
      )}

      {error && (
        <div className="wl-err" id={`${id}-error`} role="alert">
          {error}
        </div>
      )}

      <TurnstileWidget ref={captchaRef} action={view === "join" ? "waitlist" : "waitlist-status"} onToken={setCaptchaToken} />

      <Button type="submit" className="wl-cta h-auto" disabled={pending || !email || (isCaptchaEnabled() && !captchaToken)}>
        {pending ? (
          "One moment…"
        ) : (
          <>
            {joining ? "Join the waitlist" : "Email me my place"} <ArrowRight size={17} aria-hidden />
          </>
        )}
      </Button>

      {joining && (
        <p className="wl-consent">
          By joining you agree to get emails from CineSpace about the waitlist and the launch. Unsubscribe any time.{" "}
          <Link href="/privacy">Privacy policy</Link>
        </p>
      )}
      {joinsOpen && (
        <Button type="button" variant="ghost" className="wl-ghost h-auto" onClick={() => show(joining ? "status" : "join")}>
          {joining ? "Already joined? Get your place by email" : "Back to joining"}
        </Button>
      )}
      {footer}
    </form>
  );
}
