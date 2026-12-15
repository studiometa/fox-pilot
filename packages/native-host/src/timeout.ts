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
  return Math.max(DEFAULT_REQUEST_TIMEOUT, getDuration(params)) + REQUEST_TIMEOUT_MARGIN;
}

/**
 * Time in ms that a command can take: its `timeout` (or `ms`) param, else
 * the default time. A batch can take the sum of the times of its commands.
 */
function getDuration(params: Record<string, unknown>): number {
  if (Array.isArray(params.commands)) {
    let total = 0;
    for (const command of params.commands) {
      const commandParams = (command as { params?: unknown } | null)?.params;
      total += getDuration(
        commandParams && typeof commandParams === 'object'
          ? (commandParams as Record<string, unknown>)
          : {},
      );
    }
    return total;
  }
  const durations = [params.timeout, params.ms].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0,
  );
  return durations.length ? Math.max(...durations) : DEFAULT_REQUEST_TIMEOUT;
}
