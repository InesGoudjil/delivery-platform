/**
 * Whether waitlist mode is on: the landing page shows the waitlist, and sign-up needs an invite.
 * Edge-safe (the middleware runs it), and used by the server too, so both always agree.
 *
 * In order: WAITLIST_OVERRIDE (on/off, for emergencies), the switch saved in Admin -> Waitlist,
 * the last answer this instance got, and WAITLIST_ONLY (what decided before there was a switch).
 *
 * The saved switch is read at most every 30 seconds per instance, and never waited on for more
 * than a second.
 */

export type WaitlistModeSource = "override" | "saved" | "default";

export interface WaitlistMode {
  on: boolean;
  source: WaitlistModeSource;
}

export const WAITLIST_MODE_CACHE_MS = 30_000;
const TIMEOUT_MS = 1_000;

let cached: { saved: boolean | null; readAt: number } | null = null;

export function forgetWaitlistMode(): void {
  cached = null;
}

/** WAITLIST_OVERRIDE, when it's set to something that means on or off. */
export function waitlistOverride(): boolean | null {
  const value = process.env.WAITLIST_OVERRIDE?.trim().toLowerCase();
  if (value === "on" || value === "true") return true;
  if (value === "off" || value === "false") return false;
  return null;
}

function defaultMode(): boolean {
  return process.env.WAITLIST_ONLY === "true" || process.env.NEXT_PUBLIC_WAITLIST_ONLY === "true";
}

/** The saved switch, null when none is saved. Throws when it couldn't be read. */
async function readSaved(): Promise<boolean | null> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !key) return null;
  const response = await fetch(`${url}/rest/v1/site_settings?key=eq.waitlist&select=value`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`site_settings answered ${response.status}`);
  const rows = (await response.json()) as { value?: { enabled?: unknown } }[];
  const enabled = rows[0]?.value?.enabled;
  return typeof enabled === "boolean" ? enabled : null;
}

export async function getWaitlistMode(now = Date.now()): Promise<WaitlistMode> {
  const override = waitlistOverride();
  if (override !== null) return { on: override, source: "override" };

  if (!cached || now - cached.readAt >= WAITLIST_MODE_CACHE_MS) {
    try {
      cached = { saved: await readSaved(), readAt: now };
    } catch {
      // Keep the last answer, and don't ask again on every request while the database is down.
      cached = { saved: cached?.saved ?? null, readAt: now };
    }
  }
  return cached.saved === null ? { on: defaultMode(), source: "default" } : { on: cached.saved, source: "saved" };
}
