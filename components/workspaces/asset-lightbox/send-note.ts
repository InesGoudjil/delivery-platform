/** What the notes panel needs to know once a note was sent, to put it back when it wasn't. */
export type SendNoteResult = { ok: true } | { ok: false; timestampSeconds: number | null };

interface SendNoteSteps {
  /** Shows the temporary note while it's being saved. */
  show: () => void;
  /** Saves it. Returns the saved note's id, or why it was refused; may throw. */
  save: () => Promise<{ id?: string; error?: string }>;
  /** The note is saved under this id. */
  saved: (id: string) => void;
  /** It wasn't: takes the temporary note away again. */
  failed: (error: string | undefined) => void;
}

/**
 * Shows a note right away and saves it behind. A note that can't be confirmed as saved is taken
 * away again, whether the server refused it or was never reached: it must not look sent.
 */
export async function sendNote({ show, save, saved, failed }: SendNoteSteps): Promise<boolean> {
  show();
  let error: string | undefined;
  try {
    const result = await save();
    if (result.id && !result.error) {
      saved(result.id);
      return true;
    }
    error = result.error;
  } catch (err) {
    // Offline, a timeout, or a page from before the last deployment. Not the visitor's words to read.
    console.error("Error sending note:", err);
  }
  failed(error);
  return false;
}
