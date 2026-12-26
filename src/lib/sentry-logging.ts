import * as Sentry from "@sentry/react";
import type { Log, LogSeverityLevel } from "@sentry/core";

export type LogAttributeValue =
  | string
  | number
  | boolean
  | ReadonlyArray<string | number | boolean>;

export type LogAttributes = Record<string, LogAttributeValue | null | undefined>;

export type LogMessage = string | ReturnType<typeof Sentry.logger.fmt>;

export const DEFAULT_LOGGER_NAME = "khadayata.web";
export const FILTERED_VALUE = "[Filtered]";

const SENSITIVE_KEY_TOKENS = new Set([
  "password",
  "passwd",
  "secret",
  "token",
  "apikey",
  "authorization",
  "cookie",
  "cookies",
  "otp",
  "email",
  "phone",
  "mobile",
  "ssn",
  "dob",
  "credit",
  "card",
  "cvv",
  "pin",
]);

// Non-sensitive metadata suffixes that may appear alongside a sensitive noun
// (for example, `khadayata.auth.email_status` or `khadayata.auth.otp_required`).
const SAFE_METADATA_SUFFIX =
  /(?:_status|_count|_required|_verified|_sent|_failed|_outcome|_present|_length|_enabled)$/;

/** Returns true when a log attribute key likely holds PII or a credential. */
export function isSensitiveLogKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (SAFE_METADATA_SUFFIX.test(lower)) return false;

  const compact = lower.replace(/[._-]/g, "");
  if (compact.includes("apikey") || compact.includes("accesstoken") || compact.includes("refreshtoken")) {
    return true;
  }

  return lower.split(/[._-]/).some((token) => SENSITIVE_KEY_TOKENS.has(token));
}

/** Recursively replaces sensitive attribute keys with `[Filtered]`. */
export function scrubLogAttributes(
  attributes: Record<string, unknown>,
): Record<string, unknown> {
  const scrubbed: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (isSensitiveLogKey(key)) {
      scrubbed[key] = FILTERED_VALUE;
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      scrubbed[key] = scrubLogAttributes(value as Record<string, unknown>);
    } else {
      scrubbed[key] = value;
    }
  }
  return scrubbed;
}

/**
 * Factory for Sentry's `beforeSendLog` hook.
 * Drops `trace`/`debug` noise in production and redacts sensitive attribute keys.
 */
export function createBeforeSendLog(isProd: boolean): (log: Log) => Log | null {
  return (log: Log): Log | null => {
    if (isProd && (log.level === "debug" || log.level === "trace")) {
      return null;
    }
    if (log.attributes) {
      return {
        ...log,
        attributes: scrubLogAttributes(log.attributes),
      };
    }
    return log;
  };
}

/** Default `beforeSendLog` hook bound to the current Vite build mode. */
export const beforeSendLog = createBeforeSendLog(import.meta.env.PROD);

/** Drops `null`/`undefined` attributes and attaches the canonical logger name. */
export function normalizeLogAttributes(
  attributes?: LogAttributes,
  loggerName = DEFAULT_LOGGER_NAME,
): Record<string, LogAttributeValue> {
  const clean: Record<string, LogAttributeValue> = {
    "logger.name": loggerName,
  };
  if (!attributes) return clean;

  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue;
    clean[key] = value;
  }
  return clean;
}

function emit(
  level: LogSeverityLevel,
  message: LogMessage,
  attributes?: LogAttributes,
): void {
  Sentry.logger[level](message, normalizeLogAttributes(attributes));
}

/**
 * Structured Sentry logger following KhadayataOnline conventions:
 * - Always attaches `logger.name: "khadayata.web"`
 * - Omits absent (`null` / `undefined`) attributes
 * - Relies on `beforeSendLog` as a backstop to scrub sensitive keys
 */
export const appLogger = {
  trace: (message: LogMessage, attributes?: LogAttributes) => emit("trace", message, attributes),
  debug: (message: LogMessage, attributes?: LogAttributes) => emit("debug", message, attributes),
  info: (message: LogMessage, attributes?: LogAttributes) => emit("info", message, attributes),
  warn: (message: LogMessage, attributes?: LogAttributes) => emit("warn", message, attributes),
  error: (message: LogMessage, attributes?: LogAttributes) => emit("error", message, attributes),
  fatal: (message: LogMessage, attributes?: LogAttributes) => emit("fatal", message, attributes),
  fmt: Sentry.logger.fmt,
};

/** Attaches only the opaque user ID to Sentry scope (never email or name). */
export function setSentryUser(userId: string | null): void {
  Sentry.setUser(userId ? { id: userId } : null);
}

/** Extracts non-PII diagnostic attributes from an unknown thrown value. */
export function extractSafeErrorAttributes(error: unknown): LogAttributes {
  if (!error || typeof error !== "object") {
    return { "khadayata.error.type": typeof error };
  }

  const err = error as Record<string, unknown>;
  const isBackend =
    "code" in err ||
    "details" in err ||
    "hint" in err ||
    "status" in err ||
    "__isAuthError" in err;

  return {
    "khadayata.error.name": typeof err.name === "string" ? err.name : undefined,
    "khadayata.error.code":
      typeof err.code === "string" || typeof err.code === "number" ? err.code : undefined,
    "khadayata.error.status": typeof err.status === "number" ? err.status : undefined,
    "khadayata.error.is_backend": isBackend,
    "khadayata.error.is_auth": Boolean(err.__isAuthError),
  };
}
