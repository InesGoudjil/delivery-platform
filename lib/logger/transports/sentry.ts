import * as Sentry from "@sentry/nextjs";
import { registerExternalLogHandler, type ExternalLogEntry } from "../external";

const TAG_KEYS = [
  "requestId",
  "workspaceId",
  "workspaceSlug",
  "route",
  "service",
  "module",
  "actionName",
  "actionGroup",
  "action",
  "eventType",
] as const;

let unsubscribeSentry: (() => void) | null = null;

/**
 * Forwards Pino `error` (50) and `fatal` (60) logs to Sentry when Sentry is initialized.
 * Idempotent: calling this multiple times only registers one handler.
 */
export function enableSentryLogForwarding(): () => void {
  if (unsubscribeSentry) return unsubscribeSentry;

  unsubscribeSentry = registerExternalLogHandler((entry: ExternalLogEntry) => {
    if (entry.level < 50) return;
    if (!Sentry.isInitialized()) return;

    Sentry.withScope((scope) => {
      scope.setLevel(entry.level >= 60 ? "fatal" : "error");

      for (const key of TAG_KEYS) {
        const val = entry.data[key];
        if (typeof val === "string" && val.length > 0) {
          scope.setTag(key, val);
        }
      }

      if (typeof entry.data.userId === "string" && entry.data.userId.length > 0) {
        scope.setUser({ id: entry.data.userId });
      }

      const extras: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(entry.data)) {
        if (k === "err" || k === "error") continue;
        extras[k] = v;
      }
      if (entry.message) extras.logMessage = entry.message;
      scope.setExtras(extras);

      if (entry.error) {
        Sentry.captureException(entry.error);
      } else {
        Sentry.captureMessage(entry.message || "Application error", entry.level >= 60 ? "fatal" : "error");
      }
    });
  });

  return () => {
    unsubscribeSentry?.();
    unsubscribeSentry = null;
  };
}
