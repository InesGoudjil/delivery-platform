"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { updateWaitlistSettingsAction } from "@/app/actions/admin-waitlist";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import type { WaitlistMode } from "@/lib/middleware/waitlist-mode";
import type { SiteSettingValue } from "@/lib/site-settings";
import { Pill } from "../../../_components/badges";
import { AdminSection } from "../../../_components/page-header";
import { ReasonDialog } from "../../../_components/reason-dialog";
import { formatDate, formatRelative } from "../../../_lib/format";

type Settings = SiteSettingValue<"waitlist">;
type NumberKey = "referralPoints" | "referralCap" | "joinsPerHourCap" | "inviteDays" | "reminderDays" | "publicCountFrom";

const NUMBERS: { key: NumberKey; label: string; hint: string; min: number; max: number }[] = [
  { key: "referralPoints", label: "Priority points per referral", hint: "Added each time someone joins with a person's link.", min: 1, max: 1000 },
  { key: "referralCap", label: "Most referrals that earn points", hint: "A person stops earning points after this many confirmed referrals.", min: 1, max: 1000 },
  { key: "joinsPerHourCap", label: "Most new sign-ups per hour", hint: "A safety stop for the whole site. Above it, people are asked to try again later.", min: 10, max: 100_000 },
  { key: "inviteDays", label: "Days an invite works", hint: "For invites sent from now on.", min: 1, max: 90 },
  { key: "reminderDays", label: "Remind this many days before it expires", hint: "0 sends no reminders.", min: 0, max: 30 },
  { key: "publicCountFrom", label: "Show the number of people from", hint: "The page shows the real number from here up. 0 never shows it.", min: 0, max: 1_000_000 },
];

const SOURCES: Record<WaitlistMode["source"], string> = {
  override: "set by WAITLIST_OVERRIDE in the environment, which wins over this switch",
  saved: "set by this switch",
  default: "set by WAITLIST_ONLY in the environment, until you save this switch",
};

/** No run for this long means the scheduler isn't calling the route. */
const STALE_MS = 30 * 60 * 1000;

export function SettingsClient({
  settings,
  updatedAt,
  mode,
  lastRun,
  originMissing,
  overrideDisagrees,
}: {
  settings: Settings;
  updatedAt: string | null;
  mode: WaitlistMode;
  lastRun: { at: string | null; status: string | null } | null;
  originMissing: boolean;
  /** WAITLIST_OVERRIDE is set and says something other than the saved switch. */
  overrideDisagrees: boolean;
}) {
  const id = useId();
  const [draft, setDraft] = useState<Settings>(settings);
  const [numbers, setNumbers] = useState<Record<NumberKey, string>>({
    referralPoints: String(settings.referralPoints),
    referralCap: String(settings.referralCap),
    joinsPerHourCap: String(settings.joinsPerHourCap),
    inviteDays: String(settings.inviteDays),
    reminderDays: String(settings.reminderDays),
    publicCountFrom: String(settings.publicCountFrom),
  });
  const [open, setOpen] = useState(false);

  const valid = NUMBERS.every(({ key, min, max }) => {
    const value = Number(numbers[key]);
    return numbers[key].trim() !== "" && Number.isInteger(value) && value >= min && value <= max;
  });
  const next: Settings = {
    ...draft,
    referralPoints: Number(numbers.referralPoints),
    referralCap: Number(numbers.referralCap),
    joinsPerHourCap: Number(numbers.joinsPerHourCap),
    inviteDays: Number(numbers.inviteDays),
    reminderDays: Number(numbers.reminderDays),
    publicCountFrom: Number(numbers.publicCountFrom),
  };
  const switchChanges = next.enabled !== settings.enabled;
  const overridden = mode.source === "override" && mode.on !== settings.enabled;
  const lastRunAt = lastRun?.at ? Date.parse(lastRun.at) : null;
  const schedulerStale = lastRunAt === null || Date.now() - lastRunAt > STALE_MS;

  const toggle = (key: "enabled" | "joinsOpen" | "referralsEnabled", label: string, hint: string) => (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p id={`${id}-${key}`} className="text-sm font-medium">
          {label}
        </p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      <Switch
        aria-labelledby={`${id}-${key}`}
        checked={draft[key]}
        onCheckedChange={(checked) => setDraft((current) => ({ ...current, [key]: checked }))}
      />
    </div>
  );

  return (
    <div className="max-w-3xl space-y-6">
      <AdminSection
        title="Waitlist mode"
        description={`Now ${mode.on ? "on" : "off"}, ${SOURCES[mode.source]}.`}
        actions={<Pill tone={mode.on ? "primary" : "neutral"}>{mode.on ? "On" : "Off"}</Pill>}
      >
        <div className="space-y-4">
          {toggle(
            "enabled",
            "Waitlist mode",
            "On: the landing page shows the waitlist and sign-up needs an invite. Client rooms, portfolios and sign-in always work. Takes up to 30 seconds."
          )}
          {overridden && (
            <p role="alert" className="text-sm text-amber-600 dark:text-amber-400">
              The environment forces the pages {mode.on ? "on" : "off"}, but the database&apos;s sign-up check follows this
              switch. Save the same value here so they agree.
            </p>
          )}
          {overrideDisagrees && (
            <p role="alert" className="text-sm text-amber-600 dark:text-amber-400">
              WAITLIST_OVERRIDE is set and disagrees with the saved switch. Google and direct sign-ups follow the saved
              switch, not WAITLIST_OVERRIDE.
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Google sign-up is only stopped once the &ldquo;before user created&rdquo; hook is enabled in Supabase (docs/auth.md).
            The panel can&apos;t tell whether it is.
          </p>
        </div>
      </AdminSection>

      <AdminSection title="Joining">
        <div className="space-y-4">
          {toggle("joinsOpen", "People can join", "Off: the page says the waitlist is closed. People on it can still get their place by email.")}
          {toggle("referralsEnabled", "Referral program", "Off: emails carry no referral link, and joining with an old one earns nothing.")}
          {NUMBERS.map(({ key, label, hint, min, max }) => (
            <div key={key} className="flex items-start justify-between gap-4">
              <div>
                <label htmlFor={`${id}-${key}`} className="text-sm font-medium">
                  {label}
                </label>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
              <Input
                id={`${id}-${key}`}
                type="number"
                min={min}
                max={max}
                step={1}
                className="w-24"
                value={numbers[key]}
                onChange={(event) => setNumbers((current) => ({ ...current, [key]: event.target.value }))}
              />
            </div>
          ))}
        </div>
      </AdminSection>

      <AdminSection title="Emails" description="Invites are sent right away. The scheduler sends reminders, large groups and retries.">
        <ul className="space-y-1.5 text-sm">
          <li className={schedulerStale ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground"}>
            {lastRun?.at
              ? `The scheduler last ran ${formatRelative(lastRun.at)}${lastRun.status === "failed" ? ", and failed" : ""}.`
              : "The scheduler has never run."}
            {schedulerStale && " Have something call /api/cron/notifications every few minutes, or retries and reminders won't go out."}
          </li>
          {originMissing && (
            <li className="text-amber-600 dark:text-amber-400">
              NEXT_PUBLIC_APP_URL isn&apos;t the app&apos;s public address, so emails with links aren&apos;t sent.
            </li>
          )}
        </ul>
      </AdminSection>

      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!valid} onClick={() => setOpen(true)}>
          Save settings…
        </Button>
        <p className="text-xs text-muted-foreground">
          {updatedAt ? `Last changed ${formatDate(updatedAt)}. ` : "Never saved. "}
          <Link href="/admin/audit?action=waitlist.update_settings" className="underline underline-offset-2">
            History in the audit log
          </Link>
        </p>
      </div>

      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={switchChanges ? (next.enabled ? "Turn waitlist mode on?" : "Turn waitlist mode off?") : "Save these settings?"}
        description={
          switchChanges
            ? next.enabled
              ? "Visitors of the landing page are sent to the waitlist, and new accounts need an invite."
              : "The landing page opens to everyone, and anyone can create an account."
            : undefined
        }
        confirmLabel={switchChanges ? (next.enabled ? "Turn it on" : "Turn it off") : "Save"}
        onConfirm={async (reason) => {
          const result = await updateWaitlistSettingsAction({ ...next, reason });
          if (!result.success) return result.error;
          toast.success("Saved. Pages pick it up within 30 seconds.");
        }}
      />
    </div>
  );
}
