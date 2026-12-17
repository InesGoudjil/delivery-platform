export type MediaSortPreset =
  | "title-asc"
  | "title-desc"
  | "newest"
  | "oldest"
  | "approved-first"
  | "videos-first"
  | "photos-first";

export interface MediaSortOption {
  id: MediaSortPreset;
  label: string;
}

export interface SortAccessors<T> {
  getTitle: (item: T) => string;
  getCreatedAt?: (item: T) => string | number | null | undefined;
  isApproved?: (item: T) => boolean;
  isVideo?: (item: T) => boolean;
}

/**
 * Merges a newly ordered subset of IDs back into the full list by filling only the indices
 * previously occupied by those subset items. Items outside the subset stay in their exact slots.
 *
 * Example:
 *   fullList = [V1, P1, V2, P2, V3]
 *   subsetIdsInNewOrder = [V3, V1, V2]
 *   result   = [V3, P1, V1, P2, V2]
 */
export function reorderSubsetInFullList<T extends { id: string }>(
  fullList: readonly T[],
  subsetIdsInNewOrder: readonly string[]
): T[] {
  if (subsetIdsInNewOrder.length === 0 || fullList.length === 0) {
    return [...fullList];
  }

  const byId = new Map(fullList.map((item) => [item.id, item]));
  const orderedSubset: T[] = [];
  const subsetIdSet = new Set<string>();

  for (const id of subsetIdsInNewOrder) {
    const item = byId.get(id);
    if (item && !subsetIdSet.has(id)) {
      subsetIdSet.add(id);
      orderedSubset.push(item);
    }
  }

  if (orderedSubset.length === 0) {
    return [...fullList];
  }

  let cursor = 0;
  return fullList.map((item) => {
    if (subsetIdSet.has(item.id)) {
      const replacement = orderedSubset[cursor++];
      return replacement ?? item;
    }
    return item;
  });
}

/**
 * Moves a single item identified by `id` to `targetIndex` (clamped to valid bounds).
 * Returns the original array reference if no move occurs.
 */
export function moveItemToIndex<T extends { id: string }>(
  list: readonly T[],
  id: string,
  targetIndex: number
): T[] {
  const fromIndex = list.findIndex((item) => item.id === id);
  if (fromIndex === -1) return [...list];

  const clampedTarget = Math.max(0, Math.min(targetIndex, list.length - 1));
  if (fromIndex === clampedTarget) return [...list];

  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTarget, 0, moved);
  return next;
}

/**
 * Moves a single ID in an ID array to `targetIndex`.
 */
export function moveIdToIndex(
  ids: readonly string[],
  id: string,
  targetIndex: number
): string[] {
  const fromIndex = ids.indexOf(id);
  if (fromIndex === -1) return [...ids];

  const clampedTarget = Math.max(0, Math.min(targetIndex, ids.length - 1));
  if (fromIndex === clampedTarget) return [...ids];

  const next = [...ids];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(clampedTarget, 0, moved);
  return next;
}

function toTimestamp(value: string | number | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function compareTimestamps(
  ta: number | null,
  tb: number | null,
  direction: "newest" | "oldest"
): number {
  if (ta === null && tb === null) return 0;
  if (ta === null) return 1;
  if (tb === null) return -1;
  return direction === "newest" ? tb - ta : ta - tb;
}

/**
 * Sorts a list of items according to a quick-sort preset using a stable comparator.
 */
export function sortItemsByPreset<T>(
  items: readonly T[],
  preset: MediaSortPreset,
  accessors: SortAccessors<T>
): T[] {
  const indexed = items.map((item, index) => ({ item, index }));

  indexed.sort((a, b) => {
    let diff = 0;

    switch (preset) {
      case "title-asc":
        diff = accessors
          .getTitle(a.item)
          .localeCompare(accessors.getTitle(b.item), undefined, {
            numeric: true,
            sensitivity: "base",
          });
        break;
      case "title-desc":
        diff = accessors
          .getTitle(b.item)
          .localeCompare(accessors.getTitle(a.item), undefined, {
            numeric: true,
            sensitivity: "base",
          });
        break;
      case "newest": {
        const ta = toTimestamp(accessors.getCreatedAt?.(a.item));
        const tb = toTimestamp(accessors.getCreatedAt?.(b.item));
        diff = compareTimestamps(ta, tb, "newest");
        break;
      }
      case "oldest": {
        const ta = toTimestamp(accessors.getCreatedAt?.(a.item));
        const tb = toTimestamp(accessors.getCreatedAt?.(b.item));
        diff = compareTimestamps(ta, tb, "oldest");
        break;
      }
      case "approved-first": {
        const aa = accessors.isApproved?.(a.item) ? 0 : 1;
        const ab = accessors.isApproved?.(b.item) ? 0 : 1;
        diff = aa - ab;
        break;
      }
      case "videos-first": {
        const va = accessors.isVideo?.(a.item) ? 0 : 1;
        const vb = accessors.isVideo?.(b.item) ? 0 : 1;
        diff = va - vb;
        break;
      }
      case "photos-first": {
        const pa = accessors.isVideo?.(a.item) ? 1 : 0;
        const pb = accessors.isVideo?.(b.item) ? 1 : 0;
        diff = pa - pb;
        break;
      }
    }

    return diff !== 0 ? diff : a.index - b.index;
  });

  return indexed.map((entry) => entry.item);
}
