"use client";

import { useState } from "react";
import { Laptop, LogOut, Smartphone, Tablet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { UniversalDialog, UniversalDialogAction } from "@/components/ui/universal-dialog";
import { revokeAllOtherSessionsAction, revokeSessionAction, type DeviceSession } from "@/app/actions/sessions";
import { LoadError, Pill, RowSkeleton, SectionShell, formatDay } from "./section-shell";
import type { LoadedControls } from "./use-loaded";

const UNUSED_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
const ICONS = { desktop: Laptop, mobile: Smartphone, tablet: Tablet } as const;

/** Not used for 30 days: most likely forgotten, so worth signing out. */
export function isUnused(session: Pick<DeviceSession, "isCurrent" | "lastActiveAt">, now = Date.now()): boolean {
  return !session.isCurrent && now - new Date(session.lastActiveAt).getTime() > UNUSED_AFTER_MS;
}

function lastActive(session: DeviceSession): string {
  if (session.isCurrent) return "Active now";
  const time = new Date(session.lastActiveAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `Last active ${formatDay(session.lastActiveAt)}, ${time}`;
}

export function DevicesSection({ sessions }: { sessions: LoadedControls<DeviceSession[]> }) {
  const { state, retry, update } = sessions;
  const [signingOut, setSigningOut] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [busyAll, setBusyAll] = useState(false);

  const list = state.status === "ready" ? [...state.data].sort((a, b) => Number(b.isCurrent) - Number(a.isCurrent)) : [];
  const others = list.filter((session) => !session.isCurrent).length;

  const signOutOne = async (session: DeviceSession) => {
    setSigningOut(session.id);
    const res = await revokeSessionAction(session.id).catch(() => ({ success: false, error: undefined }));
    setSigningOut(null);
    if (!res.success) {
      toast.error(res.error || "Couldn't sign that device out. Please try again.");
      return;
    }
    update((current) => current.filter((candidate) => candidate.id !== session.id));
    toast.success(`${session.browser} on ${session.os} was signed out.`);
  };

  const signOutAll = async () => {
    setBusyAll(true);
    const res = await revokeAllOtherSessionsAction().catch(() => ({ success: false, error: undefined }));
    setBusyAll(false);
    if (!res.success) {
      toast.error(res.error || "Couldn't sign out your other devices. Please try again.");
      return;
    }
    setConfirmAll(false);
    update((current) => current.filter((session) => session.isCurrent));
    toast.success("Your other devices were signed out.");
  };

  return (
    <SectionShell
      id="devices"
      title="Devices"
      description="Where you're signed in. If you don't recognise one, sign it out and change your password."
      action={
        others > 0 && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setConfirmAll(true)}
            className="self-start rounded-full text-xs font-semibold cursor-pointer sm:self-auto"
          >
            <LogOut className="mr-1 size-3.5" /> Sign out all others
          </Button>
        )
      }
    >
      {state.status === "loading" ? (
        <RowSkeleton rows={2} />
      ) : state.status === "error" ? (
        <LoadError what="your devices" onRetry={retry} />
      ) : (
        list.map((session) => {
          const Icon = ICONS[session.deviceType] ?? Laptop;
          const place = [session.city, session.country].filter(Boolean).join(", ");
          return (
            <div key={session.id} className="flex items-center justify-between gap-3 p-5 sm:p-6">
              <div className="flex min-w-0 items-start gap-3">
                <div className="shrink-0 rounded-xl border border-border bg-muted p-2 text-muted-foreground" aria-hidden>
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-foreground">
                      {session.browser} on {session.os}
                    </span>
                    {session.isCurrent && <Pill tone="good">This device</Pill>}
                    {isUnused(session) && <Pill tone="warn">Not used for 30 days</Pill>}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {[lastActive(session), place, session.ipAddress && `IP ${session.ipAddress}`].filter(Boolean).join(" · ")}
                  </div>
                  <div className="text-xs text-muted-foreground">Signed in {formatDay(session.createdAt)}</div>
                </div>
              </div>
              {!session.isCurrent && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={signingOut !== null}
                  aria-label={`Sign out ${session.browser} on ${session.os}`}
                  onClick={() => signOutOne(session)}
                  className="shrink-0 rounded-full text-xs font-semibold text-destructive hover:bg-destructive/10 hover:text-destructive cursor-pointer"
                >
                  {signingOut === session.id ? "Signing out..." : "Sign out"}
                </Button>
              )}
            </div>
          );
        })
      )}

      <UniversalDialog
        open={confirmAll}
        onOpenChange={(open) => !busyAll && setConfirmAll(open)}
        size="md"
        variant="destructive"
        icon={<LogOut className="size-5" />}
        title={others === 1 ? "Sign out 1 other device?" : `Sign out ${others} other devices?`}
        footer={
          <>
            <UniversalDialogAction intent="secondary" onClick={() => setConfirmAll(false)} disabled={busyAll}>
              Cancel
            </UniversalDialogAction>
            <UniversalDialogAction intent="danger" onClick={signOutAll} loading={busyAll} loadingText="Signing out...">
              Sign them out
            </UniversalDialogAction>
          </>
        }
      >
        <p className="text-sm text-[#aeaeb4]">You stay signed in here. An upload running on another device will stop.</p>
      </UniversalDialog>
    </SectionShell>
  );
}
