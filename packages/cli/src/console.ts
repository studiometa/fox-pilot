/**
 * CLI Console Helpers
 */

import type { ConsoleLevel, ConsoleMessage, PageError } from '@fox-pilot/client';

const LEVELS: readonly ConsoleLevel[] = ['log', 'info', 'warn', 'error', 'debug'];

/**
 * Parse the --level flag: one level or a comma-separated list
 *
 * @throws Error when a level is not valid
 */
export function parseLevels(value?: string | boolean): ConsoleLevel[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`Invalid --level. Use one or more of: ${LEVELS.join(', ')}`);
  }
  const levels = value
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
  for (const level of levels) {
    if (!(LEVELS as readonly string[]).includes(level)) {
      throw new Error(`Invalid --level: ${level}. Use one or more of: ${LEVELS.join(', ')}`);
    }
  }
  return levels as ConsoleLevel[];
}

/**
 * Format console messages, one per line: "[level] text"
 */
export function formatConsoleMessages(messages: ConsoleMessage[]): string {
  return messages
    .map((message) => {
      const frame = message.frameId ? ` (frame ${message.frameId})` : '';
      return `[${message.level}]${frame} ${message.text}`;
    })
    .join('\n');
}

/**
 * Format page errors with their location and stack
 */
export function formatPageErrors(errors: PageError[]): string {
  return errors
    .map((pageError) => {
      const location = pageError.source
        ? ` (${pageError.source}${pageError.line ? `:${pageError.line}` : ''}${pageError.column ? `:${pageError.column}` : ''})`
        : '';
      const frame = pageError.frameId ? ` (frame ${pageError.frameId})` : '';
      const lines = [`✗${frame} ${pageError.message}${location}`];
      if (pageError.stack) {
        for (const line of pageError.stack.trim().split('\n')) {
          lines.push(`    ${line}`);
        }
      }
      return lines.join('\n');
    })
    .join('\n');
}
