import type { SearchParams } from "nuqs/server";
import { requirePlatformAdminPage } from "@/core/admin/context";
import { AdminLoadError } from "../../_components/page-header";
import { attempt } from "../../_lib/data";
import { loadWaitlistParams, pageFrom } from "../../_lib/search-params";
import { AddPersonButton, ExportButton } from "./people-header";
import { PeopleTable } from "./people-table";
import { WaitlistFrame } from "./waitlist-frame";

export const metadata = { title: "Waitlist" };

export default async function AdminWaitlistPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const admin = await requirePlatformAdminPage("/admin/waitlist");
  const params = await loadWaitlistParams(searchParams);
  const page = pageFrom(params.page);
  const pageSize = Number(params.size);
  const desc = params.dir === "desc";
  const repo = admin.services.waitlist.admin;

  const loaded = await attempt(() =>
    Promise.all([
      repo.getMetrics(),
      repo.list({
        search: params.q,
        status: params.status,
        role: params.role,
        source: params.source,
        emailState: params.email,
        sort: params.sort,
        desc,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      }),
    ])
  );
  if (!loaded.ok) {
    return (
      <WaitlistFrame tab="people">
        <AdminLoadError what="the waitlist" error={loaded.error} />
      </WaitlistFrame>
    );
  }
  const [stats, people] = loaded.value;

  return (
    <WaitlistFrame
      tab="people"
      stats={stats}
      actions={
        <>
          <ExportButton status={params.status} />
          <AddPersonButton />
        </>
      }
    >
      <PeopleTable rows={people.rows} total={people.total} page={page} pageSize={pageSize} sort={{ key: params.sort, desc }} />
    </WaitlistFrame>
  );
}
