/**
 * CLI Argument Parsing
 *
 * Uses Node.js native util.parseArgs for argument parsing.
 */

import { parseArgs as nodeParseArgs } from 'node:util';
import type {
  ActionOptions,
  LoadState,
  NavigationOptions,
  SelectorState,
  TabMode,
  WaitUntil,
} from '@fox-pilot/client';

// =============================================================================
// Types
// =============================================================================

export type Flags = Record<string, string | boolean | undefined>;

export interface ParsedArgs {
  args: string[];
  flags: Flags;
}

export interface GlobalOptions {
  url?: string;
  token?: string;
  tabMode?: TabMode;
  tabId?: number;
  container?: string;
  frameId?: number;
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
  observe: { type: 'boolean' as const },
  delta: { type: 'boolean' as const },
  'stop-on-error': { type: 'boolean' as const },
  path: { type: 'boolean' as const },

  // String flags
  depth: { type: 'string' as const, short: 'd' },
  scope: { type: 'string' as const, short: 's' },
  name: { type: 'string' as const },
  index: { type: 'string' as const },
  text: { type: 'string' as const },
  url: { type: 'string' as const },
  timeout: { type: 'string' as const },
  'wait-until': { type: 'string' as const },
  state: { type: 'string' as const },
  load: { type: 'string' as const },
  fn: { type: 'string' as const },
  'tab-mode': { type: 'string' as const },
  'tab-id': { type: 'string' as const },
  // Connection: --endpoint, not --url, which is the URL pattern of "wait --url"
  endpoint: { type: 'string' as const },
  token: { type: 'string' as const },
  session: { type: 'string' as const },
  container: { type: 'string' as const },
  frame: { type: 'string' as const },
  level: { type: 'string' as const },
  clear: { type: 'boolean' as const },

  // Security options
  'allowed-domains': { type: 'string' as const },
  'content-boundaries': { type: 'boolean' as const },
  policy: { type: 'string' as const },
};

const TAB_MODES: readonly TabMode[] = ['window', 'group'];
const WAIT_UNTIL_VALUES: readonly WaitUntil[] = ['load', 'domcontentloaded', 'commit', 'none'];
const LOAD_STATES: readonly LoadState[] = ['load', 'domcontentloaded', 'networkidle'];
const SELECTOR_STATES: readonly SelectorState[] = ['visible', 'hidden', 'attached', 'detached'];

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
 * The built-in command to run instead of a browser command: `help` for
 * `help`, `--help`/`-h` or no command, `version` for `version` or
 * `--version`/`-v`.
 *
 * @param command - The first positional argument
 * @param flags - Parsed flags
 */
export function getBuiltinCommand(
  command: string | undefined,
  flags: Flags,
): 'help' | 'version' | undefined {
  if (command === 'help' || flags.help) {
    return 'help';
  }

  if (command === 'version' || flags.version) {
    return 'version';
  }

  return command ? undefined : 'help';
}

/**
 * Read the options that apply to all commands (--endpoint, --token,
 * --tab-mode, --tab-id, --container, --frame)
 *
 * @param flags - Parsed flags
 * @returns Client options
 * @throws Error when a value is not valid
 */
export function parseGlobalOptions(flags: Flags): GlobalOptions {
  const options: GlobalOptions = {};

  const endpoint = flags.endpoint;
  if (endpoint !== undefined) {
    if (typeof endpoint !== 'string' || !/^wss?:\/\/[^/\s]+/i.test(endpoint.trim())) {
      throw new Error(
        `Invalid --endpoint: ${String(endpoint)}. Use a WebSocket URL, for example ws://my-laptop.example-tailnet.ts.net:9222`,
      );
    }
    options.url = endpoint.trim();
  }

  const token = flags.token;
  if (token !== undefined) {
    if (typeof token !== 'string' || !token.trim()) {
      throw new Error('Missing value for --token');
    }
    options.token = token.trim();
  }

  const tabMode = flags['tab-mode'];
  if (tabMode !== undefined) {
    if (typeof tabMode !== 'string' || !(TAB_MODES as readonly string[]).includes(tabMode)) {
      throw new Error(
        `Invalid --tab-mode: ${String(tabMode)}. Use one of: ${TAB_MODES.join(', ')}`,
      );
    }
    options.tabMode = tabMode as TabMode;
  }

  const tabId = flags['tab-id'];
  if (tabId !== undefined) {
    const id = typeof tabId === 'string' && /^\d+$/.test(tabId) ? Number(tabId) : Number.NaN;
    if (Number.isNaN(id)) {
      throw new Error(
        `Invalid --tab-id: ${String(tabId)}. Use a tab ID from 'fox-pilot tab --json'`,
      );
    }
    options.tabId = id;
  }

  const container = flags.container;
  if (container !== undefined) {
    const name = typeof container === 'string' ? container.trim() : '';
    if (!name) {
      throw new Error(
        'Missing value for --container. Use: default, temporary, a container name or a cookie store ID',
      );
    }
    // "temporary" works too: the CLI uses a named session, which keeps its
    // temporary container between commands until "session release".
    options.container = name;
  }

  const frame = flags.frame;
  if (frame !== undefined) {
    const id = typeof frame === 'string' && /^\d+$/.test(frame) ? Number(frame) : Number.NaN;
    if (Number.isNaN(id)) {
      throw new Error(`Invalid --frame: ${String(frame)}. Use a frame ID from 'fox-pilot frame'`);
    }
    options.frameId = id;
  }

  return options;
}

/**
 * Read the options of the actions (--force, --timeout, --observe)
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

  if (flags.observe) {
    // --observe uses the snapshot options -i and -c
    options.observe =
      flags.interactive || flags.compact
        ? { interactive: Boolean(flags.interactive), compact: Boolean(flags.compact) }
        : true;
  }

  const timeout = parseTimeout(flags);
  if (timeout !== undefined) {
    options.timeout = timeout;
  }

  return options;
}

/**
 * Read --timeout
 *
 * @param flags - Parsed flags
 * @returns Timeout in ms, undefined without --timeout
 * @throws Error when --timeout is not a number of milliseconds
 */
export function parseTimeout(flags: Flags): number | undefined {
  const timeout = flags.timeout;
  if (timeout === undefined) {
    return undefined;
  }
  if (typeof timeout !== 'string' || !/^\d+$/.test(timeout)) {
    throw new Error(`Invalid --timeout: ${String(timeout)}. Use a number of milliseconds`);
  }
  return Number(timeout);
}

/**
 * Check that a flag value is one of the allowed values
 */
function parseChoice<T extends string>(
  flags: Flags,
  name: string,
  values: readonly T[],
): T | undefined {
  const value = flags[name];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    throw new Error(`Invalid --${name}: ${String(value)}. Use one of: ${values.join(', ')}`);
  }
  return value as T;
}

/**
 * Read the options of the navigation commands (--wait-until, --timeout)
 *
 * @param flags - Parsed flags
 * @returns Navigation options
 * @throws Error when a value is not valid
 */
export function parseNavigationOptions(flags: Flags): NavigationOptions {
  const options: NavigationOptions = {};
  const waitUntil = parseChoice(flags, 'wait-until', WAIT_UNTIL_VALUES);
  if (waitUntil !== undefined) {
    options.waitUntil = waitUntil;
  }
  const timeout = parseTimeout(flags);
  if (timeout !== undefined) {
    options.timeout = timeout;
  }
  return options;
}

/**
 * Read the load state of `wait --load [state]` (default: load)
 *
 * @param flags - Parsed flags
 * @returns The load state, undefined without --load
 * @throws Error when the state is not valid
 */
export function parseLoadState(flags: Flags): LoadState | undefined {
  if (flags.load === undefined) {
    return undefined;
  }
  // A bare --load (no value) waits for the load event
  if (flags.load === true) {
    return 'load';
  }
  return parseChoice(flags, 'load', LOAD_STATES);
}

/**
 * Read the element state of `wait <selector> --state <state>`
 *
 * @param flags - Parsed flags
 * @returns The state, undefined without --state
 * @throws Error when the state is not valid
 */
export function parseSelectorState(flags: Flags): SelectorState | undefined {
  return parseChoice(flags, 'state', SELECTOR_STATES);
}

// =============================================================================
// Security Options
// =============================================================================

/**
 * Environment variables that the client reads for each security flag
 */
const SECURITY_FLAGS = {
  'allowed-domains': 'FOX_PILOT_ALLOWED_DOMAINS',
  'content-boundaries': 'FOX_PILOT_CONTENT_BOUNDARIES',
  policy: 'FOX_PILOT_POLICY',
} as const;

/**
 * Copy the security flags to the environment variables that the client
 * reads. A flag overrides the environment variable.
 *
 * @param flags - Parsed flags
 * @param env - Environment to update (default: process.env)
 */
export function applySecurityFlags(
  flags: Flags,
  env: Record<string, string | undefined> = process.env,
): void {
  for (const [flag, variable] of Object.entries(SECURITY_FLAGS)) {
    const value = flags[flag];
    if (value === undefined) {
      continue;
    }
    env[variable] = typeof value === 'boolean' ? (value ? '1' : '0') : value;
  }
}
