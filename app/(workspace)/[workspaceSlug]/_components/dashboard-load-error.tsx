"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shown instead of the dashboard's numbers when the rooms couldn't be read. */
export function DashboardLoadError() {
  const router = useRouter();
  const [retrying, startTransition] = useTransition();

  return (
    <div role="alert" className="glass-card rounded-2xl p-8 flex flex-col items-center text-center gap-3">
      <AlertCircle className="size-6 text-red-700 dark:text-red-400" />
      <div className="space-y-1">
        <h2 className="text-base font-bold font-heading text-foreground">
          We couldn&apos;t load your delivery rooms
        </h2>
        <p className="text-sm text-muted-foreground">Your rooms and files aren&apos;t affected. Try again in a moment.</p>
      </div>
      <Button
        type="button"
        variant="outline"
        disabled={retrying}
        onClick={() => startTransition(() => router.refresh())}
      >
        <RefreshCw className="size-4" />
        {retrying ? "Trying again…" : "Try again"}
      </Button>
    </div>
  );
}
