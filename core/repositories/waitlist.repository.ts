import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  AdminWaitlistBroadcast,
  AdminWaitlistMessage,
  AdminWaitlistQuery,
  AdminWaitlistRow,
  AdminWaitlistStats,
  JoinWaitlistDTO,
  WaitlistAudience,
  WaitlistConfirmation,
  WaitlistDueMessage,
  WaitlistEntry,
} from "@/core/entities/waitlist";
import { WaitlistBusyError } from "@/core/entities/waitlist";

/* eslint-disable @typescript-eslint/no-explicit-any -- the generated types don't have these tables */

export interface WaitlistLinkSnapshot {
  expiresAt: string;
  prevInviteTokenHash: string | null;
  prevReminderTokenHash: string | null;
  prevInviteExpiresAt: string | null;
}

export interface WaitlistLinkRollback {
  entryId: string;
  expectedHash: string;
  reminder: boolean;
  prevInviteTokenHash: string | null;
  prevReminderTokenHash: string | null;
  prevInviteExpiresAt: string | null;
}

export interface IWaitlistRepository {
  /**
   * Adds the address once. `created` is false when it was already on the list. Credits no one and
   * records no consent: that waits for `confirm`. Throws WaitlistBusyError when too many people
   * joined in the last hour.
   */
  join(dto: JoinWaitlistDTO, referralPoints: number): Promise<{ entryId: string; created: boolean }>;
  /** By the hash of an invite's or a reminder's token. */
  findByInviteTokenHash(tokenHash: string): Promise<WaitlistEntry | null>;
  /** False unless the invite is live and was sent to this address. */
  claim(tokenHash: string, email: string, userId: string): Promise<boolean>;
  markRegistered(email: string, userId: string): Promise<boolean>;
  allowSignup(email: string): Promise<void>;
  unsubscribe(token: string): Promise<boolean>;
  getMetrics(): Promise<AdminWaitlistStats>;

  // Double opt-in
  /** Stores the hash of the confirmation link about to be emailed. False when nothing is left to confirm. */
  setConfirmToken(entryId: string, tokenHash: string): Promise<boolean>;
  /** Confirms the address the link was sent to and credits the referrer once. Null: unknown link. */
  confirm(tokenHash: string): Promise<WaitlistConfirmation | null>;
  /** Retention: unconfirmed sign-ups, IP addresses and old messages. */
  purge(): Promise<{ entriesDeleted: number; piiCleared: number; messagesDeleted: number }>;

  // Emails
  /** Queues the confirmation (or, once confirmed, status) email. False when nothing was queued. */
  queueConfirmation(email: string): Promise<boolean>;
  queueReminders(days: number): Promise<number>;
  claimDueMessages(limit: number): Promise<WaitlistDueMessage[]>;
  finishMessage(message: Pick<WaitlistDueMessage, "id" | "attempts">, error: string | null): Promise<void>;
  /** Returns an untried message back to queued without burning an attempt. */
  releaseMessage(message: Pick<WaitlistDueMessage, "id" | "attempts">, delayMinutes?: number): Promise<void>;
  /** Stores a link's hash and returns when it expires; null when they aren't invited any more. */
  setLink(entryId: string, tokenHash: string, days: number, reminder: boolean): Promise<string | null>;
  /** Stores a link's hash and returns its expiry along with the previous link state for rollback. */
  replaceLink(entryId: string, tokenHash: string, days: number, reminder: boolean): Promise<WaitlistLinkSnapshot | null>;
  /** Restores the previous link if the entry still holds `expectedHash`. */
  restoreLink(rollback: WaitlistLinkRollback): Promise<boolean>;

  // Admin
  list(query: AdminWaitlistQuery): Promise<{ rows: AdminWaitlistRow[]; total: number }>;
  get(id: string): Promise<AdminWaitlistRow | null>;
  listMessages(entryId: string): Promise<AdminWaitlistMessage[]>;
  listReferred(entryId: string): Promise<{ id: string; email: string; createdAt: string }[]>;
  /** These people, or the next `limit` in the queue. Returns how many were invited. */
  queueInvites(who: { ids: string[] } | { limit: number; role: string | null }): Promise<number>;
  queueResend(id: string): Promise<boolean>;
  setStatus(ids: string[], action: "revoke" | "reject" | "restore"): Promise<number>;
  update(id: string, changes: { priorityScore?: number; adminNote?: string | null; source?: string }): Promise<void>;
  remove(id: string): Promise<boolean>;
  retryFailed(): Promise<number>;
  audience(status: WaitlistAudience, role: string | null): Promise<number>;
  listBroadcasts(): Promise<AdminWaitlistBroadcast[]>;
  saveBroadcast(
    input: { subject: string; body: string; audienceStatus: WaitlistAudience; audienceRole: string | null },
    createdBy: string
  ): Promise<string>;
  getDraft(id: string): Promise<{ subject: string; body: string } | null>;
  markBroadcastTested(id: string): Promise<void>;
  /** Recipients; -1 when the audience changed, -2 when it isn't a tested draft. */
  startBroadcast(id: string, expected: number): Promise<number>;
  /** How many people won't get it; -1 when it isn't being sent. */
  cancelBroadcast(id: string): Promise<number>;
  deleteDraft(id: string): Promise<boolean>;
}

const HEX_64 = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toRow(row: any): AdminWaitlistRow {
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? null,
    status: row.status,
    role: row.role ?? null,
    source: row.source,
    referralCount: Number(row.referral_count ?? 0),
    priorityScore: Number(row.priority_score ?? 0),
    position: row.queue_position === null || row.queue_position === undefined ? null : Number(row.queue_position),
    createdAt: row.created_at,
    invitedAt: row.invited_at ?? null,
    inviteExpiresAt: row.invite_expires_at ?? null,
    registeredAt: row.registered_at ?? null,
    registeredUserId: row.registered_user_id ?? null,
    unsubscribedAt: row.unsubscribed_at ?? null,
    adminNote: row.admin_note ?? null,
    referredById: row.referred_by_id ?? null,
    referredByEmail: row.referred_by_email ?? null,
    emailKind: row.email_kind ?? null,
    emailState: row.email_state ?? null,
    emailError: row.email_error ?? null,
  };
}

/** Every write that can race is a database function. Service role only. */
export class SupabaseWaitlistRepository implements IWaitlistRepository {
  private readonly db: any;

  constructor(supabase: SupabaseClient<any>) {
    this.db = supabase;
  }

  private async rpc(fn: string, args: Record<string, unknown> = {}): Promise<any> {
    const { data, error } = await this.db.rpc(fn, args);
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data;
  }

  private async run(what: string, query: PromiseLike<{ data: any; error: any }>): Promise<any> {
    const { data, error } = await query;
    if (error) throw new Error(`Couldn't ${what}: ${error.message}`);
    return data;
  }

  async join(dto: JoinWaitlistDTO, referralPoints: number) {
    let rows;
    try {
      rows = await this.rpc("waitlist_join", {
        p_email: dto.email,
        p_name: dto.name ?? null,
        p_role: dto.role ?? null,
        p_referral_code: dto.referralCode ?? null,
        p_points: referralPoints,
      });
    } catch (err) {
      if (err instanceof Error && err.message.includes("waitlist_busy")) throw new WaitlistBusyError("waitlist_busy");
      throw err;
    }
    if (!rows?.[0]) throw new Error("waitlist_join returned no row");
    return { entryId: rows[0].entry_id as string, created: rows[0].created as boolean };
  }

  async findByInviteTokenHash(tokenHash: string): Promise<WaitlistEntry | null> {
    // The hash goes into a filter: nothing but a hash may.
    if (!HEX_64.test(tokenHash)) return null;
    const rows = await this.run(
      "read the waitlist invite",
      this.db
        .from("waitlist_entries")
        .select("id, email, status, invite_expires_at")
        .or(`invite_token_hash.eq.${tokenHash},reminder_token_hash.eq.${tokenHash}`)
        .limit(1)
    );
    const row = rows?.[0];
    return row ? { id: row.id, email: row.email, status: row.status, inviteExpiresAt: row.invite_expires_at } : null;
  }

  async claim(tokenHash: string, email: string, userId: string) {
    return (await this.rpc("waitlist_claim", { p_token_hash: tokenHash, p_email: email, p_user_id: userId })) === true;
  }

  async markRegistered(email: string, userId: string) {
    return (await this.rpc("waitlist_mark_registered", { p_email: email, p_user_id: userId })) === true;
  }

  async allowSignup(email: string) {
    await this.rpc("waitlist_allow_signup", { p_email: email });
  }

  async unsubscribe(token: string) {
    return UUID.test(token) && (await this.rpc("waitlist_unsubscribe", { p_token: token })) === true;
  }

  async getMetrics(): Promise<AdminWaitlistStats> {
    const row = (await this.rpc("admin_waitlist_stats"))?.[0] ?? {};
    const num = (key: string) => Number(row[key] ?? 0);
    return {
      total: num("total"),
      pending: num("pending"),
      invited: num("invited"),
      registered: num("registered"),
      rejected: num("rejected"),
      unsubscribed: num("unsubscribed"),
      joined7d: num("joined_7d"),
      expiredInvites: num("expired_invites"),
      everInvited: num("ever_invited"),
      invitesUsed: num("invites_used"),
      failedEmails: num("failed_emails"),
      queuedEmails: num("queued_emails"),
    };
  }

  async setConfirmToken(entryId: string, tokenHash: string) {
    return (await this.rpc("waitlist_set_confirm_token", { p_entry_id: entryId, p_token_hash: tokenHash })) === true;
  }

  async confirm(tokenHash: string): Promise<WaitlistConfirmation | null> {
    // The hash goes to a function that compares it; still, nothing but a hash may pass.
    if (!HEX_64.test(tokenHash)) return null;
    const row = (await this.rpc("waitlist_confirm", { p_token_hash: tokenHash }))?.[0];
    if (!row) return null;
    return {
      entryId: row.entry_id,
      position: row.position === null || row.position === undefined ? null : Number(row.position),
      referralCode: row.referral_code,
      alreadyConfirmed: row.already_confirmed === true,
    };
  }

  async purge() {
    const row = (await this.rpc("waitlist_purge"))?.[0] ?? {};
    return {
      entriesDeleted: Number(row.entries_deleted ?? 0),
      piiCleared: Number(row.pii_cleared ?? 0),
      messagesDeleted: Number(row.messages_deleted ?? 0),
    };
  }

  async queueConfirmation(email: string) {
    return (await this.rpc("waitlist_queue_confirmation", { p_email: email })) === true;
  }

  async queueReminders(days: number) {
    return Number(await this.rpc("waitlist_queue_reminders", { p_days: days }));
  }

  async claimDueMessages(limit: number): Promise<WaitlistDueMessage[]> {
    const rows = (await this.rpc("waitlist_claim_due_messages", { p_limit: limit })) ?? [];
    return rows.map((row: any) => ({
      id: row.message_id,
      kind: row.kind,
      attempts: Number(row.attempts),
      entryId: row.entry_id,
      email: row.email,
      name: row.name ?? null,
      status: row.status,
      referralCode: row.referral_code,
      position: row.queue_position === null ? null : Number(row.queue_position),
      unsubscribeToken: row.unsubscribe_token,
      confirmedAt: row.confirmed_at ?? null,
      subject: row.subject ?? null,
      body: row.body ?? null,
    }));
  }

  async finishMessage(message: Pick<WaitlistDueMessage, "id" | "attempts">, error: string | null) {
    await this.rpc("waitlist_finish_message", {
      p_id: message.id,
      p_attempt: message.attempts,
      p_ok: error === null,
      p_error: error,
    });
  }

  async releaseMessage(message: Pick<WaitlistDueMessage, "id" | "attempts">, delayMinutes = 5) {
    await this.rpc("waitlist_release_message", {
      p_id: message.id,
      p_attempt: message.attempts,
      p_delay_minutes: delayMinutes,
    });
  }

  async setLink(entryId: string, tokenHash: string, days: number, reminder: boolean): Promise<string | null> {
    return (
      (await this.rpc("waitlist_set_link", {
        p_entry_id: entryId,
        p_token_hash: tokenHash,
        p_days: days,
        p_reminder: reminder,
      })) ?? null
    );
  }

  async replaceLink(
    entryId: string,
    tokenHash: string,
    days: number,
    reminder: boolean
  ): Promise<WaitlistLinkSnapshot | null> {
    const rows = await this.rpc("waitlist_replace_link", {
      p_entry_id: entryId,
      p_token_hash: tokenHash,
      p_days: days,
      p_reminder: reminder,
    });
    const row = rows?.[0];
    if (!row?.expires_at) return null;
    return {
      expiresAt: row.expires_at,
      prevInviteTokenHash: row.prev_invite_token_hash ?? null,
      prevReminderTokenHash: row.prev_reminder_token_hash ?? null,
      prevInviteExpiresAt: row.prev_invite_expires_at ?? null,
    };
  }

  async restoreLink(rollback: WaitlistLinkRollback): Promise<boolean> {
    return (
      (await this.rpc("waitlist_restore_link", {
        p_entry_id: rollback.entryId,
        p_expected_hash: rollback.expectedHash,
        p_reminder: rollback.reminder,
        p_prev_invite_token_hash: rollback.prevInviteTokenHash,
        p_prev_reminder_token_hash: rollback.prevReminderTokenHash,
        p_prev_invite_expires_at: rollback.prevInviteExpiresAt,
      })) === true
    );
  }

  async list(query: AdminWaitlistQuery) {
    const args = {
      p_search: query.search?.trim() || null,
      p_status: query.status || null,
      p_role: query.role || null,
      p_source: query.source || null,
      p_email_state: query.emailState || null,
    };
    const rows = (await this.rpc("admin_list_waitlist", {
      ...args,
      p_sort: query.sort ?? "queue",
      p_desc: query.desc ?? false,
      p_limit: query.limit,
      p_offset: query.offset,
    })) as any[];
    // Past the end, the rows can't carry the count.
    const counted =
      rows.length > 0 || query.offset === 0 ? rows : await this.rpc("admin_list_waitlist", { ...args, p_limit: 1 });
    return { rows: rows.map(toRow), total: Number(counted[0]?.total_count ?? 0) };
  }

  async get(id: string) {
    if (!UUID.test(id)) return null;
    return (await this.list({ search: id, limit: 1, offset: 0 })).rows.find((row) => row.id === id) ?? null;
  }

  async listMessages(entryId: string): Promise<AdminWaitlistMessage[]> {
    const rows = await this.run(
      "read the person's emails",
      this.db
        .from("waitlist_messages")
        .select("id, kind, state, attempts, last_error, created_at, sent_at")
        .eq("entry_id", entryId)
        .order("created_at", { ascending: false })
        .limit(50)
    );
    return rows.map((row: any) => ({
      id: row.id,
      kind: row.kind,
      state: row.state,
      attempts: row.attempts,
      lastError: row.last_error,
      createdAt: row.created_at,
      sentAt: row.sent_at,
    }));
  }

  async listReferred(entryId: string) {
    const rows = await this.run(
      "read whom they referred",
      this.db
        .from("waitlist_entries")
        .select("id, email, created_at")
        .eq("referred_by_id", entryId)
        .order("created_at", { ascending: false })
        .limit(50)
    );
    return rows.map((row: any) => ({ id: row.id, email: row.email, createdAt: row.created_at }));
  }

  async queueInvites(who: { ids: string[] } | { limit: number; role: string | null }) {
    return Number(
      await this.rpc(
        "waitlist_queue_invites",
        "ids" in who ? { p_ids: who.ids } : { p_ids: null, p_limit: who.limit, p_role: who.role }
      )
    );
  }

  async queueResend(id: string) {
    return (await this.rpc("waitlist_queue_resend", { p_id: id })) === true;
  }

  async setStatus(ids: string[], action: "revoke" | "reject" | "restore") {
    return Number(await this.rpc("admin_waitlist_set_status", { p_ids: ids, p_action: action }));
  }

  async update(id: string, changes: { priorityScore?: number; adminNote?: string | null; source?: string }) {
    await this.run(
      "change the waitlist entry",
      this.db
        .from("waitlist_entries")
        .update({
          ...(changes.priorityScore !== undefined ? { priority_score: changes.priorityScore } : {}),
          ...(changes.adminNote !== undefined ? { admin_note: changes.adminNote } : {}),
          ...(changes.source !== undefined ? { source: changes.source } : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", id)
    );
  }

  async remove(id: string) {
    const rows = await this.run(
      "delete the waitlist entry",
      this.db.from("waitlist_entries").delete().eq("id", id).select("id")
    );
    return rows.length > 0;
  }

  async retryFailed() {
    return Number(await this.rpc("admin_waitlist_retry_failed"));
  }

  async audience(status: WaitlistAudience, role: string | null) {
    return Number(await this.rpc("admin_waitlist_audience", { p_status: status, p_role: role }));
  }

  async listBroadcasts(): Promise<AdminWaitlistBroadcast[]> {
    const rows = (await this.rpc("admin_list_waitlist_broadcasts")) ?? [];
    return rows.map((row: any) => ({
      id: row.id,
      subject: row.subject,
      body: row.body,
      audienceStatus: row.audience_status,
      audienceRole: row.audience_role ?? null,
      state: row.state,
      testedAt: row.tested_at ?? null,
      createdAt: row.created_at,
      startedAt: row.started_at ?? null,
      audience: Number(row.audience),
      queued: Number(row.queued),
      sent: Number(row.sent),
      failed: Number(row.failed),
      cancelled: Number(row.cancelled),
    }));
  }

  async saveBroadcast(
    input: { subject: string; body: string; audienceStatus: WaitlistAudience; audienceRole: string | null },
    createdBy: string
  ): Promise<string> {
    const row = await this.run(
      "save the broadcast",
      this.db
        .from("waitlist_broadcasts")
        .insert({
          subject: input.subject,
          body: input.body,
          audience_status: input.audienceStatus,
          audience_role: input.audienceRole,
          created_by: createdBy,
        })
        .select("id")
        .single()
    );
    return row.id;
  }

  async getDraft(id: string) {
    return this.run(
      "read the broadcast",
      this.db.from("waitlist_broadcasts").select("subject, body").eq("id", id).eq("state", "draft").maybeSingle()
    );
  }

  async markBroadcastTested(id: string) {
    await this.run(
      "record the test",
      this.db.from("waitlist_broadcasts").update({ tested_at: new Date().toISOString() }).eq("id", id)
    );
  }

  async startBroadcast(id: string, expected: number) {
    return Number(await this.rpc("admin_waitlist_start_broadcast", { p_id: id, p_expected: expected }));
  }

  async cancelBroadcast(id: string) {
    return Number(await this.rpc("admin_waitlist_cancel_broadcast", { p_id: id }));
  }

  async deleteDraft(id: string) {
    const rows = await this.run(
      "delete the draft",
      this.db.from("waitlist_broadcasts").delete().eq("id", id).eq("state", "draft").select("id")
    );
    return rows.length > 0;
  }
}
