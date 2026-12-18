import Link from "next/link";
import type { AdminWaitlistStats } from "@/core/entities/waitlist";
import { cn } from "@/lib/utils";
import { KpiCard } from "../../_components/kpi-card";
import { AdminPageHeader } from "../../_components/page-header";
import { formatNumber } from "../../_lib/format";

const TABS = [
  { id: "people", label: "People", href: "/admin/waitlist" },
  { id: "invites", label: "Invites", href: "/admin/waitlist/invites" },
  { id: "broadcasts", label: "Broadcasts", href: "/admin/waitlist/broadcasts" },
  { id: "settings", label: "Settings", href: "/admin/waitlist/settings" },
] as const;

/** Title, tabs and numbers shared by the waitlist's pages. */
export function WaitlistFrame({
  tab,
  stats,
  actions,
  children,
}: {
  tab: (typeof TABS)[number]["id"];
  stats?: AdminWaitlistStats;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto max-w-7xl">
      <AdminPageHeader
        title="Waitlist"
        description="Who's waiting, who's invited, and whether sign-up is open to everyone."
        actions={actions}
      />
      <nav aria-label="Waitlist" className="mb-6 flex gap-1 overflow-x-auto border-b border-border">
        {TABS.map((item) => (
          <Link
            key={item.id}
            href={item.href}
            aria-current={item.id === tab ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap transition-colors",
              item.id === tab ? "border-primary font-medium" : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {stats && (
        <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
          <KpiCard label="Waiting" value={formatNumber(stats.pending)} href="/admin/waitlist?status=pending" />
          <KpiCard
            label="Invited"
            value={formatNumber(stats.invited)}
            hint={stats.expiredInvites > 0 ? `${formatNumber(stats.expiredInvites)} expired` : undefined}
            href="/admin/waitlist?status=invited"
          />
          <KpiCard label="Signed up" value={formatNumber(stats.registered)} href="/admin/waitlist?status=registered" />
          <KpiCard
            label="Invites used"
            value={stats.everInvited > 0 ? `${Math.round((100 * stats.invitesUsed) / stats.everInvited)}%` : "—"}
            hint="Signed up, of everyone invited"
          />
          <KpiCard label="Joined in 7 days" value={formatNumber(stats.joined7d)} hint={`${formatNumber(stats.total)} in all`} />
          <KpiCard
            label="Failed emails"
            value={formatNumber(stats.failedEmails)}
            hint={`${formatNumber(stats.queuedEmails)} waiting to send`}
            tone={stats.failedEmails > 0 ? "warning" : "default"}
            href="/admin/waitlist?email=failed"
          />
        </div>
      )}
      {children}
    </div>
  );
}
