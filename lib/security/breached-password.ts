import { createHash } from "node:crypto";
import { createScopedLogger } from "@/lib/logger";

/**
 * Refuses passwords that are in known data leaks (Have I Been Pwned). Server only.
 *
 * The password never leaves the server, and neither does its full hash: the service gets the first
 * 5 characters of the SHA-1 and answers with every leaked hash that starts with them; the
 * comparison happens here. When the service can't be reached, the password is allowed, so an
 * outage never stops someone from signing up or resetting a password.
 */

const log = createScopedLogger({ module: "breached-password" });

const TIMEOUT_MS = 2_500;

export const BREACHED_PASSWORD_MESSAGE =
  "This password has appeared in a data leak, so it's easy to guess. Please choose a different one.";

/** The message to show when `password` is in a known leak, or null. */
export async function breachedPasswordProblem(password: string): Promise<string | null> {
  const hash = createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
  const suffix = hash.slice(5);

  try {
    const response = await fetch(`https://api.pwnedpasswords.com/range/${hash.slice(0, 5)}`, {
      // Pads the answer with rows that have a count of 0, so its size says nothing.
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!response.ok) throw new Error(`The service answered ${response.status}`);

    for (const line of (await response.text()).split("\n")) {
      const [candidate, count] = line.trim().split(":");
      if (candidate === suffix) return Number(count) > 0 ? BREACHED_PASSWORD_MESSAGE : null;
    }
    return null;
  } catch (err) {
    log.warn({ err }, "Leaked-password check unavailable; letting the password through");
    return null;
  }
}
