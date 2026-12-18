import { requirePlatformAdminPage } from "@/core/admin/context";
import { AdminLoadError } from "../../../_components/page-header";
import { attempt } from "../../../_lib/data";
import { WaitlistFrame } from "../waitlist-frame";
import { BroadcastsClient } from "./broadcasts-client";

export const metadata = { title: "Waitlist broadcasts" };

export default async function AdminWaitlistBroadcastsPage() {
  const admin = await requirePlatformAdminPage("/admin/waitlist/broadcasts");
  const loaded = await attempt(() => admin.services.waitlist.admin.listBroadcasts());
  return (
    <WaitlistFrame tab="broadcasts">
      {loaded.ok ? (
        <BroadcastsClient broadcasts={loaded.value} adminEmail={admin.user.email ?? ""} />
      ) : (
        <AdminLoadError what="the broadcasts" error={loaded.error} />
      )}
    </WaitlistFrame>
  );
}
