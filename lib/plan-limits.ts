/**
 * The limits the database enforces, as people should read them. The triggers raise these names
 * (plans/workspace-billing-fix-plan-2026-11-30.md, step 2); without them, the app's own checks
 * refuse first with the same wording.
 */
export const ROOM_LIMIT_MESSAGE =
  "Your plan's limit of active delivery rooms is reached. Archive a room or upgrade your plan.";
export const SEAT_LIMIT_MESSAGE = "This workspace has no free seat. Ask its owner to add one.";

export const WORKSPACE_CLOSED_MESSAGE = "This workspace is closed, so nobody can join it right now.";

export const WORKSPACE_LIMIT_MESSAGE = "You have reached the maximum number of workspaces.";

/** The message for a limit the database refused, or null for any other error. */
export function planLimitMessage(error: unknown): string | null {
  const text = String((error as { message?: unknown } | null)?.message ?? error ?? "");
  if (text.includes("room_limit_reached")) return ROOM_LIMIT_MESSAGE;
  if (text.includes("seat_limit_reached")) return SEAT_LIMIT_MESSAGE;
  if (text.includes("workspace_limit_reached")) return WORKSPACE_LIMIT_MESSAGE;
  if (text.includes("workspace_closed")) return WORKSPACE_CLOSED_MESSAGE;
  return null;
}
