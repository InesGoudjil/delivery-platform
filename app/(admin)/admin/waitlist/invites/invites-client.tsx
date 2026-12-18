"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Send } from "lucide-react";
import { toast } from "sonner";
import { inviteWaitlistPeopleAction, inviteWaitlistCohortAction, retryWaitlistEmailsAction } from "@/app/actions/admin-waitlist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { AdminWaitlistRow, WaitlistRole } from "@/core/entities/waitlist";
import { AdminSection } from "../../../_components/page-header";
import { ReasonDialog } from "../../../_components/reason-dialog";
import { formatDateTime, formatNumber } from "../../../_lib/format";
import { PersonActions } from "../person-actions";
import { RoleSelect } from "../role-select";
import { StatusPill, isExpired } from "../status-pill";

/** Up to here, exactly the people previewed are invited; larger groups go by the queue's order. */
const EXACT_MAX = 100;

export function InvitesClient({
  limit,
  role,
  next,
  waiting,
  invited,
  failed,
  failedEmails,
}: {
  limit: number;
  role: WaitlistRole | null;
  next: AdminWaitlistRow[];
  waiting: number;
  invited: AdminWaitlistRow[];
  failed: AdminWaitlistRow[];
  failedEmails: number;
}) {
  const router = useRouter();
  const [size, setSize] = useState(String(limit));
  const [dialog, setDialog] = useState<"invite" | "retry" | null>(null);

  function show(nextSize: string, nextRole: WaitlistRole | null) {
    const count = Math.min(500, Math.max(1, Math.floor(Number(nextSize)) || 10));
    setSize(String(count));
    router.replace(`/admin/waitlist/invites?n=${count}${nextRole ? `&role=${encodeURIComponent(nextRole)}` : ""}`, { scroll: false });
  }

  const exact = next.length <= EXACT_MAX;
  // Expired last-chance ones first: the ones to act on.
  const outstanding = [...invited].sort((a, b) => (a.inviteExpiresAt ?? "9").localeCompare(b.inviteExpiresAt ?? "9"));

  return (
    <div className="space-y-6">
      <AdminSection
        title="Invite the next group"
        description={`${formatNumber(waiting)} waiting${role ? ` as ${role}` : ""}. Highest priority first, then who joined first.`}
      >
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            show(size, role);
          }}
        >
          <label htmlFor="cohort-size" className="text-sm">
            Next
          </label>
          <Input
            id="cohort-size"
            type="number"
            min={1}
            max={500}
            className="h-8 w-20"
            value={size}
            onChange={(event) => setSize(event.target.value)}
          />
          <RoleSelect value={role} onChange={(value) => show(size, value)} />
          <Button type="submit" size="sm" variant="outline">
            Preview
          </Button>
          <Button type="button" size="sm" disabled={next.length === 0 || size !== String(limit)} onClick={() => setDialog("invite")}>
            <Send className="size-4" /> Invite these {formatNumber(next.length)}…
          </Button>
        </form>
        {next.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">Nobody matching is waiting.</p>
        ) : (
          <ol className="mt-4 max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border text-sm">
            {next.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 px-3 py-1.5">
                <span className="truncate">
                  <span className="mr-2 text-muted-foreground tabular-nums">{row.position}</span>
                  {row.email}
                </span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {row.role ?? "—"} · {formatNumber(row.referralCount)} referrals
                </span>
              </li>
            ))}
          </ol>
        )}
      </AdminSection>

      <AdminSection
        title="Emails that failed"
        description="Each was tried five times. Retrying starts over with every failed waitlist email."
        actions={
          <Button size="sm" variant="outline" disabled={failedEmails === 0} onClick={() => setDialog("retry")}>
            Retry {formatNumber(failedEmails)}…
          </Button>
        }
      >
        {failed.length === 0 ? (
          <p className="text-sm text-muted-foreground">{failedEmails === 0 ? "None." : "Only older emails failed: see each person's page."}</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {failed.map((row) => (
              <li key={row.id}>
                <Link href={`/admin/waitlist/people/${row.id}`} className="hover:underline">
                  {row.email}
                </Link>{" "}
                <span className="text-xs text-muted-foreground">
                  {row.emailKind}: {row.emailError ?? "no reason given"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </AdminSection>

      <AdminSection title="Outstanding invites" description="Soonest to expire first. The latest 100.">
        {outstanding.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invites are waiting to be used.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {outstanding.map((row) => (
              <li key={row.id} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0">
                  <Link href={`/admin/waitlist/people/${row.id}`} className="block truncate hover:underline">
                    {row.email}
                  </Link>
                  <span className="text-xs text-muted-foreground">
                    {row.inviteExpiresAt
                      ? `${isExpired(row) ? "Expired" : "Expires"} ${formatDateTime(row.inviteExpiresAt)}`
                      : "The email hasn't gone out yet"}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <StatusPill row={row} />
                  <PersonActions person={row} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </AdminSection>

      <ReasonDialog
        open={dialog === "invite"}
        onOpenChange={(open) => setDialog(open ? "invite" : null)}
        title={`Invite ${formatNumber(next.length)} ${next.length === 1 ? "person" : "people"}?`}
        description={
          exact
            ? "Exactly the people in the preview get an invite email. Sent emails can't be called back."
            : "The front of the queue gets invite emails. With a group this large it can differ slightly from the preview if the queue moves meanwhile."
        }
        confirmLabel="Send invites"
        onConfirm={async (reason) => {
          const result = exact
            ? await inviteWaitlistPeopleAction({ ids: next.map((row) => row.id), reason })
            : await inviteWaitlistCohortAction({ limit, role, reason });
          if (!result.success) return result.error;
          toast.success(`Invited ${formatNumber(result.invitedCount)}. The emails are on their way.`);
        }}
      />
      <ReasonDialog
        open={dialog === "retry"}
        onOpenChange={(open) => setDialog(open ? "retry" : null)}
        title={`Retry ${formatNumber(failedEmails)} failed emails?`}
        confirmLabel="Retry"
        onConfirm={async (reason) => {
          const result = await retryWaitlistEmailsAction({ reason });
          if (!result.success) return result.error;
          toast.success(`${formatNumber(result.retried)} emails will be tried again.`);
        }}
      />
    </div>
  );
}
