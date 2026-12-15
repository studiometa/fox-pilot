/**
 * Request timeouts of the native host
 */

/** Default time in ms to wait for the response of the extension */
export const DEFAULT_REQUEST_TIMEOUT = 30000;

/** Time in ms added to the timeout of a command for the response */
export const REQUEST_TIMEOUT_MARGIN = 5000;

/**
 * Time to wait for the response of the extension to a command. Commands
 * with a `timeout` (or `ms`) param, such as waits and navigations, get
 * this time and a margin, so that the extension can send its own timeout
 * error first.
 */
export function getRequestTimeout(params: Record<string, unknown> = {}): number {
  const durations = [params.timeout, params.ms].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0
  );
  const duration = durations.length ? Math.max(...durations) : DEFAULT_REQUEST_TIMEOUT;
  return Math.max(DEFAULT_REQUEST_TIMEOUT, duration) + REQUEST_TIMEOUT_MARGIN;
}
