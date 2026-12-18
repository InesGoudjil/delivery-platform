"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { toast } from "sonner";
import { inviteWaitlistPeopleAction, rejectWaitlistPeopleAction } from "@/app/actions/admin-waitlist";
import { Button } from "@/components/ui/button";
import { WAITLIST_ROLES, type AdminWaitlistRow } from "@/core/entities/waitlist";
import { AdminDataTable, type AdminTableFilter } from "../../_components/admin-data-table";
import { Pill } from "../../_components/badges";
import { ReasonDialog } from "../../_components/reason-dialog";
import { formatDate, formatDateTime, formatNumber, formatRelative } from "../../_lib/format";
import { PersonActions } from "./person-actions";
import { EMAIL_STATE_LABELS, StatusPill } from "./status-pill";

const FILTERS: AdminTableFilter[] = [
  {
    key: "status",
    label: "Status",
    options: [
      { value: "pending", label: "Waiting" },
      { value: "invited", label: "Invited" },
      { value: "expired", label: "Invite expired" },
      { value: "registered", label: "Signed up" },
      { value: "rejected", label: "Rejected" },
    ],
  },
  { key: "role", label: "Role", options: WAITLIST_ROLES.map((role) => ({ value: role, label: role })) },
  {
    key: "source",
    label: "Added by",
    options: [
      { value: "public", label: "Themselves" },
      { value: "admin", label: "An admin" },
    ],
  },
  {
    key: "email",
    label: "Last email",
    options: [
      { value: "queued", label: "Waiting to send" },
      { value: "sent", label: "Sent" },
      { value: "failed", label: "Failed" },
    ],
  },
];

export function PeopleTable({
  rows,
  total,
  page,
  pageSize,
  sort,
}: {
  rows: AdminWaitlistRow[];
  total: number;
  page: number;
  pageSize: number;
  sort: { key: string; desc: boolean };
}) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [dialog, setDialog] = useState<"invite" | "reject" | null>(null);

  // Only people on screen can be selected: a change of page or filter drops the rest.
  useEffect(() => {
    setSelected((current) => new Set(rows.filter((row) => current.has(row.id)).map((row) => row.id)));
  }, [rows]);

  const chosen = rows.filter((row) => selected.has(row.id));
  const waiting = chosen.filter((row) => row.status === "pending");
  const rejectable = chosen.filter((row) => row.status === "pending" || row.status === "invited");
  const allSelected = rows.length > 0 && chosen.length === rows.length;

  const toggle = (id: string) =>
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const columns: ColumnDef<AdminWaitlistRow, unknown>[] = [
    {
      id: "select",
      header: () => (
        <input
          type="checkbox"
          aria-label="Select everyone on this page"
          className="size-4 accent-primary"
          checked={allSelected}
          onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((row) => row.id)))}
        />
      ),
      meta: { className: "w-10" },
      cell: ({ row }) => (
        <input
          type="checkbox"
          aria-label={`Select ${row.original.email}`}
          className="size-4 accent-primary"
          checked={selected.has(row.original.id)}
          onChange={() => toggle(row.original.id)}
        />
      ),
    },
    {
      id: "position",
      header: "Place",
      meta: { sortKey: "queue", sortFirst: "asc", className: "w-16" },
      cell: ({ row }) => (
        <span className="text-muted-foreground tabular-nums">
          {row.original.position === null ? "—" : formatNumber(row.original.position)}
        </span>
      ),
    },
    {
      id: "person",
      header: "Person",
      meta: { sortKey: "email", sortFirst: "asc", className: "min-w-[220px]" },
      cell: ({ row }) => (
        <div className="min-w-0">
          <Link href={`/admin/waitlist/people/${row.original.id}`} className="font-medium hover:underline">
            {row.original.email}
          </Link>
          <p className="truncate text-xs text-muted-foreground">
            {[row.original.name, row.original.role].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
      ),
    },
    {
      id: "status",
      header: "Status",
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1">
          <StatusPill row={row.original} />
          {row.original.source === "admin" && <Pill>Added by an admin</Pill>}
          {row.original.unsubscribedAt && <Pill>Unsubscribed</Pill>}
          {row.original.adminNote && <Pill title={row.original.adminNote}>Note</Pill>}
        </div>
      ),
    },
    {
      id: "email",
      header: "Last email",
      cell: ({ row }) => {
        const { emailKind, emailState, emailError } = row.original;
        if (!emailKind || !emailState) return <span className="text-xs text-muted-foreground">—</span>;
        return (
          <span
            className={emailState === "failed" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}
            title={emailError ?? undefined}
          >
            {emailKind}, {EMAIL_STATE_LABELS[emailState]}
          </span>
        );
      },
    },
    {
      id: "referrals",
      header: "Referrals",
      meta: { sortKey: "referrals", className: "text-right" },
      cell: ({ row }) => (
        <span className="tabular-nums" title={`Priority ${formatNumber(row.original.priorityScore)}`}>
          {formatNumber(row.original.referralCount)}
        </span>
      ),
    },
    {
      id: "invited",
      header: "Invited",
      meta: { sortKey: "invited_at" },
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground" title={formatDateTime(row.original.invitedAt)}>
          {row.original.invitedAt ? formatRelative(row.original.invitedAt) : "—"}
        </span>
      ),
    },
    {
      id: "joined",
      header: "Joined",
      meta: { sortKey: "created_at" },
      cell: ({ row }) => <span className="text-xs text-muted-foreground">{formatDate(row.original.createdAt)}</span>,
    },
    {
      id: "actions",
      header: () => <span className="sr-only">Actions</span>,
      meta: { className: "w-10 text-right" },
      cell: ({ row }) => <PersonActions person={row.original} />,
    },
  ];

  return (
    <div className="space-y-3">
      {chosen.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm" role="status">
          <span>{formatNumber(chosen.length)} selected</span>
          <Button size="sm" disabled={waiting.length === 0} onClick={() => setDialog("invite")}>
            Invite {formatNumber(waiting.length)}…
          </Button>
          <Button size="sm" variant="outline" disabled={rejectable.length === 0} onClick={() => setDialog("reject")}>
            Reject {formatNumber(rejectable.length)}…
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear selection
          </Button>
        </div>
      )}
      <AdminDataTable
        columns={columns}
        rows={rows}
        total={total}
        page={page}
        pageSize={pageSize}
        getRowId={(row) => row.id}
        search={{ placeholder: "Search by email or name" }}
        filters={FILTERS}
        sort={sort}
        emptyMessage="Nobody matches these filters."
      />
      <ReasonDialog
        open={dialog === "invite"}
        onOpenChange={(open) => setDialog(open ? "invite" : null)}
        title={`Invite ${formatNumber(waiting.length)} ${waiting.length === 1 ? "person" : "people"}?`}
        description="Each gets an invite email. Selected people who aren't waiting are left as they are."
        confirmLabel="Send invites"
        onConfirm={async (reason) => {
          const result = await inviteWaitlistPeopleAction({ ids: waiting.map((row) => row.id), reason });
          if (!result.success) return result.error;
          setSelected(new Set());
          toast.success(`Invited ${formatNumber(result.invitedCount)}. The emails are on their way.`);
        }}
      />
      <ReasonDialog
        open={dialog === "reject"}
        onOpenChange={(open) => setDialog(open ? "reject" : null)}
        title={`Reject ${formatNumber(rejectable.length)} ${rejectable.length === 1 ? "person" : "people"}?`}
        description="They leave the queue, their invite links stop working, and they aren't told. You can restore them later."
        confirmLabel="Reject"
        destructive
        onConfirm={async (reason) => {
          const result = await rejectWaitlistPeopleAction({ ids: rejectable.map((row) => row.id), reason });
          if (!result.success) return result.error;
          setSelected(new Set());
          toast.success(`Rejected ${formatNumber(result.changed)}.`);
        }}
      />
    </div>
  );
}
