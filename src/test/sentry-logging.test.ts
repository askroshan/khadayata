import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Log } from "@sentry/core";

const { mockSetUser } = vi.hoisted(() => ({ mockSetUser: vi.fn() }));

vi.mock("@sentry/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@sentry/react")>();
  return {
    ...actual,
    setUser: mockSetUser,
  };
});

import * as Sentry from "@sentry/react";
import {
  DEFAULT_LOGGER_NAME,
  FILTERED_VALUE,
  appLogger,
  createBeforeSendLog,
  extractSafeErrorAttributes,
  isSensitiveLogKey,
  normalizeLogAttributes,
  scrubLogAttributes,
  setSentryUser,
} from "@/lib/sentry-logging";
import { safeErrorMessage } from "@/lib/error-utils";

describe("sentry-logging", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("isSensitiveLogKey", () => {
    it("flags PII and credential keys", () => {
      expect(isSensitiveLogKey("password")).toBe(true);
      expect(isSensitiveLogKey("user.email")).toBe(true);
      expect(isSensitiveLogKey("khadayata.auth.otp_code")).toBe(true);
      expect(isSensitiveLogKey("access_token")).toBe(true);
      expect(isSensitiveLogKey("refresh-token")).toBe(true);
      expect(isSensitiveLogKey("x_api_key")).toBe(true);
      expect(isSensitiveLogKey("authorization")).toBe(true);
      expect(isSensitiveLogKey("member.dob")).toBe(true);
      expect(isSensitiveLogKey("contact_phone")).toBe(true);
    });

    it("allows safe metadata suffixes and unrelated keys", () => {
      expect(isSensitiveLogKey("khadayata.auth.email_status")).toBe(false);
      expect(isSensitiveLogKey("khadayata.auth.otp_required")).toBe(false);
      expect(isSensitiveLogKey("khadayata.auth.token_present")).toBe(false);
      expect(isSensitiveLogKey("khadayata.auth.action")).toBe(false);
      expect(isSensitiveLogKey("khadayata.error.code")).toBe(false);
    });
  });

  describe("scrubLogAttributes", () => {
    it("recursively replaces sensitive keys with [Filtered]", () => {
      const result = scrubLogAttributes({
        "khadayata.auth.action": "signup",
        "khadayata.auth.email_status": "sent",
        email: "user@example.com",
        nested: {
          otp: "123456",
          safeFlag: true,
        },
        tags: ["auth", "web"],
      });

      expect(result).toEqual({
        "khadayata.auth.action": "signup",
        "khadayata.auth.email_status": "sent",
        email: FILTERED_VALUE,
        nested: {
          otp: FILTERED_VALUE,
          safeFlag: true,
        },
        tags: ["auth", "web"],
      });
    });
  });

  describe("createBeforeSendLog", () => {
    it("drops debug and trace logs in production", () => {
      const hook = createBeforeSendLog(true);
      expect(hook({ level: "debug", message: "d" } as Log)).toBeNull();
      expect(hook({ level: "trace", message: "t" } as Log)).toBeNull();
    });

    it("keeps debug and trace logs outside production", () => {
      const hook = createBeforeSendLog(false);
      const debugLog = { level: "debug", message: "d" } as Log;
      const traceLog = { level: "trace", message: "t" } as Log;
      expect(hook(debugLog)).toEqual(debugLog);
      expect(hook(traceLog)).toEqual(traceLog);
    });

    it("scrubs sensitive attributes while keeping safe metadata", () => {
      const hook = createBeforeSendLog(true);
      const result = hook({
        level: "warn",
        message: "otp failed",
        attributes: {
          otp_code: "654321",
          "khadayata.auth.otp_required": true,
        },
      } as Log);

      expect(result).toEqual({
        level: "warn",
        message: "otp failed",
        attributes: {
          otp_code: FILTERED_VALUE,
          "khadayata.auth.otp_required": true,
        },
      });
    });

    it("returns info log unchanged when attributes are absent", () => {
      const hook = createBeforeSendLog(true);
      const infoLog = { level: "info", message: "ok" } as Log;
      expect(hook(infoLog)).toBe(infoLog);
    });
  });

  describe("normalizeLogAttributes", () => {
    it("attaches logger.name and drops null/undefined values", () => {
      expect(normalizeLogAttributes()).toEqual({
        "logger.name": DEFAULT_LOGGER_NAME,
      });

      expect(
        normalizeLogAttributes(
          {
            "khadayata.chapter.id": "ch-1",
            optionalUndefined: undefined,
            optionalNull: null,
            retries: 0,
            ok: false,
          },
          "custom.logger",
        ),
      ).toEqual({
        "logger.name": "custom.logger",
        "khadayata.chapter.id": "ch-1",
        retries: 0,
        ok: false,
      });
    });
  });

  describe("appLogger", () => {
    it("forwards every severity level to Sentry.logger with normalized attributes", () => {
      const levels = ["trace", "debug", "info", "warn", "error", "fatal"] as const;
      for (const level of levels) {
        const spy = vi.spyOn(Sentry.logger, level).mockImplementation(() => undefined);
        appLogger[level](`test ${level}`, {
          "khadayata.test.level": level,
          empty: undefined,
        });
        expect(spy).toHaveBeenCalledWith(`test ${level}`, {
          "logger.name": DEFAULT_LOGGER_NAME,
          "khadayata.test.level": level,
        });
      }
    });

    it("supports parameterized fmt messages", () => {
      const spy = vi.spyOn(Sentry.logger, "info").mockImplementation(() => undefined);
      const message = appLogger.fmt`Chapter ${"ahm"} updated`;
      appLogger.info(message, { "khadayata.chapter.id": "ahm" });
      expect(spy).toHaveBeenCalledTimes(1);
    });
  });

  describe("setSentryUser", () => {
    it("attaches only the opaque user id and clears on null", () => {
      mockSetUser.mockClear();
      setSentryUser("user-uuid-123");
      expect(mockSetUser).toHaveBeenCalledWith({ id: "user-uuid-123" });

      setSentryUser(null);
      expect(mockSetUser).toHaveBeenCalledWith(null);
    });
  });

  describe("extractSafeErrorAttributes", () => {
    it("handles non-object values", () => {
      expect(extractSafeErrorAttributes("boom")).toEqual({
        "khadayata.error.type": "string",
      });
      expect(extractSafeErrorAttributes(null)).toEqual({
        "khadayata.error.type": "object",
      });
    });

    it("extracts backend/auth metadata without leaking raw message or details", () => {
      const attrs = extractSafeErrorAttributes({
        name: "PostgrestError",
        code: "23505",
        status: 409,
        message: "duplicate key value violates unique constraint secret_col",
        details: "Key (email)=(alice@example.com) already exists.",
        hint: "internal hint",
        __isAuthError: false,
      });

      expect(attrs).toEqual({
        "khadayata.error.name": "PostgrestError",
        "khadayata.error.code": "23505",
        "khadayata.error.status": 409,
        "khadayata.error.is_backend": true,
        "khadayata.error.is_auth": false,
      });
      expect(JSON.stringify(attrs)).not.toContain("alice@example.com");
      expect(JSON.stringify(attrs)).not.toContain("secret_col");
    });

    it("handles plain Error and numeric codes", () => {
      expect(extractSafeErrorAttributes(new Error("User error"))).toEqual({
        "khadayata.error.name": "Error",
        "khadayata.error.code": undefined,
        "khadayata.error.status": undefined,
        "khadayata.error.is_backend": false,
        "khadayata.error.is_auth": false,
      });

      expect(extractSafeErrorAttributes({ code: 500, __isAuthError: true })).toEqual({
        "khadayata.error.name": undefined,
        "khadayata.error.code": 500,
        "khadayata.error.status": undefined,
        "khadayata.error.is_backend": true,
        "khadayata.error.is_auth": true,
      });
    });
  });

  describe("safeErrorMessage integration", () => {
    it("emits a structured Sentry error log without raw backend message", () => {
      const spy = vi.spyOn(Sentry.logger, "error").mockImplementation(() => undefined);
      const userMsg = safeErrorMessage({
        code: "42501",
        message: "permission denied for table private_records",
      });

      expect(userMsg).toMatch(/permission/i);
      expect(spy).toHaveBeenCalledWith("Handled application error", {
        "logger.name": DEFAULT_LOGGER_NAME,
        "khadayata.error.code": "42501",
        "khadayata.error.is_backend": true,
        "khadayata.error.is_auth": false,
      });
    });
  });
});
