import { requirePlatformAdminPage } from "@/core/admin/context";
import { HEARTBEAT_JOBS } from "@/core/repositories/system-heartbeat.repository";
import { configuredAppOrigin } from "@/lib/app-origin";
import { forgetWaitlistMode, getWaitlistMode, waitlistOverride } from "@/lib/middleware/waitlist-mode";
import { AdminLoadError } from "../../../_components/page-header";
import { attempt } from "../../../_lib/data";
import { WaitlistFrame } from "../waitlist-frame";
import { SettingsClient } from "./settings-client";

export const metadata = { title: "Waitlist settings" };

export default async function AdminWaitlistSettingsPage() {
  const admin = await requirePlatformAdminPage("/admin/waitlist/settings");
  forgetWaitlistMode(); // The admin sees what's saved now, not up to 30 seconds ago.
  const [mode, saved, heartbeat] = await Promise.all([
    getWaitlistMode(),
    attempt(() => admin.services.siteSettings.getWithMeta("waitlist")),
    attempt(() => admin.services.heartbeat.get(HEARTBEAT_JOBS.waitlist)),
  ]);

  return (
    <WaitlistFrame tab="settings">
      {saved.ok ? (
        <SettingsClient
          // Remounts with fresh values after a save.
          key={saved.value.updatedAt ?? "never"}
          // Until it's saved once, the switch shows what applies now, so saving another setting doesn't flip it.
          settings={saved.value.updatedAt ? saved.value.value : { ...saved.value.value, enabled: mode.on }}
          updatedAt={saved.value.updatedAt}
          mode={mode}
          lastRun={heartbeat.ok && heartbeat.value ? { at: heartbeat.value.lastFinishedAt, status: heartbeat.value.lastStatus } : null}
          originMissing={configuredAppOrigin() === null}
          overrideDisagrees={waitlistOverride() !== null && waitlistOverride() !== saved.value.value.enabled}
        />
      ) : (
        <AdminLoadError what="the waitlist settings" error={saved.error} />
      )}
    </WaitlistFrame>
  );
}
