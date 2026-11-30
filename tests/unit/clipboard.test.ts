import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: { error: toastError } }));

import { COPY_BY_HAND, copyText, copyToClipboard } from "@/lib/clipboard";

/** A document whose copy command runs the page's copy listeners, like a browser's does. */
function fakeDocument(command: boolean | "throw" = true) {
  const listeners = new Set<(event: unknown) => void>();
  const setData = vi.fn();
  const saved = { saved: true };
  const holder = { textContent: "", style: { cssText: "" }, setAttribute: vi.fn(), remove: vi.fn() };
  const selection = {
    rangeCount: 1,
    getRangeAt: vi.fn(() => saved),
    removeAllRanges: vi.fn(),
    addRange: vi.fn(),
  };
  const doc = {
    body: { appendChild: vi.fn() },
    createElement: vi.fn(() => holder),
    createRange: vi.fn(() => ({ selectNodeContents: vi.fn() })),
    getSelection: vi.fn(() => selection),
    addEventListener: vi.fn((_type: string, listener: (event: unknown) => void) => listeners.add(listener)),
    removeEventListener: vi.fn((_type: string, listener: (event: unknown) => void) => listeners.delete(listener)),
    execCommand: vi.fn(() => {
      if (command === "throw") throw new Error("not supported");
      for (const listener of listeners) {
        listener({ clipboardData: { setData }, preventDefault: vi.fn(), stopPropagation: vi.fn() });
      }
      return command;
    }),
  };
  vi.stubGlobal("document", doc);
  return { doc, holder, listeners, saved, selection, setData };
}

function stubClipboard(clipboard: Partial<Clipboard> | undefined) {
  vi.stubGlobal("navigator", clipboard ? { clipboard } : {});
}

/** Records what each ClipboardItem was given. */
class FakeClipboardItem {
  static made: FakeClipboardItem[] = [];
  constructor(readonly items: Record<string, Promise<Blob>>) {
    FakeClipboardItem.made.push(this);
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  toastError.mockReset();
  FakeClipboardItem.made = [];
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("copyText", () => {
  it("uses the Clipboard API when it works", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });
    const { doc } = fakeDocument();

    await expect(copyText("https://cinespace.pro/r/abc")).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("https://cinespace.pro/r/abc");
    expect(doc.execCommand).not.toHaveBeenCalled();
  });

  it("falls back to the copy command when the browser refuses, with the exact text", async () => {
    stubClipboard({ writeText: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")) });
    const { doc, holder, listeners, saved, selection, setData } = fakeDocument();
    const text = "Review link: https://cinespace.pro/deliver/t\nPasscode: amber-fox";

    await expect(copyText(text)).resolves.toBe(true);
    expect(doc.execCommand).toHaveBeenCalledWith("copy");
    expect(setData).toHaveBeenCalledWith("text/plain", text);
    // Cleans up: the hidden element, the listener, and the selection the user had.
    expect(holder.remove).toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    expect(selection.addRange).toHaveBeenLastCalledWith(saved);
  });

  it("uses the copy command where the Clipboard API is missing (plain http)", async () => {
    stubClipboard(undefined);
    const { doc } = fakeDocument();

    await expect(copyText("abc")).resolves.toBe(true);
    expect(doc.execCommand).toHaveBeenCalledWith("copy");
  });

  it("says false when both ways fail", async () => {
    stubClipboard({ writeText: vi.fn().mockRejectedValue(new Error("Document is not focused.")) });
    fakeDocument(false);
    await expect(copyText("abc")).resolves.toBe(false);

    fakeDocument("throw");
    await expect(copyText("abc")).resolves.toBe(false);
  });

  it("says false on the server, without throwing", async () => {
    vi.stubGlobal("navigator", undefined);
    vi.stubGlobal("document", undefined);
    await expect(copyText("abc")).resolves.toBe(false);
  });

  it("starts the write during the click when the text is still on its way", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    stubClipboard({ write, writeText });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    const text = deferred<string>();

    const copying = copyText(text.promise);
    // Called before the text exists: Safari refuses a write that only starts after a server call.
    expect(write).toHaveBeenCalledTimes(1);

    text.resolve("Review link: x\nPasscode: y");
    await expect(copying).resolves.toBe(true);
    const blob = await FakeClipboardItem.made[0].items["text/plain"];
    await expect(blob.text()).resolves.toBe("Review link: x\nPasscode: y");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("waits for the text and copies it when that early write isn't supported", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ write: vi.fn().mockRejectedValue(new Error("Type not supported")), writeText });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);

    await expect(copyText(Promise.resolve("later"))).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("later");
  });

  it("waits for the text where ClipboardItem doesn't exist", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard({ writeText });

    await expect(copyText(Promise.resolve("later"))).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith("later");
  });

  it("rejects with the text's own error, so the caller can show it", async () => {
    const write = vi.fn((items: FakeClipboardItem[]) => items[0].items["text/plain"].then(() => undefined));
    const writeText = vi.fn();
    stubClipboard({ write: write as unknown as Clipboard["write"], writeText });
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);

    await expect(copyText(Promise.reject(new Error("This link has no passcode.")))).rejects.toThrow(
      "This link has no passcode."
    );
    expect(writeText).not.toHaveBeenCalled();
  });
});

describe("copyToClipboard", () => {
  it("shows no toast when the copy works", async () => {
    stubClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    await expect(copyToClipboard("abc", "the review link")).resolves.toBe(true);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("shows one error toast naming the thing when it fails", async () => {
    stubClipboard(undefined);
    fakeDocument(false);

    await expect(copyToClipboard("abc", "the review link")).resolves.toBe(false);
    expect(toastError).toHaveBeenCalledWith("Couldn't copy the review link", {
      id: "copy-failed",
      description: "Your browser didn't allow it. Try again.",
    });

    await copyToClipboard("abc", "the passcode", COPY_BY_HAND);
    expect(toastError).toHaveBeenLastCalledWith("Couldn't copy the passcode", {
      id: "copy-failed",
      description: "Select it and copy it yourself.",
    });
  });
});
