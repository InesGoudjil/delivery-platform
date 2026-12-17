import { z } from "zod";
import { WAITLIST_AUDIENCES, WAITLIST_ROLES } from "@/core/entities/waitlist";
import { SITE_SETTINGS } from "@/lib/site-settings";

const email = z
  .string()
  .trim()
  .min(1, "Email is required")
  .max(254, "That email address is too long.")
  .email("Please enter a valid email address");

/** Names end up in "Hi ..." greetings and broadcasts, so nothing that looks like a link or an address. */
const NAME_NOT_ALLOWED = /[\u0000-\u001f\u007f-\u009f]|:\/\/|www\.|@|\b[a-z0-9-]+\.[a-z]{2,}\b/i;

export const joinNameSchema = z
  .string()
  .trim()
  .max(100, "Keep the name under 100 characters.")
  .refine((value) => !NAME_NOT_ALLOWED.test(value), "Please use just your name, without links or addresses.");

export const joinWaitlistSchema = z.object({
  email,
  name: joinNameSchema.optional(),
  referralCode: z.string().trim().max(32).optional(),
  role: z.enum(WAITLIST_ROLES).optional(),
});

export const checkStatusSchema = z.object({ email });

// ---------------------------------------------------------------------------
// Admin -> Waitlist (each action adds `reason`)
// ---------------------------------------------------------------------------

const id = z.guid("That person isn't valid.");
const ids = z.array(id).min(1, "Choose at least one person.").max(100, "Choose up to 100 people at a time.");
const role = z.enum(WAITLIST_ROLES).nullable().default(null);

export const waitlistPersonSchema = z.object({ id });
export const waitlistPeopleSchema = z.object({ ids });

export const inviteCohortSchema = z.object({
  limit: z.coerce.number().int().min(1).max(500, "Invite up to 500 people at a time."),
  role,
});

export const setWaitlistPrioritySchema = z.object({
  id,
  priority: z.coerce.number().int("Use a whole number.").min(-10_000).max(10_000, "Use a number up to 10,000."),
});

export const setWaitlistNoteSchema = z.object({ id, note: z.string().trim().max(1000, "Keep the note under 1,000 characters.") });

export const addToWaitlistSchema = z.object({
  email,
  name: z.string().trim().max(100).default(""),
  role,
  invite: z.boolean().default(false),
});

/** Typed by the admin: must match the person's address. */
export const deleteFromWaitlistSchema = z.object({ id, confirmEmail: z.string().trim().min(1, "Type their email to confirm.") });

export const exportWaitlistSchema = z.object({ status: z.string().max(20).nullable().default(null) });

export const updateWaitlistSettingsSchema = SITE_SETTINGS.waitlist.schema;

export const createBroadcastSchema = z.object({
  subject: z.string().trim().min(3, "Write a subject.").max(150, "Keep the subject under 150 characters."),
  body: z.string().trim().min(10, "Write the message.").max(10_000, "Keep the message under 10,000 characters."),
  audienceStatus: z.enum(WAITLIST_AUDIENCES),
  audienceRole: role,
});

export const broadcastSchema = z.object({ id: z.guid("That broadcast isn't valid.") });

/** `recipients` is typed by the admin: must match the audience at that moment. */
export const sendBroadcastSchema = broadcastSchema.extend({ recipients: z.coerce.number().int().min(1) });
