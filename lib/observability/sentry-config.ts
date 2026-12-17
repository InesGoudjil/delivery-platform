/**
 * Shared Sentry configuration helpers used by server, edge, and client entry points.
 * Sentry stays completely disabled whenever no DSN is configured (e.g. local dev, CI).
 */
export function resolveSentryTracesSampleRate(raw?: string): number {
  const parsed = raw ? Number(raw) : NaN;
  if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
    return parsed;
  }
  return process.env.NODE_ENV === "production" ? 0.1 : 1.0;
}

export function resolveSentryEnvironment(): string {
  return (
    process.env.SENTRY_ENVIRONMENT?.trim() ||
    process.env.VERCEL_ENV?.trim() ||
    process.env.NODE_ENV ||
    "development"
  );
}

export function resolveServerSentryDsn(): string | undefined {
  const dsn = (process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || "").trim();
  return dsn || undefined;
}

export function resolveClientSentryDsn(): string | undefined {
  const dsn = (process.env.NEXT_PUBLIC_SENTRY_DSN || "").trim();
  return dsn || undefined;
}
