/**
 * The studio's deliveries list (/[workspace]/deliveries): which rooms a status tab, a search
 * and a client filter show, in what order, and the line of activity on each card.
 *
 * Pure functions, so the server render and the browser agree, and tests can pin the rules.
 */
import type { DeliveryStatus } from "@/core/entities/delivery";
import { timeAgo } from "@/lib/share-links/format";

/** One room as the list shows it. */
export interface DeliveryProjectItem {
  id: string;
  title: string;
  description: string | null;
  clientId: string | null;
  clientName: string;
  version: string;
  duration: string;
  status: DeliveryStatus;
  shareToken: string;
  /** The primary link's short code, when short links are on and it has one: what copy and share send. */
  shortCode?: string | null;
  passcodeProtected: boolean;
  downloadsAllowed: boolean;
  assetsCount?: number;
  /** Every note on the room's files. */
  commentsCount: number;
  /** Unresolved notes written by the client. */
  openNotesCount: number;
  createdAt: string;
  /** The latest note, reply, client visit or download, new file, approval or room edit. */
  lastActivityAt: string;
  lastNoteAt: string | null;
  /** Last client visit and download. null: never. undefined: unknown, so say nothing. */
  lastOpenedAt?: string | null;
  lastDownloadedAt?: string | null;
  approvedAt: string | null;
  approvedByName: string | null;
}

/* -------------------------------------------------------------------------- */
/* Tabs                                                                       */
/* -------------------------------------------------------------------------- */

export type DeliveryTab = "all" | "needs_reply" | "in_review" | "approved" | "archived";

export const DELIVERY_TABS: ReadonlyArray<{ id: DeliveryTab; label: string }> = [
  { id: "all", label: "All" },
  { id: "needs_reply", label: "Needs reply" },
  { id: "in_review", label: "In review" },
  { id: "approved", label: "Approved" },
  { id: "archived", label: "Archived" },
];

/** The tab in the URL (?status=…). Anything else is "all". */
export function parseDeliveryTab(value: string | null | undefined): DeliveryTab {
  return DELIVERY_TABS.find((tab) => tab.id === value)?.id ?? "all";
}

/** "All" leaves archived rooms out; they have their own tab. Drafts count as in review. */
export function inTab(item: DeliveryProjectItem, tab: DeliveryTab): boolean {
  switch (tab) {
    case "all":
      return item.status !== "archived";
    case "needs_reply":
      return item.status !== "archived" && item.openNotesCount > 0;
    case "in_review":
      return item.status === "in_review" || item.status === "draft";
    case "approved":
      return item.status === "approved";
    case "archived":
      return item.status === "archived";
  }
}

/* -------------------------------------------------------------------------- */
/* Sort                                                                       */
/* -------------------------------------------------------------------------- */

/** What the list can be ordered by: the sort menu's choices and the list view's columns. */
export type DeliverySortKey = "activity" | "created" | "name" | "client" | "files" | "notes";

export type SortDirection = "asc" | "desc";

/**
 * A sort as the URL writes it (?sort=…). Each key's usual direction keeps the short name the sort
 * menu has always used; the other direction, which a second click on a list view column picks,
 * gets a suffix.
 */
export type DeliverySort =
  | "activity"
  | "activity-asc"
  | "newest"
  | "oldest"
  | "name"
  | "name-desc"
  | "client"
  | "client-desc"
  | "files"
  | "files-asc"
  | "notes"
  | "notes-asc";

export interface DeliverySortOption {
  id: DeliverySort;
  key: DeliverySortKey;
  direction: SortDirection;
  label: string;
}

/** Every sort. The first of each key is its usual direction, the one a column's first click picks. */
const SORT_OPTIONS: ReadonlyArray<DeliverySortOption> = [
  { id: "activity", key: "activity", direction: "desc", label: "Latest activity" },
  { id: "activity-asc", key: "activity", direction: "asc", label: "Oldest activity" },
  { id: "newest", key: "created", direction: "desc", label: "Newest first" },
  { id: "oldest", key: "created", direction: "asc", label: "Oldest first" },
  { id: "name", key: "name", direction: "asc", label: "Name A–Z" },
  { id: "name-desc", key: "name", direction: "desc", label: "Name Z–A" },
  { id: "client", key: "client", direction: "asc", label: "Client A–Z" },
  { id: "client-desc", key: "client", direction: "desc", label: "Client Z–A" },
  { id: "files", key: "files", direction: "desc", label: "Most files" },
  { id: "files-asc", key: "files", direction: "asc", label: "Fewest files" },
  { id: "notes", key: "notes", direction: "desc", label: "Most open notes" },
  { id: "notes-asc", key: "notes", direction: "asc", label: "Fewest open notes" },
];

export const DEFAULT_DELIVERY_SORT: DeliverySort = "activity";

const MENU_SORTS: ReadonlyArray<DeliverySort> = ["activity", "newest", "oldest", "name", "notes"];

/** The sort menu's choices. The list view's columns can sort every other way too. */
export const DELIVERY_SORTS: ReadonlyArray<DeliverySortOption> = SORT_OPTIONS.filter((option) =>
  MENU_SORTS.includes(option.id)
);

/** The sort in the URL (?sort=…). Anything else is the default, latest activity. */
export function parseDeliverySort(value: string | null | undefined): DeliverySort {
  return SORT_OPTIONS.find((sort) => sort.id === value)?.id ?? DEFAULT_DELIVERY_SORT;
}

export function deliverySortOption(sort: DeliverySort): DeliverySortOption {
  return SORT_OPTIONS.find((option) => option.id === sort) ?? SORT_OPTIONS[0];
}

/** The first click on a column sorts it its usual way; another click on it reverses the order. */
export function nextColumnSort(current: DeliverySort, key: DeliverySortKey): DeliverySort {
  const options = SORT_OPTIONS.filter((option) => option.key === key);
  const { key: currentKey, direction } = deliverySortOption(current);
  if (currentKey !== key) return options[0].id;
  return (options.find((option) => option.direction !== direction) ?? options[0]).id;
}

function timeOf(iso: string | null | undefined): number {
  const time = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(time) ? time : 0;
}

type Compare = (a: DeliveryProjectItem, b: DeliveryProjectItem) => number;

// A fixed locale, so the server and the browser order names the same way.
const NAMES = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/** Each key, smallest first. */
const ASCENDING: Record<DeliverySortKey, Compare> = {
  activity: (a, b) => timeOf(a.lastActivityAt) - timeOf(b.lastActivityAt),
  created: (a, b) => timeOf(a.createdAt) - timeOf(b.createdAt),
  name: (a, b) => NAMES.compare(a.title, b.title),
  client: (a, b) => NAMES.compare(a.clientName, b.clientName),
  files: (a, b) => (a.assetsCount ?? 0) - (b.assetsCount ?? 0),
  notes: (a, b) => a.openNotesCount - b.openNotesCount,
};

const newestFirst: Compare = (a, b) => timeOf(b.createdAt) - timeOf(a.createdAt);
const byActivity: Compare = (a, b) => timeOf(b.lastActivityAt) - timeOf(a.lastActivityAt) || newestFirst(a, b);

/** Ties go the same way in either direction: the latest activity first, then the newest room. */
function compareFor(sort: DeliverySort): Compare {
  const { key, direction } = deliverySortOption(sort);
  const sign = direction === "asc" ? 1 : -1;
  const tie = key === "activity" ? newestFirst : byActivity;
  return (a, b) => sign * ASCENDING[key](a, b) || tie(a, b);
}

/* -------------------------------------------------------------------------- */
/* Search and the whole query                                                 */
/* -------------------------------------------------------------------------- */

/** Latin accents, and the Arabic short vowels and dagger alif. */
const COMBINING_MARKS = /[̀-ًͯ-ٰٟ]/g;

/** Lowercase, without accents: "Café Noël" matches "cafe noel". */
export function foldForSearch(value: string): string {
  return value.normalize("NFD").replace(COMBINING_MARKS, "").toLowerCase();
}

/** Every word of the search is somewhere in the title, the client's name or the description. */
export function matchesSearch(item: DeliveryProjectItem, search: string): boolean {
  const words = foldForSearch(search).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const text = foldForSearch(`${item.title} ${item.clientName} ${item.description ?? ""}`);
  return words.every((word) => text.includes(word));
}

export interface DeliveryListQuery {
  tab: DeliveryTab;
  search: string;
  sort: DeliverySort;
  /** Only this client's rooms. */
  clientId: string | null;
}

function refined(item: DeliveryProjectItem, query: Pick<DeliveryListQuery, "search" | "clientId">): boolean {
  return (!query.clientId || item.clientId === query.clientId) && matchesSearch(item, query.search);
}

/** The rooms the list shows, in order. */
export function selectDeliveries(items: DeliveryProjectItem[], query: DeliveryListQuery): DeliveryProjectItem[] {
  return items.filter((item) => inTab(item, query.tab) && refined(item, query)).sort(compareFor(query.sort));
}

/** How many rooms each tab would show with the current search and client filter. */
export function countByTab(
  items: DeliveryProjectItem[],
  query: Pick<DeliveryListQuery, "search" | "clientId">
): Record<DeliveryTab, number> {
  const counts: Record<DeliveryTab, number> = { all: 0, needs_reply: 0, in_review: 0, approved: 0, archived: 0 };
  for (const item of items) {
    if (!refined(item, query)) continue;
    for (const { id } of DELIVERY_TABS) {
      if (inTab(item, id)) counts[id] += 1;
    }
  }
  return counts;
}

/* -------------------------------------------------------------------------- */
/* Activity line                                                              */
/* -------------------------------------------------------------------------- */

const DAY = 24 * 60 * 60 * 1000;

const plural = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"} ago`;

/**
 * "just now", "5 min ago", "3 h ago", "2 days ago", then weeks, months and years. Never a
 * date, so the server and the browser say the same thing whatever their time zones.
 */
export function relativeTime(iso: string, now: number): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const days = Math.floor(Math.max(0, now - time) / DAY);
  if (days < 7) return timeAgo(iso, now);
  if (days < 30) return plural(Math.floor(days / 7), "week");
  if (days < 365) return plural(Math.floor(days / 30), "month");
  return plural(Math.floor(days / 365), "year");
}

export type DeliveryActivityKind =
  | "archived"
  | "notes"
  | "approved"
  | "downloaded"
  | "opened"
  | "empty"
  | "unopened"
  | "created";

/** The one thing worth knowing about a room at a glance, most urgent first. */
export function describeActivity(item: DeliveryProjectItem, now: number): { kind: DeliveryActivityKind; label: string } {
  if (item.status === "archived") return { kind: "archived", label: "Archived" };

  if (item.openNotesCount > 0) {
    return item.lastNoteAt
      ? { kind: "notes", label: `Last note ${relativeTime(item.lastNoteAt, now)}` }
      : { kind: "notes", label: `${item.openNotesCount} open notes` };
  }

  if (item.status === "approved") {
    const who = item.approvedByName?.trim() || "";
    if (!item.approvedAt) return { kind: "approved", label: who ? `Approved by ${who}` : "Approved" };
    const when = relativeTime(item.approvedAt, now);
    return { kind: "approved", label: who ? `${who} approved ${when}` : `Approved ${when}` };
  }

  const opened = item.lastOpenedAt;
  const downloaded = item.lastDownloadedAt;
  if (downloaded && (!opened || timeOf(downloaded) >= timeOf(opened))) {
    return { kind: "downloaded", label: `Client downloaded ${relativeTime(downloaded, now)}` };
  }
  if (opened) return { kind: "opened", label: `Client opened ${relativeTime(opened, now)}` };
  if ((item.assetsCount ?? 0) === 0) return { kind: "empty", label: "No files yet" };
  if (opened === null) return { kind: "unopened", label: "Not opened yet" };
  return { kind: "created", label: `Created ${relativeTime(item.createdAt, now)}` };
}

/* -------------------------------------------------------------------------- */
/* Dates                                                                      */
/* -------------------------------------------------------------------------- */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/**
 * "12 Nov", with the year when it isn't this year's: "3 Feb 2025". In UTC, so the server and the
 * browser print the same day.
 */
export function shortDate(iso: string, now: number): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  const day = `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
  return date.getUTCFullYear() === new Date(now).getUTCFullYear() ? day : `${day} ${date.getUTCFullYear()}`;
}

/** "12 Nov 2026, 14:03 UTC": the exact time, for a tooltip. */
export function fullDate(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  const date = new Date(time);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}, ${hh}:${mm} UTC`;
}
