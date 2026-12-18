import { maskSecretPath } from "@/core/observability/query-log";

const SENSITIVE_QUERY_KEYS = new Set([
  "token",
  "code",
  "preview",
  "passcode",
  "password",
  "secret",
  "session_id",
  "access_token",
  "refresh_token",
]);

const SENSITIVE_HEADERS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "stripe-signature",
]);

/**
 * Masks secret path segments (/deliver/[secret], /r/[secret], /invite/[secret],
 * /welcome/[secret], /api/links/dl/[secret]) and sensitive query parameters from a URL or path.
 */
export function scrubSecretUrl(rawUrl: string): string {
  if (!rawUrl) return rawUrl;

  try {
    const isAbsolute = /^https?:\/\//i.test(rawUrl);
    const parsed = new URL(rawUrl, "http://cinespace.local");
    const maskedPath = maskSecretPath(parsed.pathname);

    const scrubbedParams = new URLSearchParams();
    parsed.searchParams.forEach((value, key) => {
      if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
        scrubbedParams.set(key, "[REDACTED]");
      } else {
        scrubbedParams.set(key, value);
      }
    });

    const query = scrubbedParams.toString();
    const suffix = `${maskedPath}${query ? `?${query}` : ""}${parsed.hash || ""}`;
    return isAbsolute ? `${parsed.origin}${suffix}` : suffix;
  } catch {
    return maskSecretPath(rawUrl);
  }
}

/**
 * Scrubs secret URL tokens and auth headers from Sentry error and transaction events
 * before transmission.
 */
export function scrubSentryEvent<T extends object>(event: T): T {
  if (!event || typeof event !== "object") return event;
  const target = event as Record<string, unknown>;

  if (typeof target.transaction === "string") {
    target.transaction = scrubSecretUrl(target.transaction);
  }

  if (target.request && typeof target.request === "object") {
    const req = target.request as Record<string, unknown>;
    if (typeof req.url === "string") {
      req.url = scrubSecretUrl(req.url);
    }
    if (typeof req.query_string === "string") {
      req.query_string = scrubSecretUrl(`/?${req.query_string}`).replace(/^\/\?/, "");
    }
    if (req.headers && typeof req.headers === "object") {
      const cleanedHeaders: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(req.headers as Record<string, unknown>)) {
        cleanedHeaders[k] = SENSITIVE_HEADERS.has(k.toLowerCase()) ? "[REDACTED]" : v;
      }
      req.headers = cleanedHeaders;
    }
  }

  if (Array.isArray(target.breadcrumbs)) {
    target.breadcrumbs = target.breadcrumbs.map((crumb: unknown) => {
      if (!crumb || typeof crumb !== "object") return crumb;
      const next = { ...(crumb as Record<string, unknown>) };
      if (next.data && typeof next.data === "object") {
        const data = { ...(next.data as Record<string, unknown>) };
        for (const field of ["url", "from", "to", "pathname"]) {
          if (typeof data[field] === "string") {
            data[field] = scrubSecretUrl(data[field] as string);
          }
        }
        next.data = data;
      }
      return next;
    });
  }

  return event;
}
