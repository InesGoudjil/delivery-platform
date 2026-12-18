"use client";

import { useState, useTransition } from "react";
import { confirmWaitlistAction, type WaitlistConfirmState } from "@/app/actions/waitlist";
import { Button } from "@/components/ui/button";
import { copyToClipboard } from "@/lib/clipboard";

/** The confirmation page's button, and what shows after it: their place and their referral link. */
export function ConfirmForm({ token }: { token: string }) {
  const [confirmed, setConfirmed] = useState<WaitlistConfirmState | null>(null);
  const [error, setError] = useState<string | null>(token ? null : "This confirmation link isn't complete.");
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  return (
    <div className="w-full max-w-md space-y-4 rounded-2xl border border-white/10 bg-[#0e0e12] p-6 text-center" aria-live="polite">
      <h1 className="text-xl font-bold">{confirmed ? "You're on the list" : "Confirm your spot"}</h1>
      {confirmed ? (
        <>
          <p className="text-sm text-white/70">
            {typeof confirmed.position === "number"
              ? `You're number ${confirmed.position} in the queue. We'll email your invite when it's your turn.`
              : "Your address is confirmed. We'll email you when there's news."}
          </p>
          {confirmed.referralLink && (
            <div className="space-y-2">
              <p className="text-sm text-white/70">Move up the queue each time someone joins with your link:</p>
              <p className="break-all rounded-lg border border-white/10 bg-black/30 p-2 text-xs text-white/80">{confirmed.referralLink}</p>
              <Button
                variant="outline"
                onClick={async () => {
                  const done = await copyToClipboard(confirmed.referralLink ?? "", "your referral link");
                  setCopied(done);
                  if (done) setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? "Copied" : "Copy your link"}
              </Button>
            </div>
          )}
        </>
      ) : (
        <p className="text-sm text-white/70">
          One click, and your address is confirmed. Until then you aren&apos;t on the CineSpace waitlist.
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      {!confirmed && token && (
        <Button
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const result = await confirmWaitlistAction(token);
              if (result.success) setConfirmed(result);
              else setError(result.error ?? "Something went wrong.");
            })
          }
        >
          {pending ? "Confirming…" : "Confirm your spot"}
        </Button>
      )}
    </div>
  );
}
