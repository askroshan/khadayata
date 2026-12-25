import * as Sentry from "@sentry/react";
import { beforeSendLog } from "@/lib/sentry-logging";
import { beforeSendMetric } from "@/lib/sentry-metrics";

const dsn = import.meta.env.VITE_SENTRY_DSN;

if (dsn) {
  Sentry.init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || import.meta.env.MODE,
    release: import.meta.env.VITE_SENTRY_RELEASE || undefined,
    sendDefaultPii: false,
    enableLogs: true,
    beforeSendLog,
    beforeSendMetric,
    integrations: [
      Sentry.browserTracingIntegration(),
      Sentry.browserProfilingIntegration(),
      Sentry.replayIntegration(),
      Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] }),
    ],
    // Sample 100% of traces locally for verification, 10% in production.
    tracesSampleRate: import.meta.env.PROD ? 0.1 : 1.0,
    profileSessionSampleRate: import.meta.env.PROD ? 0.1 : 1.0,
    profileLifecycle: "trace",
    replaysSessionSampleRate: 0.1,
    replaysOnErrorSampleRate: 1.0,
  });
}
