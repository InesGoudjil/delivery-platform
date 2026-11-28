import { toast } from "sonner";

/** Text to copy, or a promise of it when it needs a server call first. */
export type CopySource = string | Promise<string>;

/** `copyToClipboard`'s hint for when the text is on screen. */
export const COPY_BY_HAND = "Select it and copy it yourself.";

/**
 * Puts text on the clipboard and says whether it worked. `navigator.clipboard` calls reject when
 * the page isn't focused or the browser refuses, and the API is missing outside secure contexts
 * (plain http, such as a phone on the LAN in development). The old copy command covers some of
 * those cases, so it's tried last.
 *
 * Pass a promise when the text needs a server call first (a passcode, say). Safari only allows a
 * clipboard write during the click itself, so the write starts now and fills in when the text
 * arrives. If the promise rejects, this rejects with the same error.
 */
export async function copyText(source: CopySource): Promise<boolean> {
  if (typeof source !== "string") {
    if (await writePending(source)) return true;
    return copyText(await source);
  }
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(source);
      return true;
    }
  } catch {
    // Refused: try the copy command below.
  }
  return copyWithCommand(source);
}

/**
 * Copies, or shows an error toast when the browser refuses. Show "Copied" only when this returns
 * true. `what` names the thing ("the review link"); `hint` replaces the default advice.
 */
export async function copyToClipboard(source: CopySource, what: string, hint?: string): Promise<boolean> {
  const copied = await copyText(source);
  if (!copied) {
    toast.error(`Couldn't copy ${what}`, {
      id: "copy-failed",
      description: hint ?? "Your browser didn't allow it. Try again.",
    });
  }
  return copied;
}

async function writePending(source: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem === "undefined" || typeof navigator === "undefined" || !navigator.clipboard?.write) {
    return false;
  }
  const blob = source.then((text) => new Blob([text], { type: "text/plain" }));
  blob.catch(() => {}); // The caller gets this error from `source` instead.
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
    return true;
  } catch {
    return false;
  }
}

/** The pre-Clipboard-API way: select the text in a hidden element and run the copy command. */
function copyWithCommand(text: string): boolean {
  if (typeof document === "undefined" || !document.body || typeof document.execCommand !== "function") {
    return false;
  }
  const selection = document.getSelection();
  const saved = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i)) : [];
  const holder = document.createElement("span");
  holder.textContent = text;
  holder.setAttribute("aria-hidden", "true");
  // Selectable but out of sight. A selection doesn't need focus, so this also works inside a modal
  // dialog that keeps focus to itself. `pre` keeps the line break in "link + passcode".
  holder.style.cssText =
    "position:fixed;top:0;left:0;clip:rect(0,0,0,0);white-space:pre;-webkit-user-select:text;user-select:text";
  // Sets the data directly, so the result doesn't depend on how the browser reads the selection.
  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.preventDefault();
    event.stopPropagation();
    event.clipboardData.setData("text/plain", text);
  };
  document.body.appendChild(holder);
  document.addEventListener("copy", onCopy, true);
  try {
    const range = document.createRange();
    range.selectNodeContents(holder);
    selection?.removeAllRanges();
    selection?.addRange(range);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    document.removeEventListener("copy", onCopy, true);
    holder.remove();
    selection?.removeAllRanges();
    for (const range of saved) selection?.addRange(range);
  }
}
