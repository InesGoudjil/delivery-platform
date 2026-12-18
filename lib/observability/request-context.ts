import * as Sentry from "@sentry/nextjs";
import { runWithLogContext, type LogContext } from "@/lib/logger/context";

/**
 * Runs a Route Handler inside a correlated Pino AsyncLocalStorage log context
 * (carrying x-request-id and active OTel traceId/spanId) and a Sentry OpenTelemetry span.
 */
export async function withApiContext<T>(
  req: Request,
  options: {
    name: string;
    op?: string;
    route: string;
    attributes?: Record<string, string | number | boolean>;
  },
  fn: () => Promise<T>
): Promise<T> {
  const requestId = req.headers.get("x-request-id") || crypto.randomUUID();
  const baseContext: LogContext = {
    requestId,
    route: options.route,
  };

  return Sentry.startSpan(
    {
      name: options.name,
      op: options.op ?? "http.server.handler",
      attributes: {
        "http.route": options.route,
        "request.id": requestId,
        ...options.attributes,
      },
    },
    (span) => {
      const spanCtx = span?.spanContext();
      const enrichedContext: LogContext = spanCtx
        ? { ...baseContext, traceId: spanCtx.traceId, spanId: spanCtx.spanId }
        : baseContext;

      return runWithLogContext(enrichedContext, fn);
    }
  );
}

/**
 * Flushes queued Sentry events/spans before a serverless handler exits.
 * Safe no-op when Sentry is not initialized; never throws.
 */
export async function flushObservability(timeoutMs = 2000): Promise<void> {
  try {
    if (Sentry.isInitialized()) {
      await Sentry.flush(timeoutMs);
    }
  } catch {
    // Best-effort flush must never break a response
  }
}
