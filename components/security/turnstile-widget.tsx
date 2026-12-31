"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import * as Sentry from "@sentry/nextjs";
import { createCaptchaWatch, type CaptchaWatch } from "@/lib/security/captcha-watch";

/**
 * Cloudflare Turnstile, the bot check on sign-in, sign-up, password reset and the public forms
 * (docs/auth.md).
 *
 * Without NEXT_PUBLIC_TURNSTILE_SITE_KEY it renders nothing and the forms send no token. That
 * works only while Supabase's CAPTCHA protection and TURNSTILE_SECRET_KEY are also off.
 *
 * The token goes to the server in a hidden `captcha_token` field and through `onToken`. A token is
 * good for one check only, so call `reset()` after every submit that the server refused.
 *
 * When the check fails or never answers, it says so, offers another try and calls `onUnavailable`.
 * The account forms then let people submit without a token: Supabase decides, and refuses it only
 * if its own CAPTCHA protection is on. The public forms keep waiting, because our server always
 * needs a token.
 */

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "";
const SCRIPT_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      theme?: "auto" | "light" | "dark";
      appearance?: "always" | "execute" | "interaction-only";
      "response-field"?: boolean;
      callback?: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: (code?: string) => void;
      "before-interactive-callback"?: () => void;
      "after-interactive-callback"?: () => void;
      "unsupported-callback"?: () => void;
    }
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

/** True when the forms show the check and the server expects a token. */
export function isCaptchaEnabled(): boolean {
  return SITE_KEY !== "";
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!scriptPromise) {
    scriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      const giveUp = () => {
        scriptPromise = null;
        script.remove();
        reject(new Error("Turnstile didn't load"));
      };
      script.onload = () => (window.turnstile ? resolve(window.turnstile) : giveUp());
      script.onerror = giveUp;
      document.head.appendChild(script);
    });
  }
  return scriptPromise;
}

export interface TurnstileHandle {
  /** Asks Cloudflare for a fresh token (the previous one was used or refused). */
  reset(): void;
}

interface TurnstileWidgetProps {
  /** Shown in Cloudflare's analytics, e.g. "login". Letters, digits, "-" and "_" only. */
  action: string;
  onToken?: (token: string | null) => void;
  /** True when the check failed or never answered; false again when it's retried or it passes. */
  onUnavailable?: (unavailable: boolean) => void;
  className?: string;
}

export const TurnstileWidget = forwardRef<TurnstileHandle, TurnstileWidgetProps>(function TurnstileWidget(
  { action, onToken, onUnavailable, className },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const watchRef = useRef<CaptchaWatch | null>(null);
  const onTokenRef = useRef(onToken);
  const onUnavailableRef = useRef(onUnavailable);
  const [token, setToken] = useState("");
  const [failed, setFailed] = useState(false);
  // Goes up with "Try again", which builds the widget (and loads the script, if needed) again.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    onTokenRef.current = onToken;
    onUnavailableRef.current = onUnavailable;
  }, [onToken, onUnavailable]);

  useEffect(() => {
    if (!SITE_KEY || !containerRef.current) return;
    let cancelled = false;
    const markFailed = (value: boolean) => {
      setFailed(value);
      onUnavailableRef.current?.(value);
    };
    const watch = createCaptchaWatch((reason) => {
      if (cancelled) return;
      markFailed(true);
      Sentry.captureMessage("Turnstile check failed", { level: "warning", tags: { action, reason } });
    });
    watchRef.current = watch;
    const report = (value: string | null) => {
      setToken(value ?? "");
      onTokenRef.current?.(value);
      if (value) {
        watch.stop();
        markFailed(false);
      }
    };
    watch.start();

    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !containerRef.current) return;
        widgetIdRef.current = turnstile.render(containerRef.current, {
          sitekey: SITE_KEY,
          action,
          theme: "auto",
          appearance: "interaction-only",
          "response-field": false,
          callback: (value) => report(value),
          "expired-callback": () => report(null),
          "error-callback": (code) => {
            report(null);
            watch.fail(code ?? "error");
          },
          // The person has a challenge to solve: give them all the time they need.
          "before-interactive-callback": () => {
            watch.stop();
            markFailed(false);
          },
          "after-interactive-callback": () => watch.start(),
          "unsupported-callback": () => watch.fail("unsupported"),
        });
      })
      .catch(() => {
        if (!cancelled) watch.fail("script");
      });

    return () => {
      cancelled = true;
      watch.stop();
      if (widgetIdRef.current && window.turnstile) window.turnstile.remove(widgetIdRef.current);
      widgetIdRef.current = null;
    };
  }, [action, attempt]);

  useImperativeHandle(ref, () => ({
    reset() {
      setToken("");
      onTokenRef.current?.(null);
      if (widgetIdRef.current && window.turnstile) {
        watchRef.current?.start();
        window.turnstile.reset(widgetIdRef.current);
      }
    },
  }));

  const retry = () => {
    setToken("");
    setFailed(false);
    onTokenRef.current?.(null);
    onUnavailableRef.current?.(false);
    setAttempt((n) => n + 1);
  };

  if (!SITE_KEY) return null;

  return (
    <div className={className}>
      <div ref={containerRef} />
      <input type="hidden" name="captcha_token" value={token} />
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          The security check didn&apos;t finish. A content blocker or VPN can stop it.{" "}
          <button type="button" onClick={retry} className="font-medium underline underline-offset-2">
            Try again
          </button>
        </p>
      )}
    </div>
  );
});
