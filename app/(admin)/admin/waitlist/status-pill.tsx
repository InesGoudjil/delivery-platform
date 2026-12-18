import type { AdminWaitlistRow, WaitlistMessageState } from "@/core/entities/waitlist";
import { Pill } from "../../_components/badges";

export function isExpired(row: Pick<AdminWaitlistRow, "status" | "inviteExpiresAt">): boolean {
  return row.status === "invited" && row.inviteExpiresAt !== null && Date.parse(row.inviteExpiresAt) <= Date.now();
}

export function StatusPill({ row }: { row: Pick<AdminWaitlistRow, "status" | "inviteExpiresAt"> }) {
  if (isExpired(row)) return <Pill tone="warning">Invite expired</Pill>;
  if (row.status === "registered") return <Pill tone="success">Signed up</Pill>;
  if (row.status === "invited") return <Pill tone="primary">Invited</Pill>;
  if (row.status === "rejected") return <Pill tone="danger">Rejected</Pill>;
  return <Pill>Waiting</Pill>;
}

export const EMAIL_STATE_LABELS: Record<WaitlistMessageState, string> = {
  queued: "waiting to send",
  sending: "sending",
  sent: "sent",
  failed: "failed",
  cancelled: "cancelled",
};
