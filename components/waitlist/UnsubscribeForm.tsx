"use client";

import { useState, useTransition } from "react";
import { unsubscribeWaitlistAction } from "@/app/actions/waitlist";
import { Button } from "@/components/ui/button";

export function UnsubscribeForm({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(token ? null : "This unsubscribe link isn't complete.");
  const [pending, startTransition] = useTransition();

  return (
    <div className="w-full max-w-md space-y-4 rounded-2xl border border-white/10 bg-[#0e0e12] p-6 text-center" aria-live="polite">
      <h1 className="text-xl font-bold">{done ? "You're unsubscribed" : "Unsubscribe from CineSpace news"}</h1>
      <p className="text-sm text-white/70">
        {done
          ? "You won't get news or reminders. You keep your place, and we'll still email your invite."
          : "You'll stop getting news and reminders. You keep your place on the waitlist, and we'll still email your invite."}
      </p>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      {!done && token && (
        <Button
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              setError(null);
              const result = await unsubscribeWaitlistAction(token);
              if (result.success) setDone(true);
              else setError(result.error ?? "Something went wrong.");
            })
          }
        >
          {pending ? "Unsubscribing…" : "Unsubscribe"}
        </Button>
      )}
    </div>
  );
}
