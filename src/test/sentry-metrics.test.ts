import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Metric } from "@sentry/core";
import * as Sentry from "@sentry/react";
import {
  appMetrics,
  beforeSendMetric,
  normalizeMetricAttributes,
} from "@/lib/sentry-metrics";
import { FILTERED_VALUE } from "@/lib/sentry-logging";

describe("sentry-metrics", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("normalizeMetricAttributes", () => {
    it("returns undefined when attributes are omitted or all null/undefined", () => {
      expect(normalizeMetricAttributes()).toBeUndefined();
      expect(normalizeMetricAttributes({ a: undefined, b: null })).toBeUndefined();
    });

    it("keeps defined primitive values and strips null/undefined", () => {
      expect(
        normalizeMetricAttributes({
          "khadayata.auth.action": "sign_in",
          retries: 0,
          ok: false,
          empty: undefined,
          missing: null,
        }),
      ).toEqual({
        "khadayata.auth.action": "sign_in",
        retries: 0,
        ok: false,
      });
    });
  });

  describe("beforeSendMetric", () => {
    it("returns metric unchanged when attributes are absent", () => {
      const metric = { name: "khadayata.test.count", type: "counter", value: 1 } as Metric;
      expect(beforeSendMetric(metric)).toBe(metric);
    });

    it("scrubs sensitive attribute keys while preserving safe metadata", () => {
      const metric = {
        name: "khadayata.auth.event",
        type: "counter",
        value: 1,
        attributes: {
          email: "member@example.com",
          "khadayata.auth.email_status": "sent",
        },
      } as Metric;

      expect(beforeSendMetric(metric)).toEqual({
        ...metric,
        attributes: {
          email: FILTERED_VALUE,
          "khadayata.auth.email_status": "sent",
        },
      });
    });
  });

  describe("appMetrics", () => {
    it("forwards count, gauge, and distribution to Sentry.metrics", () => {
      const countSpy = vi.spyOn(Sentry.metrics, "count").mockImplementation(() => undefined);
      const gaugeSpy = vi.spyOn(Sentry.metrics, "gauge").mockImplementation(() => undefined);
      const distSpy = vi.spyOn(Sentry.metrics, "distribution").mockImplementation(() => undefined);

      appMetrics.count("khadayata.auth.event");
      expect(countSpy).toHaveBeenCalledWith("khadayata.auth.event", 1, undefined);

      appMetrics.count("khadayata.auth.event", 2, {
        attributes: { "khadayata.auth.action": "sign_in", ignored: undefined },
      });
      expect(countSpy).toHaveBeenCalledWith("khadayata.auth.event", 2, {
        attributes: { "khadayata.auth.action": "sign_in" },
      });

      appMetrics.gauge("khadayata.cache.items", 42, { unit: "none" });
      expect(gaugeSpy).toHaveBeenCalledWith("khadayata.cache.items", 42, { unit: "none" });

      appMetrics.distribution("khadayata.api.latency", 123.4, {
        unit: "millisecond",
        attributes: { route: "/directory" },
      });
      expect(distSpy).toHaveBeenCalledWith("khadayata.api.latency", 123.4, {
        unit: "millisecond",
        attributes: { route: "/directory" },
      });

      appMetrics.count("khadayata.noop", 1, { attributes: { empty: null } });
      expect(countSpy).toHaveBeenCalledWith("khadayata.noop", 1, undefined);
    });
  });
});
