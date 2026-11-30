import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePlatformAdminPage } from "@/core/admin/context";
import { AdminLoadError, AdminPageHeader, AdminSection } from "../../../../_components/page-header";
import { attempt } from "../../../../_lib/data";
import { formatDateTime, formatNumber } from "../../../../_lib/format";
import { idFrom } from "../../../../_lib/search-params";
import { PersonActions } from "../../person-actions";
import { EMAIL_STATE_LABELS, StatusPill } from "../../status-pill";

export const metadata = { title: "Waitlist person" };

export default async function AdminWaitlistPersonPage({ params }: { params: Promise<{ id: string }> }) {
  const id = idFrom((await params).id);
  if (!id) notFound();
  const admin = await requirePlatformAdminPage(`/admin/waitlist/people/${id}`);
  const repo = admin.services.waitlist.admin;
  const loaded = await attempt(() => Promise.all([repo.get(id), repo.listMessages(id), repo.listReferred(id)]));
  if (!loaded.ok) {
    return (
      <div className="mx-auto max-w-4xl">
        <AdminPageHeader title="Waitlist" backHref="/admin/waitlist" backLabel="Waitlist" />
        <AdminLoadError what="this person" error={loaded.error} />
      </div>
    );
  }
  const [person, messages, referred] = loaded.value;
  if (!person) notFound();

  const facts: [string, React.ReactNode][] = [
    ["Status", <StatusPill key="status" row={person} />],
    ["Place in the queue", person.position === null ? "—" : formatNumber(person.position)],
    ["Priority", formatNumber(person.priorityScore)],
    ["Role", person.role ?? "—"],
    ["Added by", person.source === "admin" ? "An admin" : "Themselves"],
    ["Joined", formatDateTime(person.createdAt)],
    ["Invited", formatDateTime(person.invitedAt)],
    ["Invite works until", formatDateTime(person.inviteExpiresAt)],
    ["Signed up", formatDateTime(person.registeredAt)],
    [
      "Account",
      person.registeredUserId ? (
        <Link key="account" href={`/admin/users/${person.registeredUserId}`} className="underline underline-offset-2">
          Open user page
        </Link>
      ) : (
        "—"
      ),
    ],
    [
      "Referred by",
      person.referredById ? (
        <Link key="referrer" href={`/admin/waitlist/people/${person.referredById}`} className="underline underline-offset-2">
          {person.referredByEmail}
        </Link>
      ) : (
        "—"
      ),
    ],
    ["Unsubscribed", formatDateTime(person.unsubscribedAt)],
    ["Note", person.adminNote ?? "—"],
  ];

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <AdminPageHeader
        title={person.name || person.email}
        description={person.name ? person.email : undefined}
        backHref="/admin/waitlist"
        backLabel="Waitlist"
        actions={<PersonActions person={person} onPage />}
      />
      <AdminSection title="Details">
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
          {facts.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </AdminSection>
      <AdminSection title="Emails" description="Newest first. Times are when they were queued and sent.">
        {messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No emails yet.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {messages.map((message) => (
              <li key={message.id}>
                <span className="font-medium capitalize">{message.kind}</span>, {EMAIL_STATE_LABELS[message.state]}
                <span className="text-xs text-muted-foreground">
                  {" "}
                  · queued {formatDateTime(message.createdAt)}
                  {message.sentAt && ` · sent ${formatDateTime(message.sentAt)}`}
                  {message.attempts > 1 && ` · ${message.attempts} attempts`}
                </span>
                {message.lastError && <p className="text-xs text-destructive">{message.lastError}</p>}
              </li>
            ))}
          </ul>
        )}
      </AdminSection>
      <AdminSection title="People they referred" description={`${formatNumber(person.referralCount)} counted.`}>
        {referred.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nobody yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {referred.map((other) => (
              <li key={other.id}>
                <Link href={`/admin/waitlist/people/${other.id}`} className="hover:underline">
                  {other.email}
                </Link>{" "}
                <span className="text-xs text-muted-foreground">{formatDateTime(other.createdAt)}</span>
              </li>
            ))}
          </ul>
        )}
      </AdminSection>
    </div>
  );
}
