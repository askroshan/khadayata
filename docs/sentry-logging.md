# Sentry Structured Logging Guide

KhadayataOnline uses Sentry structured logging (`@sentry/react` v11+) initialized once in `src/instrument.ts` and wrapped by `src/lib/sentry-logging.ts`.

## Configuration (`src/instrument.ts`)

- `sendDefaultPii: false` — defense in depth against leaking personal data.
- `enableLogs: true` — explicitly enables structured log ingestion.
- `beforeSendLog` — drops `debug` and `trace` logs in production and scrubs sensitive attribute keys (`password`, `token`, `otp`, `email`, `phone`, `dob`, etc.) to `"[Filtered]"`. Safe metadata suffixes such as `*_status`, `*_count`, `*_required`, `*_verified`, `*_sent`, `*_failed`, `*_outcome`, `*_present`, `*_length`, and `*_enabled` are preserved.
- `Sentry.consoleLoggingIntegration({ levels: ["warn", "error"] })` — forwards `console.warn` and `console.error` calls without flooding Sentry with `console.log`/`console.debug`.

## Choosing the Right Signal

| Situation | Use |
| --- | --- |
| Unexpected crash or unhandled exception | `Sentry.captureException(error, { tags })` (groups into Issues with stack trace) |
| Latency, page loads, or multi-step timings | Tracing / spans |
| Audit event, runtime decision, recoverable failure | `appLogger.info` / `warn` / `error` |
| Temporary local diagnostics | `appLogger.debug` / `trace` (dropped in production by `beforeSendLog`) |

## Naming and Privacy Rules

- Namespace custom attributes with `khadayata.<domain>.<field>` (for example, `khadayata.auth.action`, `khadayata.error.code`).
- Attach opaque user IDs only via `setSentryUser(userId)` — never log emails, names, phone numbers, dates of birth, passwords, OTP codes, tokens, or raw backend error messages.
- Omit absent optional attributes instead of passing `null` (`appLogger` strips `null` and `undefined` automatically).

## Examples

### 1. Structured audit event

```ts
import { appLogger } from "@/lib/sentry-logging";

appLogger.info("Admin masquerade started", {
  "khadayata.masquerade.action": "start",
  "khadayata.masquerade.outcome": "ok",
  "khadayata.masquerade.target_user_id": targetUserId,
});
```

### 2. Parameterized message with `appLogger.fmt`

```ts
import { appLogger } from "@/lib/sentry-logging";

appLogger.info(
  appLogger.fmt`Chapter transfer ${"approved"} for chapter ${chapterId}`,
  {
    "khadayata.chapter.id": chapterId,
    "khadayata.transfer.status": "approved",
  },
);
```

### 3. Handled backend error without leaking schema/PII

```ts
import { appLogger, extractSafeErrorAttributes } from "@/lib/sentry-logging";

appLogger.error("Failed to dispatch signup verification email", {
  "khadayata.auth.action": "signup",
  "khadayata.auth.outcome": "error",
  "khadayata.auth.email_status": "failed",
  ...extractSafeErrorAttributes(error),
});
```

### 4. Where this is live in the app

- `src/contexts/AuthContext.tsx` — `setSentryUser`, signup/sign-in/admin OTP lifecycle, and masquerade audit logs.
- `src/lib/error-utils.ts` — `safeErrorMessage()` logs structured non-PII error codes and keeps raw backend details in local dev console only.
- `src/components/ErrorBoundary.tsx` — `Sentry.captureException` tagged with `boundary: "app_root"`.

## Querying Logs

```bash
sentry log list --query "severity:error"
sentry log list --query "khadayata.auth.action:admin_otp_verify"
sentry log tail
```

## Metrics (`src/lib/sentry-metrics.ts`)

`@sentry/react` (`^11.17.0`, minimum `10.25.0`) metrics are wired with `beforeSendMetric` (reusing `scrubLogAttributes`):

```ts
import { appMetrics } from "@/lib/sentry-metrics";

appMetrics.count("khadayata.auth.event", 1, {
  attributes: { "khadayata.auth.action": "sign_in", "khadayata.auth.outcome": "ok" },
});
appMetrics.gauge("khadayata.cache.items", 42);
appMetrics.distribution("khadayata.api.latency", 123.4, {
  unit: "millisecond",
  attributes: { route: "/directory" },
});
```

## Browser Profiling (`src/instrument.ts`)

`Sentry.browserProfilingIntegration()` is enabled alongside `browserTracingIntegration()` with:
- `profileSessionSampleRate`: `0.1` in production, `1.0` locally.
- `profileLifecycle`: `"trace"` (profiles automatically follow traced spans).

Note: browser profiling requires the `Document-Policy: js-profiling` response header on Chromium browsers.
