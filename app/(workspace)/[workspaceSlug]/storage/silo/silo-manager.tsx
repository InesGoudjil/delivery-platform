"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { TypographyH1, TypographyMuted } from "@/components/ui/typography";
import { setSiloCancellationAction } from "@/app/actions/silo";
import { SiloDialog, type SiloDialogMode } from "@/components/silo/silo-dialog";
import type { SiloActivity, SiloBilling, SiloListItem, SiloUsage } from "@/core/repositories/silo.repository";
import { SILO_MAX_TB, SILO_PRICE_CENTS } from "@/lib/billing/plan-copy";
import { formatUsd } from "@/lib/billing/price";
import { TB, formatBytes } from "@/lib/silo/copy";

interface SiloManagerProps {
  workspaceId: string;
  workspaceSlug: string;
  usage: SiloUsage;
  items: SiloListItem[];
  billing: SiloBilling;
  /** Empty for members who don't manage the workspace. */
  activity: SiloActivity[];
  isOwner: boolean;
  onSale: boolean;
  planAllows: boolean;
  canManage: boolean;
}

const DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Asia/Dubai" });
const day = (value: string) => DATE.format(new Date(value));

const ACTIVITY: Record<SiloActivity["action"], string> = {
  archive_started: "asked to archive",
  archived: "Archived",
  archive_failed: "The archive didn't work",
  restore_started: "asked to restore",
  restored: "Restored",
  restore_failed: "The restore didn't work",
  deleted: "deleted for good",
};
const TIME = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Dubai" });

/** People start and delete; the rest happens by itself. */
function activityText(event: SiloActivity): string {
  const words = ACTIVITY[event.action];
  return event.action.endsWith("_started") || event.action === "deleted" ? `${event.actor ?? "Someone"} ${words}` : words;
}

function stateOf(item: SiloListItem): string {
  if (item.silo_status === "archiving") return "Moving in";
  if (item.silo_status === "restoring") return item.job_state === "waiting" ? "Coming back, within 48 hours" : "Coming back";
  if (item.silo_status === "archived") return item.job_state === "cleanup" ? "Finishing" : "Archived";
  return "Not archived";
}

export function SiloManager({ workspaceId, workspaceSlug, usage, items, billing, activity, isOwner, onSale, planAllows, canManage }: SiloManagerProps) {
  const router = useRouter();
  const { paid } = billing;
  const paidTb = paid?.tb ?? 0;
  const paymentFailed = Boolean(paid && !["active", "trialing"].includes(paid.status));
  // Storage we gave is the total, so buying on top of it would add nothing.
  const canBuyMore = isOwner && onSale && planAllows && billing.grantedTb === null && !paymentFailed;
  const canChange = canBuyMore || (isOwner && paidTb > 1 && !paymentFailed);
  const maxTb = canBuyMore ? SILO_MAX_TB : paidTb;
  const [tb, setTb] = useState(Math.max(1, paidTb));
  const [cancelling, setCancelling] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const [search, setSearch] = useState("");
  const [dialog, setDialog] = useState<{ mode: SiloDialogMode; item: SiloListItem } | null>(null);
  const [now] = useState(() => Date.now());

  const used = usage.usedBytes + usage.reservedBytes;
  const percent = usage.capacityBytes > 0 ? Math.min(100, Math.round((used / usage.capacityBytes) * 100)) : 0;
  const over = usage.capacityBytes > 0 && used > usage.capacityBytes;
  const restoresLeft = Math.max(0, usage.allowanceBytes - usage.restoredBytes);
  const lockAt = usage.lapsedAt ? new Date(usage.lapsedAt).getTime() + 90 * 86_400_000 : null;
  const shown = items.filter((item) => item.title.toLowerCase().includes(search.trim().toLowerCase()));

  // Projects move in the background: the list follows by itself while one does.
  const moving = items.some((item) => item.silo_status === "archiving" || item.silo_status === "restoring" || item.job_state === "cleanup");
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => !document.hidden && router.refresh(), 10_000);
    return () => clearInterval(timer);
  }, [moving, router]);

  const buy = async (confirmed: boolean) => {
    setPending(true);
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, workspaceSlug, type: "silo", tb, confirmed }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "That didn't work.");
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      if (data.action === "confirm") {
        setConfirming(true);
        return;
      }
      setConfirming(false);
      toast.success(`You have ${tb} TB of Silo storage.`);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setPending(false);
    }
  };

  const setCancellation = async (cancel: boolean) => {
    setPending(true);
    try {
      const result = await setSiloCancellationAction(workspaceId, cancel);
      if (!result.success) throw new Error(result.error);
      setCancelling(false);
      toast.success(!cancel ? "Your Silo storage will renew." : paymentFailed ? "Your Silo storage has ended." : "Your Silo storage won't renew.");
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "That didn't work.");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="space-y-2 border-b border-border pb-6">
        <Link href={`/${workspaceSlug}/storage`} className="text-xs text-muted-foreground hover:underline">
          ← Storage
        </Link>
        <TypographyH1 className="text-2xl sm:text-3xl font-bold font-heading">The Silo</TypographyH1>
        <TypographyMuted className="text-sm">Finished projects, kept safe and out of your active storage.</TypographyMuted>
      </div>

      {lockAt && used > 0 && (
        <div role="status" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          {lockAt > now
            ? `Your Silo storage has ended. You can restore your projects until ${day(new Date(lockAt).toISOString())}, or renew to keep them here.`
            : "Your Silo storage has ended, and your projects are locked. Renew to open them again."}
        </div>
      )}

      {paymentFailed && (
        <div role="status" className="rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          The last payment for your Silo storage didn&apos;t go through.{" "}
          {isOwner ? (
            <>
              Update your card in{" "}
              <Link href={`/${workspaceSlug}/subscription`} className="underline">
                billing
              </Link>{" "}
              to keep it.
            </>
          ) : (
            "Ask the owner of this workspace to update the card."
          )}
        </div>
      )}
      {over && (
        <div role="status" className="rounded-xl border border-border bg-muted p-4 text-sm">
          You use {formatBytes(used)} of {formatBytes(usage.capacityBytes)}. Your projects are safe, but you can&apos;t archive more until you
          restore some, delete some or get more storage.
        </div>
      )}

      <Card className="gap-4 p-5 hover:translate-y-0">
        <div className="space-y-1.5">
          <div className="flex justify-between gap-4 text-sm">
            <span>Silo storage</span>
            <span className="text-muted-foreground">
              {formatBytes(used)} of {formatBytes(usage.capacityBytes)}
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Silo storage used"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full bg-primary" style={{ width: `${percent}%` }} />
          </div>
        </div>
        <div className="flex justify-between gap-4 text-sm">
          <span>Free restores left this year</span>
          <span className="text-muted-foreground">
            {formatBytes(restoresLeft)} of {formatBytes(usage.allowanceBytes)}
          </span>
        </div>

        {billing.grantedTb !== null && (
          <p className="border-t border-border pt-4 text-sm">
            CineSpace gave you {billing.grantedTb} TB of Silo storage.
            {paid && " You pay for an add-on that isn't needed for it: you can cancel it."}
          </p>
        )}
        {paid && (
          <div className="space-y-3 border-t border-border pt-4 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span>
                {paidTb} TB paid by the year
                {paid.cancelAt
                  ? `, ends on ${day(paid.cancelAt)}.`
                  : paymentFailed || !paid.renewsAt
                    ? "."
                    : `, renews on ${day(paid.renewsAt)}.`}
              </span>
              {isOwner &&
                (paid.cancelAt && !paymentFailed ? (
                  <Button size="sm" variant="outline" onClick={() => setCancellation(false)} disabled={pending}>
                    Keep my storage
                  </Button>
                ) : (
                  !cancelling && (
                    <Button size="sm" variant="ghost" onClick={() => setCancelling(true)} disabled={pending}>
                      Cancel storage
                    </Button>
                  )
                ))}
            </div>
            {cancelling && (
              <div className="space-y-3">
                <p>
                  {paymentFailed
                    ? "Your Silo storage ends now, and the failed payment isn't tried again."
                    : paid.renewsAt
                      ? `You keep your storage until ${day(paid.renewsAt)}, and nothing more is charged.`
                      : "You keep your storage until the end of your paid year, and nothing more is charged."}
                  {billing.grantedTb === null &&
                    " Projects still in The Silo can be restored for 90 days after that, then they are locked until you renew. Nothing is deleted."}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="destructive" onClick={() => setCancellation(true)} disabled={pending}>
                    Yes, cancel it
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setCancelling(false)} disabled={pending}>
                    Go back
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}

        {canChange && (
          <div className="space-y-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-sm">
                <span className="block">Storage in TB</span>
                <Input
                  type="number"
                  min={1}
                  max={maxTb}
                  value={tb}
                  onChange={(event) => {
                    setConfirming(false);
                    setTb(Math.min(maxTb, Math.max(1, Math.floor(Number(event.target.value)) || 1)));
                  }}
                  className="w-24"
                />
              </label>
              <span className="pb-1.5 text-sm">{formatUsd(tb * SILO_PRICE_CENTS)} a year</span>
              <Button onClick={() => buy(false)} disabled={pending || (paid !== null && tb === paidTb)}>
                {paid ? "Change" : "Buy"}
              </Button>
            </div>
            {confirming && (
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span>
                  {tb > paidTb
                    ? `Going to ${tb} TB charges your card now, for the rest of your year.`
                    : `Going to ${tb} TB credits the difference to your next bill.`}
                  {tb > paidTb && paid?.cancelAt && " It will renew again."}
                </span>
                <Button size="sm" onClick={() => buy(true)} disabled={pending}>
                  Confirm
                </Button>
              </div>
            )}
          </div>
        )}
        {!planAllows && (
          <p className="border-t border-border pt-4 text-sm">
            The Silo comes with the 16mm, 35mm and 70mm plans.{" "}
            <Link href={`/${workspaceSlug}/subscription`} className="underline">
              See the plans
            </Link>
          </p>
        )}
      </Card>

      {items.length > 3 && (
        <Input aria-label="Search projects" placeholder="Search projects" value={search} onChange={(e) => setSearch(e.target.value)} />
      )}
      {shown.length === 0 ? (
        <TypographyMuted className="text-sm">
          {items.length === 0 ? "Nothing here yet. Open a finished project and choose Archive to The Silo." : "No project with that name."}
        </TypographyMuted>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {shown.map((item) => (
            <li key={item.delivery_id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0 space-y-1">
                <Link href={`/${workspaceSlug}/deliveries/${item.delivery_id}`} className="block truncate font-semibold hover:underline">
                  {item.title}
                </Link>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="outline">{stateOf(item)}</Badge>
                  <span>{formatBytes(Number(item.bytes))}</span>
                  {item.silo_status === "archived" && item.archived_at && <span>since {day(item.archived_at)}</span>}
                </div>
                {item.job_message && <p className="text-xs text-destructive">{item.job_message}</p>}
              </div>
              {canManage && item.silo_status === "archived" && item.job_state !== "cleanup" && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => setDialog({ mode: "restore", item })}>
                    Restore
                  </Button>
                  <Button size="sm" variant="ghost" className="text-destructive" onClick={() => setDialog({ mode: "delete", item })}>
                    Delete
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {activity.length > 0 && (
        <section aria-labelledby="silo-activity" className="space-y-3">
          <h2 id="silo-activity" className="text-sm font-semibold">
            Activity
          </h2>
          <ul className="space-y-2 text-sm">
            {activity.map((event) => (
              <li key={event.id} className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
                <span className="min-w-0 break-words">
                  {activityText(event)}: {event.title} ({formatBytes(Number(event.bytes))})
                </span>
                <time dateTime={event.created_at} className="shrink-0 text-xs text-muted-foreground">
                  {TIME.format(new Date(event.created_at))}
                </time>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SiloDialog
        mode={dialog?.mode ?? null}
        deliveryId={dialog?.item.delivery_id ?? ""}
        title={dialog?.item.title ?? ""}
        workspaceSlug={workspaceSlug}
        onClose={() => setDialog(null)}
        onStarted={() => router.refresh()}
      />
    </div>
  );
}
