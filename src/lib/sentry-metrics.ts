import * as Sentry from "@sentry/react";
import type { Metric } from "@sentry/core";
import { scrubLogAttributes, type LogAttributes, type LogAttributeValue } from "@/lib/sentry-logging";

export type MetricOptions = {
  unit?: string;
  attributes?: LogAttributes;
};

/** Drops `null` / `undefined` values from metric attributes. */
export function normalizeMetricAttributes(
  attributes?: LogAttributes,
): Record<string, LogAttributeValue> | undefined {
  if (!attributes) return undefined;
  const clean: Record<string, LogAttributeValue> = {};
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || value === null) continue;
    clean[key] = value;
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

/** Sentry `beforeSendMetric` hook that scrubs sensitive attribute keys. */
export function beforeSendMetric(metric: Metric): Metric {
  if (metric.attributes) {
    return {
      ...metric,
      attributes: scrubLogAttributes(metric.attributes),
    };
  }
  return metric;
}

function buildOptions(options?: MetricOptions): { unit?: string; attributes?: Record<string, LogAttributeValue> } | undefined {
  if (!options) return undefined;
  const attributes = normalizeMetricAttributes(options.attributes);
  if (!options.unit && !attributes) return undefined;
  return {
    ...(options.unit ? { unit: options.unit } : {}),
    ...(attributes ? { attributes } : {}),
  };
}

/**
 * Structured Sentry metrics wrapper following KhadayataOnline conventions:
 * - Namespaced metric names (`khadayata.<domain>.<metric>`)
 * - Omits absent (`null` / `undefined`) attributes
 * - Backstopped by `beforeSendMetric` PII scrubbing
 */
export const appMetrics = {
  count: (name: string, value = 1, options?: MetricOptions): void => {
    Sentry.metrics.count(name, value, buildOptions(options));
  },
  gauge: (name: string, value: number, options?: MetricOptions): void => {
    Sentry.metrics.gauge(name, value, buildOptions(options));
  },
  distribution: (name: string, value: number, options?: MetricOptions): void => {
    Sentry.metrics.distribution(name, value, buildOptions(options));
  },
};
