"use client";

import { useState } from "react";
import Link from "next/link";
import { CalendarClock, Lock } from "lucide-react";
import { toast } from "sonner";
import { Skeleton } from "@/components/ui/skeleton";
import { useOptionalEntitlements } from "@/components/providers/entitlements-provider";
import { useWorkspaceRole } from "@/components/providers/workspace-role-provider";
import { updateWorkspaceSecuritySettingsAction } from "@/app/actions/settings";
import { EXTENDED_LINK_EXPIRY_MESSAGE, isExtendedDefaultLinkDays } from "@/lib/security/link-expiry";
import { cn } from "@/lib/utils";
import { LoadError, SectionShell, SettingRow } from "./section-shell";
import type { LoadedControls } from "./use-loaded";

const OPTIONS = [
  { value: 7, label: "7 days" },
  { value: 14, label: "14 days" },
  { value: 30, label: "30 days" },
  { value: 90, label: "90 days" },
  { value: null, label: "Never" },
] as const;

export interface LinkSettings {
  workspaceId: string;
  /** Null: links never expire. */
  defaultLinkDays: number | null;
}

/** The one setting here that's for the whole workspace, not the person. */
export function LinkLifespanSection({ workspaceSlug, settings }: { workspaceSlug: string; settings: LoadedControls<LinkSettings> }) {
  const { canAdmin } = useWorkspaceRole();
  // More than 30 days, or never, needs extended link expiry (Pro and up).
  const canExtend = useOptionalEntitlements()?.can.extendedLinkExpiry ?? false;
  const [saving, setSaving] = useState(false);
  const { state, retry, update } = settings;
  const saved = state.status === "ready" ? state.data.defaultLinkDays : undefined;

  const choose = async (days: number | null) => {
    if (days === saved || saved === undefined) return;
    if (!canExtend && isExtendedDefaultLinkDays(days)) {
      toast.error(`${EXTENDED_LINK_EXPIRY_MESSAGE} Upgrade to unlock.`);
      return;
    }
    const previous = saved;
    update((current) => ({ ...current, defaultLinkDays: days }));
    setSaving(true);
    const res = await updateWorkspaceSecuritySettingsAction(workspaceSlug, { defaultLinkExpirationDays: days }).catch(() => ({
      success: false,
      error: undefined,
    }));
    setSaving(false);
    if (res.success) {
      toast.success("Saved for new links.");
    } else {
      update((current) => ({ ...current, defaultLinkDays: previous }));
      toast.error(res.error || "Couldn't save that. Please try again.");
    }
  };

  return (
    <SectionShell id="workspace" title="Workspace" description="This applies to everyone in this workspace.">
      {state.status === "error" ? (
        <LoadError what="the link settings" onRetry={retry} />
      ) : (
        <SettingRow
          icon={<CalendarClock />}
          title="New client links expire after"
          value={canAdmin ? "You can still change one link in its Share window." : "Only owners and admins can change this."}
        >
          <div role="group" aria-label="New client links expire after" className="mt-4 flex flex-wrap gap-2 sm:pl-[46px]">
            {OPTIONS.map((option) => {
              if (saved === undefined) return <Skeleton key={option.label} className="h-9 w-20 rounded-full" />;
              const selected = option.value === saved;
              const locked = !canExtend && isExtendedDefaultLinkDays(option.value);
              return (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={selected}
                  aria-label={locked ? `${option.label} (needs a higher plan)` : option.label}
                  disabled={saving || !canAdmin}
                  onClick={() => choose(option.value)}
                  className={cn(
                    "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full border px-4 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/60 disabled:cursor-not-allowed",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-muted text-muted-foreground hover:border-primary/50 hover:text-foreground",
                    !selected && !canAdmin && "opacity-60"
                  )}
                >
                  {option.label}
                  {locked && <Lock className="size-3 text-amber-600 dark:text-amber-400" aria-hidden />}
                </button>
              );
            })}
          </div>
          {saved !== undefined && !canExtend && (
            <p className="mt-3 text-xs text-muted-foreground sm:pl-[46px]">
              {isExtendedDefaultLinkDays(saved)
                ? "Your plan gives links 30 days at most, so new links get 30 days. "
                : "Longer than 30 days needs a higher plan. "}
              <Link href={`/${workspaceSlug}/subscription`} className="font-semibold text-primary underline-offset-4 hover:underline">
                See plans
              </Link>
            </p>
          )}
        </SettingRow>
      )}
    </SectionShell>
  );
}
