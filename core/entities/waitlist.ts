export type WaitlistStatus = "pending" | "invited" | "registered" | "rejected";

export const WAITLIST_ROLES = ["Filmmaker", "Studio", "Agency", "Other"] as const;
export type WaitlistRole = (typeof WAITLIST_ROLES)[number];

/** What an invite link needs to know about its person. The token itself is never stored. */
export interface WaitlistEntry {
  id: string;
  email: string;
  status: WaitlistStatus;
  inviteExpiresAt: string | null;
}

export interface JoinWaitlistDTO {
  email: string;
  name?: string | null;
  role?: string | null;
  referralCode?: string | null;
}

/** Joining is refused for now: too many people joined in the last hour. Never shown as such. */
export class WaitlistBusyError extends Error {}

/** What the confirmation link opens. */
export interface WaitlistConfirmation {
  entryId: string;
  /** Place in the queue; null when they aren't pending any more. */
  position: number | null;
  referralCode: string;
  /** True when the link was opened before: nothing changed. */
  alreadyConfirmed: boolean;
}

/** What an invite link opens. `used` and `expired` are told apart so the page can say which. */
export type WaitlistInviteCheck =
  | { state: "valid"; entry: WaitlistEntry }
  | { state: "expired" | "used" | "unknown"; entry?: undefined };

export type WaitlistMessageKind = "confirmation" | "invite" | "reminder" | "broadcast";
export type WaitlistMessageState = "queued" | "sending" | "sent" | "failed" | "cancelled";

/** An outbox message handed over for sending. */
export interface WaitlistDueMessage {
  id: string;
  kind: WaitlistMessageKind;
  attempts: number;
  entryId: string;
  email: string;
  name: string | null;
  status: WaitlistStatus;
  referralCode: string;
  position: number | null;
  unsubscribeToken: string;
  /** When they confirmed their address; null until they click the confirmation link. */
  confirmedAt: string | null;
  /** Broadcasts only. */
  subject: string | null;
  body: string | null;
}

// ---------------------------------------------------------------------------
// Admin -> Waitlist
// ---------------------------------------------------------------------------

export const WAITLIST_SORTS = ["queue", "email", "referrals", "created_at", "invited_at"] as const;
export const WAITLIST_STATUS_FILTERS = ["pending", "invited", "expired", "registered", "rejected"] as const;
export const WAITLIST_EMAIL_STATES = ["queued", "sending", "sent", "failed"] as const;
export const WAITLIST_SOURCES = ["public", "admin"] as const;
export const WAITLIST_AUDIENCES = ["pending", "invited", "registered", "all"] as const;
export type WaitlistAudience = (typeof WAITLIST_AUDIENCES)[number];

export interface AdminWaitlistQuery {
  search?: string | null;
  status?: string | null;
  role?: string | null;
  source?: string | null;
  emailState?: string | null;
  sort?: (typeof WAITLIST_SORTS)[number];
  desc?: boolean;
  limit: number;
  offset: number;
}

export interface AdminWaitlistRow {
  id: string;
  email: string;
  name: string | null;
  status: WaitlistStatus;
  role: string | null;
  source: string;
  referralCount: number;
  priorityScore: number;
  /** Place in the queue; null unless pending. */
  position: number | null;
  createdAt: string;
  invitedAt: string | null;
  inviteExpiresAt: string | null;
  registeredAt: string | null;
  registeredUserId: string | null;
  unsubscribedAt: string | null;
  adminNote: string | null;
  referredById: string | null;
  referredByEmail: string | null;
  /** Their latest email that wasn't cancelled. */
  emailKind: WaitlistMessageKind | null;
  emailState: WaitlistMessageState | null;
  emailError: string | null;
}

export interface AdminWaitlistMessage {
  id: string;
  kind: WaitlistMessageKind;
  state: WaitlistMessageState;
  attempts: number;
  lastError: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface AdminWaitlistStats {
  total: number;
  pending: number;
  invited: number;
  registered: number;
  rejected: number;
  unsubscribed: number;
  joined7d: number;
  expiredInvites: number;
  everInvited: number;
  /** Signed up, of everInvited. */
  invitesUsed: number;
  failedEmails: number;
  queuedEmails: number;
}

export interface AdminWaitlistBroadcast {
  id: string;
  subject: string;
  body: string;
  audienceStatus: WaitlistAudience;
  audienceRole: string | null;
  state: "draft" | "sending" | "cancelled";
  testedAt: string | null;
  createdAt: string;
  startedAt: string | null;
  /** Recipients: now for a draft, when it was sent otherwise. */
  audience: number;
  queued: number;
  sent: number;
  failed: number;
  cancelled: number;
}
