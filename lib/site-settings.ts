import { z } from "zod";

/*
 * Site-wide settings, set in the admin panel (Admin -> Site settings) and stored in
 * public.site_settings, one row per key. Each one is listed here with the shape of its value and
 * the value that applies while it has never been saved, or when what's saved no longer fits the
 * shape.
 *
 * Adding a setting: an entry in SITE_SETTINGS, an admin action that saves it, and a card on the
 * admin page (app/(admin)/admin/site).
 */

function siteSetting<S extends z.ZodType>(schema: S, defaultValue: z.infer<S>) {
  return { schema, defaultValue };
}

export const SITE_SETTINGS = {
  /**
   * The public demo room: the delivery shown at /demo, and whether the landing page links to it.
   * Guests can't save anything in that room (core/security/client-room.ts).
   */
  demo_room: siteSetting(
    z.object({
      deliveryId: z.guid().nullable(),
      showOnLanding: z.boolean(),
    }),
    { deliveryId: null, showOnLanding: false }
  ),

  /**
   * The waitlist (Admin -> Waitlist -> Settings). `enabled` is also read by the middleware
   * (lib/middleware/waitlist-mode.ts) and the database's sign-up hook: don't rename it.
   */
  waitlist: siteSetting(
    z.object({
      /** Landing page closed, sign-up by invitation. */
      enabled: z.boolean(),
      joinsOpen: z.boolean(),
      referralsEnabled: z.boolean(),
      referralPoints: z.number().int().min(1).max(1000),
      /**
       * Most referrals that earn a person points. The database reads this key too
       * (waitlist_confirm); a saved value without it keeps working.
       */
      referralCap: z.number().int().min(1).max(1000).default(25),
      /**
       * Most new people the whole list takes in an hour; above it joining is refused. Read by the
       * database (waitlist_join), so it holds when Redis is down.
       */
      joinsPerHourCap: z.number().int().min(10).max(100_000).default(500),
      /** How long an invite link works. */
      inviteDays: z.number().int().min(1).max(90),
      /** How long before an invite expires its reminder goes out. 0: no reminders. */
      reminderDays: z.number().int().min(0).max(30),
      /** The waitlist page shows how many joined from this number up. 0: never. */
      publicCountFrom: z.number().int().min(0).max(1_000_000),
    }),
    {
      enabled: false,
      joinsOpen: true,
      referralsEnabled: true,
      referralPoints: 10,
      referralCap: 25,
      joinsPerHourCap: 500,
      inviteDays: 7,
      reminderDays: 2,
      publicCountFrom: 100,
    }
  ),
};

export type SiteSettingKey = keyof typeof SITE_SETTINGS;

export type SiteSettingValue<K extends SiteSettingKey> = z.infer<(typeof SITE_SETTINGS)[K]["schema"]>;

/** The value that applies while the setting has never been saved. */
export function defaultSiteSetting<K extends SiteSettingKey>(key: K): SiteSettingValue<K> {
  return structuredClone(SITE_SETTINGS[key].defaultValue) as SiteSettingValue<K>;
}

/** The stored value when it fits the setting's shape, otherwise null. */
export function parseSiteSetting<K extends SiteSettingKey>(key: K, raw: unknown): SiteSettingValue<K> | null {
  const parsed = SITE_SETTINGS[key].schema.safeParse(raw);
  return parsed.success ? (parsed.data as SiteSettingValue<K>) : null;
}
