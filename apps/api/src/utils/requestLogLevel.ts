export const DEFAULT_SLOW_REQUEST_MS = 500;

export type RequestLogLevel = "info" | "warn" | "error" | "silent";

export interface RequestLogLevelOptions {
  sampleRate: number;
  slowRequestMs?: number;
  random?: () => number;
}

/**
 * Decide the pino-http log level for a finished request.
 * Errors (4xx, 5xx, or thrown errors) and slow requests are always logged; fast 2xx/3xx
 * responses are sampled at `sampleRate` so high-volume traffic does not flood log drains.
 */
export function resolveRequestLogLevel(
  statusCode: number,
  responseTimeMs: number,
  err: Error | undefined,
  options: RequestLogLevelOptions,
): RequestLogLevel {
  const slowMs = options.slowRequestMs ?? DEFAULT_SLOW_REQUEST_MS;
  if (err || statusCode >= 500) {
    return "error";
  }
  if (statusCode >= 400) {
    return "warn";
  }
  if (responseTimeMs >= slowMs) {
    return "info";
  }
  if (options.sampleRate >= 1) {
    return "info";
  }
  if (options.sampleRate <= 0) {
    return "silent";
  }
  const random = options.random ?? Math.random;
  return random() < options.sampleRate ? "info" : "silent";
}
