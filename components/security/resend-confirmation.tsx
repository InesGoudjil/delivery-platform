"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import { resendConfirmationAction } from "@/app/actions/auth";

/** Supabase sends one email per address a minute. */
const WAIT_SECONDS = 60;

/**
 * "Send it again" for the sign-up confirmation email, on the sign-up and login forms. It uses the
 * form's own bot check, so the form passes the token and resets the check afterwards.
 */
export function ResendConfirmation({
  email,
  captchaToken,
  waitingForCaptcha,
  onSent,
  justSent = false,
}: {
  email: string;
  captchaToken: string | null;
  waitingForCaptcha: boolean;
  /** The token was used: reset the bot check. */
  onSent: () => void;
  /** The first email has only just gone out (right after signing up). */
  justSent?: boolean;
}) {
  const [wait, setWait] = useState(justSent ? WAIT_SECONDS : 0);
  const [result, setResult] = useState<{ error?: string | null; success?: string | null } | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    if (wait === 0) return;
    const timer = setTimeout(() => setWait((seconds) => seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const send = () => {
    const formData = new FormData();
    formData.set("email", email);
    if (captchaToken) formData.set("captcha_token", captchaToken);
    startTransition(async () => {
      try {
        const res = await resendConfirmationAction(null, formData);
        setResult(res);
        if (res.success) setWait(WAIT_SECONDS);
      } catch {
        setResult({ error: "We couldn't send the email. Check your connection and try again." });
      }
      onSent();
    });
  };

  return (
    <div className="space-y-1 text-sm">
      <p className="text-muted-foreground">
        No email after a few minutes? Check your spam folder.{" "}
        <button
          type="button"
          onClick={send}
          disabled={isPending || wait > 0 || waitingForCaptcha}
          className="inline-flex items-center gap-1.5 font-medium text-foreground underline underline-offset-4 disabled:no-underline disabled:opacity-60"
        >
          {isPending && <Loader2 aria-hidden className="size-3.5 animate-spin" />}
          {wait > 0 ? `Send it again in ${wait}s` : "Send it again"}
        </button>
      </p>
      {result && (
        <p role="status" className={result.error ? "text-destructive" : "text-emerald-600 dark:text-emerald-400"}>
          {result.error || result.success}
        </p>
      )}
    </div>
  );
}
