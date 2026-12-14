import { describe, expect, it } from "vitest";
import {
  moveIdToIndex,
  moveItemToIndex,
  reorderSubsetInFullList,
  sortItemsByPreset,
} from "@/lib/media-order";

describe("media-order helpers", () => {
  const sample = [
    { id: "v1", title: "Scene 10", type: "video", status: "review", createdAt: "2026-01-02T00:00:00Z" },
    { id: "p1", title: "Still 1", type: "photo", status: "approved", createdAt: "2026-01-01T00:00:00Z" },
    { id: "v2", title: "Scene 2", type: "video", status: "approved", createdAt: "2026-01-04T00:00:00Z" },
    { id: "p2", title: "Still 2", type: "photo", status: "review", createdAt: "2026-01-03T00:00:00Z" },
    { id: "v3", title: "Opening", type: "video", status: "review", createdAt: "2026-01-05T00:00:00Z" },
  ];

  describe("reorderSubsetInFullList", () => {
    it("reorders only the subset slots while keeping other items in place", () => {
      const result = reorderSubsetInFullList(sample, ["v3", "v1", "v2"]);
      expect(result.map((i) => i.id)).toEqual(["v3", "p1", "v1", "p2", "v2"]);
    });

    it("ignores unknown or duplicate IDs safely", () => {
      const result = reorderSubsetInFullList(sample, ["v2", "missing", "v2", "v1"]);
      expect(result.map((i) => i.id)).toEqual(["v2", "p1", "v1", "p2", "v3"]);
    });

    it("returns a shallow copy when subset is empty", () => {
      const result = reorderSubsetInFullList(sample, []);
      expect(result.map((i) => i.id)).toEqual(["v1", "p1", "v2", "p2", "v3"]);
      expect(result).not.toBe(sample);
    });
  });

  describe("moveItemToIndex / moveIdToIndex", () => {
    it("moves an item to the front (#0)", () => {
      expect(moveItemToIndex(sample, "v3", 0).map((i) => i.id)).toEqual([
        "v3",
        "v1",
        "p1",
        "v2",
        "p2",
      ]);
      expect(moveIdToIndex(["a", "b", "c"], "c", 0)).toEqual(["c", "a", "b"]);
    });

    it("moves an item to the end", () => {
      expect(moveItemToIndex(sample, "v1", 99).map((i) => i.id)).toEqual([
        "p1",
        "v2",
        "p2",
        "v3",
        "v1",
      ]);
      expect(moveIdToIndex(["a", "b", "c"], "a", 2)).toEqual(["b", "c", "a"]);
    });
  });

  describe("sortItemsByPreset", () => {
    const accessors = {
      getTitle: (i: (typeof sample)[number]) => i.title,
      getCreatedAt: (i: (typeof sample)[number]) => i.createdAt,
      isApproved: (i: (typeof sample)[number]) => i.status === "approved",
      isVideo: (i: (typeof sample)[number]) => i.type === "video",
    };

    it("sorts naturally by title A-Z (Scene 2 before Scene 10)", () => {
      const sorted = sortItemsByPreset(sample, "title-asc", accessors);
      expect(sorted.map((i) => i.title)).toEqual([
        "Opening",
        "Scene 2",
        "Scene 10",
        "Still 1",
        "Still 2",
      ]);
    });

    it("sorts by title Z-A", () => {
      const sorted = sortItemsByPreset(sample, "title-desc", accessors);
      expect(sorted.map((i) => i.title)).toEqual([
        "Still 2",
        "Still 1",
        "Scene 10",
        "Scene 2",
        "Opening",
      ]);
    });

    it("sorts newest and oldest first", () => {
      expect(sortItemsByPreset(sample, "newest", accessors).map((i) => i.id)).toEqual([
        "v3",
        "v2",
        "p2",
        "v1",
        "p1",
      ]);
      expect(sortItemsByPreset(sample, "oldest", accessors).map((i) => i.id)).toEqual([
        "p1",
        "v1",
        "p2",
        "v2",
        "v3",
      ]);
    });

    it("sorts approved first while preserving relative order", () => {
      expect(sortItemsByPreset(sample, "approved-first", accessors).map((i) => i.id)).toEqual([
        "p1",
        "v2",
        "v1",
        "p2",
        "v3",
      ]);
    });

    it("sorts videos first or photos first while preserving relative order", () => {
      expect(sortItemsByPreset(sample, "videos-first", accessors).map((i) => i.id)).toEqual([
        "v1",
        "v2",
        "v3",
        "p1",
        "p2",
      ]);
      expect(sortItemsByPreset(sample, "photos-first", accessors).map((i) => i.id)).toEqual([
        "p1",
        "p2",
        "v1",
        "v2",
        "v3",
      ]);
    });
  });
});
