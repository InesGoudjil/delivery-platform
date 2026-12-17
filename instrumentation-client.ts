import * as Sentry from "@sentry/nextjs";
import { scrubSentryEvent } from "@/lib/observability/sentry-scrub";
import {
  resolveClientSentryDsn,
  resolveSentryEnvironment,
  resolveSentryTracesSampleRate,
} from "@/lib/observability/sentry-config";

const dsn = resolveClientSentryDsn();

if (dsn) {
  Sentry.init({
    dsn,
    enabled: true,
    environment: resolveSentryEnvironment(),
    tracesSampleRate: resolveSentryTracesSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE),
    beforeSend(event) {
      return scrubSentryEvent(event);
    },
    beforeSendTransaction(event) {
      return scrubSentryEvent(event);
    },
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
