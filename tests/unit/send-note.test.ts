import { beforeEach, describe, expect, it, vi } from "vitest";
import { sendNote } from "@/components/workspaces/asset-lightbox/send-note";

const steps = (save: () => Promise<{ id?: string; error?: string }>) => ({
  show: vi.fn(),
  save: vi.fn(save),
  saved: vi.fn(),
  failed: vi.fn(),
});

describe("sending a note", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("shows the note first, and confirms it only once it's saved", async () => {
    const note = steps(async () => ({ id: "real" }));
    expect(await sendNote(note)).toBe(true);
    expect(note.show.mock.invocationCallOrder[0]).toBeLessThan(note.save.mock.invocationCallOrder[0]);
    expect(note.saved).toHaveBeenCalledWith("real");
    expect(note.failed).not.toHaveBeenCalled();
  });

  it.each([
    ["the server refuses it", async () => ({ error: "Too many comments." }), "Too many comments."],
    ["the server can't be reached", async () => { throw new Error("Failed to fetch"); }, undefined],
    ["nothing confirms it was saved", async () => ({}), undefined],
  ])("takes it away again when %s", async (_, save, message) => {
    const note = steps(save);
    expect(await sendNote(note)).toBe(false);
    expect(note.failed).toHaveBeenCalledWith(message);
    expect(note.saved).not.toHaveBeenCalled();
  });
});
