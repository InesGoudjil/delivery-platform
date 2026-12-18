import { describe, expect, it } from "vitest";
import { flagNewNotes, newNoteIds, newestUnseenNote, seenThroughOf, unseenIds } from "@/lib/feedback/new-notes";

const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, "0")}:00Z`;
const notes = [
  { id: "n1", assetVersionId: "v1", authorUserId: null, createdAt: at(1), replies: [
    { id: "studio", authorUserId: "u", createdAt: at(20) },
    { id: "r1", authorUserId: null, createdAt: at(30) },
  ] },
  { id: "n2", assetVersionId: "v1", authorUserId: null, createdAt: at(10), replies: [] },
  { id: "n3", assetVersionId: "v2", authorUserId: null, createdAt: at(2), replies: [] },
];
const none = new Set<string>();

describe("new notes", () => {
  it("marks client notes and replies after the seen time, per version, never the studio's", () => {
    expect([...newNoteIds(notes, new Map([["v1", at(5)]]))]).toEqual(["r1", "n2", "n3"]);
  });
  it("marks nothing when the seen times can't be read", () => {
    expect(newNoteIds(notes, null).size).toBe(0);
  });
  it("doesn't mark a note seen at its exact time", () => {
    expect(newNoteIds([notes[1]], new Map([["v1", at(10)]])).size).toBe(0);
  });
  it("a new reply on an old note opens that note", () => {
    const flagged = flagNewNotes(notes, new Set(["r1", "n2"]));
    expect(newestUnseenNote(flagged, none)?.id).toBe("n1");
    expect(newestUnseenNote(flagged, new Set(["r1"]))?.id).toBe("n2");
    expect(newestUnseenNote(flagged, new Set(["r1", "n2"]))).toBeNull();
    expect(unseenIds(flagged, new Set(["n2"]))).toEqual(["r1"]);
  });
  it("seen goes up to the newest marked item, not the member's own later ones", () => {
    expect(seenThroughOf(notes, new Set(["n1", "n2"]))).toBe(at(10));
    expect(seenThroughOf(notes, none)).toBeNull();
  });
});
