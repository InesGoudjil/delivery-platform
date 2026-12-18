"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { unknownPlaceholders } from "@/core/services/waitlist-email.service";
import { configuredAppOrigin } from "@/lib/app-origin";
import { toCsv } from "@/lib/csv";
import { createScopedLogger } from "@/lib/logger";
import { forgetWaitlistMode } from "@/lib/middleware/waitlist-mode";
import {
  addToWaitlistSchema,
  broadcastSchema,
  createBroadcastSchema,
  deleteFromWaitlistSchema,
  exportWaitlistSchema,
  inviteCohortSchema,
  sendBroadcastSchema,
  setWaitlistNoteSchema,
  setWaitlistPrioritySchema,
  updateWaitlistSettingsSchema,
  waitlistPeopleSchema,
  waitlistPersonSchema,
} from "@/lib/validations/waitlist";
import { createPlatformAdminAction, type AdminActionContext } from "./safe-action";

/* Admin -> Waitlist. Every change is a platform-admin action with a reason, and audited. */

const log = createScopedLogger({ action: "admin-waitlist" });
const EXPORT_MAX = 10_000;
const EXPORT_PAGE = 500;
const GONE = "This person isn't on the waitlist any more.";

const person = (input: { id: string }) => ({ type: "waitlist", id: input.id });
const people = (input: { ids: string[] }) => ({ type: "waitlist", label: `${input.ids.length} people` });

/** Where links in emails point: NEXT_PUBLIC_APP_URL, else this request's host (local development). */
async function origin(): Promise<string> {
  const configured = configuredAppOrigin();
  if (configured) return configured;
  if (process.env.NODE_ENV === "production") throw new Error("NEXT_PUBLIC_APP_URL isn't set, so links can't be made.");
  return `http://${(await headers()).get("host") ?? "localhost:3000"}`;
}

/** Starts sending what was queued once the response is out; the scheduled route does the rest. */
async function flushAfterResponse(ctx: AdminActionContext) {
  const base = await origin();
  after(async () => {
    try {
      await ctx.services.waitlistEmail.flush(base, 25);
    } catch (err) {
      log.error({ err }, "Could not send the waitlist emails; they stay queued");
    }
  });
}

function refresh() {
  revalidatePath("/admin", "layout");
}

async function load(ctx: AdminActionContext, id: string) {
  const row = await ctx.services.waitlist.admin.get(id);
  if (!row) throw new Error(GONE);
  ctx.setTargetLabel(row.email);
  return row;
}

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export const inviteWaitlistCohortAction = createPlatformAdminAction(
  {
    action: "waitlist.invite_cohort",
    schema: inviteCohortSchema,
    target: (input) => ({ type: "waitlist", label: `Next ${input.limit}${input.role ? ` (${input.role})` : ""}` }),
  },
  async (input, ctx) => {
    const invitedCount = await ctx.services.waitlist.admin.queueInvites({ limit: input.limit, role: input.role });
    ctx.recordChanges({ after: { invitedCount } });
    if (invitedCount === 0) throw new Error("Nobody matching is waiting.");
    await flushAfterResponse(ctx);
    refresh();
    return { invitedCount };
  }
);

export const inviteWaitlistPeopleAction = createPlatformAdminAction(
  { action: "waitlist.invite", schema: waitlistPeopleSchema, target: people },
  async (input, ctx) => {
    if (input.ids.length === 1) await load(ctx, input.ids[0]);
    const invitedCount = await ctx.services.waitlist.admin.queueInvites({ ids: input.ids });
    ctx.recordChanges({ after: { ids: input.ids, invitedCount } });
    if (invitedCount === 0) throw new Error("None of them is waiting, so nobody was invited.");
    await flushAfterResponse(ctx);
    refresh();
    return { invitedCount };
  }
);

export const resendWaitlistInviteAction = createPlatformAdminAction(
  { action: "waitlist.resend_invite", schema: waitlistPersonSchema, target: person },
  async (input, ctx) => {
    await load(ctx, input.id);
    if (!(await ctx.services.waitlist.admin.queueResend(input.id))) throw new Error("They don't have an invite to resend.");
    await flushAfterResponse(ctx);
    refresh();
    return { queued: true };
  }
);

/** A link to send another way. It's returned once and never stored or audited; only its expiry is. */
export const copyWaitlistLinkAction = createPlatformAdminAction(
  { action: "waitlist.copy_link", schema: waitlistPersonSchema, target: person },
  async (input, ctx) => {
    await load(ctx, input.id);
    const { inviteDays } = await ctx.services.siteSettings.get("waitlist");
    const base = await origin();
    const link = await ctx.services.waitlist.issueLink(input.id, inviteDays);
    if (!link) throw new Error("Invite them first: they don't have an invite.");
    ctx.recordChanges({ after: { inviteExpiresAt: link.expiresAt } });
    refresh();
    return { link: `${base}/invite/${link.token}`, expiresAt: link.expiresAt };
  }
);

function statusAction(action: "revoke" | "reject" | "restore", none: string) {
  return async (input: { ids: string[] }, ctx: AdminActionContext) => {
    if (input.ids.length === 1) await load(ctx, input.ids[0]);
    const changed = await ctx.services.waitlist.admin.setStatus(input.ids, action);
    ctx.recordChanges({ after: { ids: input.ids, changed } });
    if (changed === 0) throw new Error(none);
    refresh();
    return { changed };
  };
}

export const revokeWaitlistInviteAction = createPlatformAdminAction(
  { action: "waitlist.revoke_invite", schema: waitlistPeopleSchema, target: people },
  statusAction("revoke", "There's no invite to take back.")
);

export const rejectWaitlistPeopleAction = createPlatformAdminAction(
  { action: "waitlist.reject", schema: waitlistPeopleSchema, target: people },
  statusAction("reject", "Only people waiting or invited can be rejected.")
);

export const restoreWaitlistPeopleAction = createPlatformAdminAction(
  { action: "waitlist.restore", schema: waitlistPeopleSchema, target: people },
  statusAction("restore", "None of them was rejected.")
);

export const setWaitlistPriorityAction = createPlatformAdminAction(
  { action: "waitlist.set_priority", schema: setWaitlistPrioritySchema, target: person },
  async (input, ctx) => {
    const before = await load(ctx, input.id);
    await ctx.services.waitlist.admin.update(input.id, { priorityScore: input.priority });
    ctx.recordChanges({ before: { priority: before.priorityScore }, after: { priority: input.priority } });
    refresh();
    return { priority: input.priority };
  }
);

export const setWaitlistNoteAction = createPlatformAdminAction(
  { action: "waitlist.set_note", schema: setWaitlistNoteSchema, target: person },
  async (input, ctx) => {
    await load(ctx, input.id);
    await ctx.services.waitlist.admin.update(input.id, { adminNote: input.note || null });
    refresh();
    return { saved: true };
  }
);

export const addToWaitlistAction = createPlatformAdminAction(
  { action: "waitlist.add", schema: addToWaitlistSchema, target: (input) => ({ type: "waitlist", label: input.email }) },
  async (input, ctx) => {
    const repo = ctx.services.waitlist.admin;
    const { entryId, created } = await repo.join({ email: input.email, name: input.name, role: input.role }, 0);
    ctx.setTargetId(entryId);
    if (!created) throw new Error("This address is already on the waitlist.");
    await repo.update(entryId, { source: "admin" });
    const invitedCount = input.invite ? await repo.queueInvites({ ids: [entryId] }) : 0;
    ctx.recordChanges({ after: { invited: invitedCount === 1 } });
    if (invitedCount > 0) await flushAfterResponse(ctx);
    refresh();
    return { id: entryId, invited: invitedCount === 1 };
  }
);

/** Erases a person and their emails' history. The audit event keeps only the id, not the address. */
export const deleteFromWaitlistAction = createPlatformAdminAction(
  { action: "waitlist.delete", schema: deleteFromWaitlistSchema, target: person },
  async (input, ctx) => {
    const row = await ctx.services.waitlist.admin.get(input.id);
    if (!row) throw new Error(GONE);
    if (row.email.toLowerCase() !== input.confirmEmail.toLowerCase()) throw new Error("The email you typed doesn't match theirs.");
    if (!(await ctx.services.waitlist.admin.remove(input.id))) throw new Error(GONE);
    refresh();
    return { deleted: true };
  }
);

export const exportWaitlistAction = createPlatformAdminAction(
  {
    action: "waitlist.export",
    schema: exportWaitlistSchema,
    target: (input) => ({ type: "waitlist", label: input.status ?? "Everyone" }),
  },
  async (input, ctx) => {
    const rows = [];
    let total = 0;
    for (let offset = 0; offset < EXPORT_MAX; offset += EXPORT_PAGE) {
      const page = await ctx.services.waitlist.admin.list({
        status: input.status,
        sort: "created_at",
        desc: true,
        limit: EXPORT_PAGE,
        offset,
      });
      if (offset === 0) total = page.total;
      rows.push(...page.rows);
      if (page.rows.length < EXPORT_PAGE) break;
    }
    ctx.recordChanges({ after: { rows: rows.length } });
    const csv = toCsv(
      ["Email", "Name", "Status", "Role", "Place", "Priority", "Referrals", "Source", "Joined", "Invited", "Signed up", "Unsubscribed"],
      rows.map((r) => [
        r.email, r.name, r.status, r.role, r.position, r.priorityScore, r.referralCount, r.source,
        r.createdAt, r.invitedAt, r.registeredAt, r.unsubscribedAt,
      ])
    );
    return { csv, rows: rows.length, truncated: total > rows.length };
  }
);

export const retryWaitlistEmailsAction = createPlatformAdminAction(
  { action: "waitlist.retry_emails", schema: exportWaitlistSchema.pick({}), target: () => ({ type: "waitlist", label: "Failed emails" }) },
  async (_input, ctx) => {
    const retried = await ctx.services.waitlist.admin.retryFailed();
    ctx.recordChanges({ after: { retried } });
    if (retried > 0) await flushAfterResponse(ctx);
    refresh();
    return { retried };
  }
);

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const updateWaitlistSettingsAction = createPlatformAdminAction(
  {
    action: "waitlist.update_settings",
    schema: updateWaitlistSettingsSchema,
    target: () => ({ type: "site_setting", id: "waitlist", label: "Waitlist" }),
  },
  async (input, ctx) => {
    const { reason: _reason, ...value } = input;
    const before = await ctx.services.siteSettings.get("waitlist");
    const saved = await ctx.services.siteSettings.set("waitlist", value, ctx.user.id);
    ctx.recordChanges({ before, after: saved.value });
    forgetWaitlistMode();
    refresh();
    revalidatePath("/");
    revalidatePath("/waitlist");
    return { settings: saved.value };
  }
);

// ---------------------------------------------------------------------------
// Broadcasts
// ---------------------------------------------------------------------------

export const createWaitlistBroadcastAction = createPlatformAdminAction(
  {
    action: "waitlist.create_broadcast",
    schema: createBroadcastSchema,
    target: (input) => ({ type: "waitlist", label: input.subject }),
  },
  async (input, ctx) => {
    const unknown = unknownPlaceholders(`${input.subject}\n${input.body}`);
    if (unknown.length > 0) throw new Error(`There's no placeholder called {{${unknown[0]}}}.`);
    const id = await ctx.services.waitlist.admin.saveBroadcast(input, ctx.user.id);
    ctx.setTargetId(id);
    refresh();
    return { id };
  }
);

/** Sends it to the admin only. A broadcast can't be sent before this worked once. */
export const testWaitlistBroadcastAction = createPlatformAdminAction(
  { action: "waitlist.test_broadcast", schema: broadcastSchema, target: person },
  async (input, ctx) => {
    if (!ctx.user.email) throw new Error("Your account has no email address to send the test to.");
    const draft = await ctx.services.waitlist.admin.getDraft(input.id);
    if (!draft) throw new Error("This isn't a draft any more.");
    ctx.setTargetLabel(draft.subject);
    const error = await ctx.services.waitlistEmail.sendTest(ctx.user.email, draft.subject, draft.body, await origin());
    if (error) throw new Error(`The test couldn't be sent: ${error}`);
    await ctx.services.waitlist.admin.markBroadcastTested(input.id);
    refresh();
    return { sentTo: ctx.user.email };
  }
);

export const sendWaitlistBroadcastAction = createPlatformAdminAction(
  { action: "waitlist.send_broadcast", schema: sendBroadcastSchema, target: person },
  async (input, ctx) => {
    const draft = await ctx.services.waitlist.admin.getDraft(input.id);
    if (draft) ctx.setTargetLabel(draft.subject);
    const recipients = await ctx.services.waitlist.admin.startBroadcast(input.id, input.recipients);
    if (recipients === -1) throw new Error("The number of recipients changed. Check it and type it again.");
    if (recipients === -2) throw new Error("Send yourself a test first. Only a tested draft can be sent.");
    ctx.recordChanges({ after: { recipients } });
    await flushAfterResponse(ctx);
    refresh();
    return { recipients };
  }
);

export const cancelWaitlistBroadcastAction = createPlatformAdminAction(
  { action: "waitlist.cancel_broadcast", schema: broadcastSchema, target: person },
  async (input, ctx) => {
    const notSent = await ctx.services.waitlist.admin.cancelBroadcast(input.id);
    if (notSent < 0) throw new Error("This broadcast isn't being sent.");
    ctx.recordChanges({ after: { notSent } });
    refresh();
    return { notSent };
  }
);

export const deleteWaitlistDraftAction = createPlatformAdminAction(
  { action: "waitlist.delete_draft", schema: broadcastSchema, target: person },
  async (input, ctx) => {
    if (!(await ctx.services.waitlist.admin.deleteDraft(input.id))) throw new Error("Only drafts can be deleted.");
    refresh();
    return { deleted: true };
  }
);
