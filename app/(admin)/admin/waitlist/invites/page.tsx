import { requirePlatformAdminPage } from "@/core/admin/context";
import { WAITLIST_ROLES } from "@/core/entities/waitlist";
import { AdminLoadError } from "../../../_components/page-header";
import { attempt } from "../../../_lib/data";
import { WaitlistFrame } from "../waitlist-frame";
import { InvitesClient } from "./invites-client";

export const metadata = { title: "Waitlist invites" };

export default async function AdminWaitlistInvitesPage({
  searchParams,
}: {
  searchParams: Promise<{ n?: string | string[]; role?: string | string[] }>;
}) {
  const admin = await requirePlatformAdminPage("/admin/waitlist/invites");
  const params = await searchParams;
  const limit = Math.min(500, Math.max(1, Math.floor(Number(params.n)) || 10));
  const role = WAITLIST_ROLES.find((option) => option === params.role) ?? null;
  const repo = admin.services.waitlist.admin;

  const loaded = await attempt(() =>
    Promise.all([
      repo.getMetrics(),
      repo.list({ status: "pending", role, sort: "queue", limit, offset: 0 }),
      repo.list({ status: "invited", sort: "invited_at", desc: true, limit: 100, offset: 0 }),
      repo.list({ emailState: "failed", sort: "created_at", desc: true, limit: 100, offset: 0 }),
    ])
  );
  if (!loaded.ok) {
    return (
      <WaitlistFrame tab="invites">
        <AdminLoadError what="the invites" error={loaded.error} />
      </WaitlistFrame>
    );
  }
  const [stats, next, invited, failed] = loaded.value;

  return (
    <WaitlistFrame tab="invites" stats={stats}>
      <InvitesClient
        limit={limit}
        role={role}
        next={next.rows}
        waiting={next.total}
        invited={invited.rows}
        failed={failed.rows}
        failedEmails={stats.failedEmails}
      />
    </WaitlistFrame>
  );
}
