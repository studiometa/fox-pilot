/**
 * CLI Argument Parsing
 *
 * Uses Node.js native util.parseArgs for argument parsing.
 */

import { parseArgs as nodeParseArgs } from 'node:util';
import type { ActionOptions, TabMode } from '@fox-pilot/client';

// =============================================================================
// Types
// =============================================================================

export type Flags = Record<string, string | boolean | undefined>;

export interface ParsedArgs {
  args: string[];
  flags: Flags;
}

export interface GlobalOptions {
  tabMode?: TabMode;
  tabId?: number;
}

// =============================================================================
// Configuration
// =============================================================================

/**
 * CLI options configuration for node:util parseArgs
 */
const cliOptions = {
  // Boolean flags
  interactive: { type: 'boolean' as const, short: 'i' },
  compact: { type: 'boolean' as const, short: 'c' },
  full: { type: 'boolean' as const, short: 'f' },
  json: { type: 'boolean' as const },
  help: { type: 'boolean' as const, short: 'h' },
  version: { type: 'boolean' as const, short: 'v' },
  exact: { type: 'boolean' as const },
  force: { type: 'boolean' as const },

  // String flags
  depth: { type: 'string' as const, short: 'd' },
  scope: { type: 'string' as const, short: 's' },
  name: { type: 'string' as const },
  index: { type: 'string' as const },
  text: { type: 'string' as const },
  url: { type: 'string' as const },
  timeout: { type: 'string' as const },
  'tab-mode': { type: 'string' as const },
  'tab-id': { type: 'string' as const },
  session: { type: 'string' as const },
};

const TAB_MODES: readonly TabMode[] = ['window', 'group'];

// =============================================================================
// Parser
// =============================================================================

/**
 * Parse command-line arguments using Node.js native parseArgs
 *
 * @param argv - Array of command-line arguments (without node and script path)
 * @returns Parsed arguments with positional args and flags
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const { values, positionals } = nodeParseArgs({
    args: argv,
    options: cliOptions,
    allowPositionals: true,
    strict: false, // Allow unknown options to pass through
  });

  // Convert values to Flags format
  const flags: Flags = {};
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined) {
      flags[key] = value;
    }
  }

  return { args: positionals, flags };
}

/**
 * Read the options that apply to all commands (--tab-mode, --tab-id)
 *
 * @param flags - Parsed flags
 * @returns Client options
 * @throws Error when a value is not valid
 */
export function parseGlobalOptions(flags: Flags): GlobalOptions {
  const options: GlobalOptions = {};

  const tabMode = flags['tab-mode'];
  if (tabMode !== undefined) {
    if (typeof tabMode !== 'string' || !(TAB_MODES as readonly string[]).includes(tabMode)) {
      throw new Error(`Invalid --tab-mode: ${String(tabMode)}. Use one of: ${TAB_MODES.join(', ')}`);
    }
    options.tabMode = tabMode as TabMode;
  }

  const tabId = flags['tab-id'];
  if (tabId !== undefined) {
    const id = typeof tabId === 'string' && /^\d+$/.test(tabId) ? Number(tabId) : Number.NaN;
    if (Number.isNaN(id)) {
      throw new Error(`Invalid --tab-id: ${String(tabId)}. Use a tab ID from 'fox-pilot tab --json'`);
    }
    options.tabId = id;
  }

  return options;
}

/**
 * Read the options of the actions (--force, --timeout)
 *
 * @param flags - Parsed flags
 * @returns Action options
 * @throws Error when --timeout is not a number of milliseconds
 */
export function parseActionOptions(flags: Flags): ActionOptions {
  const options: ActionOptions = {};

  if (flags.force) {
    options.force = true;
  }

  const timeout = flags.timeout;
  if (timeout !== undefined) {
    if (typeof timeout !== 'string' || !/^\d+$/.test(timeout)) {
      throw new Error(`Invalid --timeout: ${String(timeout)}. Use a number of milliseconds`);
    }
    options.timeout = Number(timeout);
  }

  return options;
}
