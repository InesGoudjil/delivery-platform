/**
 * Which notes and replies are new to a studio member: written by the client, after the last time
 * this member looked at that file version's notes.
 */

/** Per file version, how far this member has seen. null: unknown, so nothing is marked new. */
export type SeenThrough = ReadonlyMap<string, string> | null;

interface StoredNote {
  id: string;
  assetVersionId: string;
  /** Clients write without a user id. */
  authorUserId?: string | null;
  createdAt: string;
  replies?: { id: string; authorUserId?: string | null; createdAt: string }[];
}

/** The ids of the notes and replies that are new to the member. */
export function newNoteIds(notes: readonly StoredNote[], seen: SeenThrough): Set<string> {
  const ids = new Set<string>();
  if (!seen) return ids;
  for (const note of notes) {
    const seenAt = seen.get(note.assetVersionId);
    const limit = seenAt ? Date.parse(seenAt) : -Infinity;
    for (const item of [note, ...(note.replies ?? [])]) {
      if (item.authorUserId == null && Date.parse(item.createdAt) > limit) ids.add(item.id);
    }
  }
  return ids;
}

interface ShownNote {
  id: string;
  assetVersionId?: string;
  createdAt: string;
  isNew?: boolean;
  replies?: { id: string; createdAt: string; isNew?: boolean }[];
}

/** The same notes with `isNew` set on the new ones. */
export function flagNewNotes<T extends ShownNote>(notes: readonly T[], ids: ReadonlySet<string>): T[] {
  return notes.map((note) => ({
    ...note,
    isNew: ids.has(note.id),
    replies: note.replies?.map((reply) => ({ ...reply, isNew: ids.has(reply.id) })),
  }));
}

/** New notes and replies not looked at yet, leaving out what was seen since the page loaded. */
export function unseenIds(notes: readonly ShownNote[], seenHere: ReadonlySet<string>): string[] {
  return notes
    .flatMap((note) => [note, ...(note.replies ?? [])])
    .filter((item) => item.isNew && !seenHere.has(item.id))
    .map((item) => item.id);
}

/** The note to open for the newest unseen note or reply: the reply's own note. */
export function newestUnseenNote<T extends ShownNote>(notes: readonly T[], seenHere: ReadonlySet<string>): T | null {
  let found: T | null = null;
  let newest = -Infinity;
  for (const note of notes) {
    for (const item of [note, ...(note.replies ?? [])]) {
      const at = Date.parse(item.createdAt);
      if (item.isNew && !seenHere.has(item.id) && at > newest) {
        newest = at;
        found = note;
      }
    }
  }
  return found;
}

/**
 * The newest time among the items that came flagged from the server. The member's own unsaved
 * notes are left out: their time is this browser's clock.
 */
export function seenThroughOf(notes: readonly ShownNote[], ids: ReadonlySet<string>): string | null {
  let latest: string | null = null;
  for (const note of notes) {
    for (const item of [note, ...(note.replies ?? [])]) {
      if (ids.has(item.id) && (!latest || Date.parse(item.createdAt) >= Date.parse(latest))) latest = item.createdAt;
    }
  }
  return latest;
}
