/**
 * Fox Pilot Client
 *
 * A simple client library for coding agents to control Firefox.
 *
 * @example
 * ```typescript
 * import { FoxPilotClient } from '@fox-pilot/client';
 *
 * const client = new FoxPilotClient();
 * await client.connect();
 *
 * // The agent works in its own tab: a background tab in a "Fox Pilot · <session>"
 * // tab group (default) or a separate window (`tabMode: 'window'`)
 * await client.navigate('https://example.com');
 * await client.click('#button');
 * const { text } = await client.getText('.content');
 * ```
 */

import { existsSync, readFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

// =============================================================================
// Token Management
// =============================================================================

interface Config {
  token: string;
}

/**
 * Get the configuration directory path (XDG-compliant on Linux/macOS)
 */
function getConfigDir(): string {
  const os = platform();

  if (os === 'win32') {
    return join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'fox-pilot');
  }

  // XDG Base Directory Specification
  const xdgConfig = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(xdgConfig, 'fox-pilot');
}

/**
 * Get the config file path
 */
function getConfigPath(): string {
  return join(getConfigDir(), 'config.json');
}

/**
 * Read the authentication token from config file
 * Priority: FOX_PILOT_TOKEN env var > config file > error
 */
function getAuthToken(): string | null {
  // Environment variable takes precedence
  if (process.env.FOX_PILOT_TOKEN) {
    return process.env.FOX_PILOT_TOKEN;
  }

  const configPath = getConfigPath();

  // Try to read existing config
  if (existsSync(configPath)) {
    try {
      const config: Config = JSON.parse(readFileSync(configPath, 'utf-8'));
      if (config.token) {
        return config.token;
      }
    } catch {
      // Config file exists but is invalid
    }
  }

  return null;
}

// =============================================================================
// Types
// =============================================================================

/**
 * Where the extension opens the agent tab:
 * - `window`: in a separate window of the session, without focus
 * - `group`: as a background tab of the current window, in the "Fox Pilot · <session>"
 *   tab group of the session
 */
export type TabMode = 'window' | 'group';

export const TAB_MODES: readonly TabMode[] = ['window', 'group'];

/**
 * Check that a value is a valid tab mode
 */
export function isTabMode(value: unknown): value is TabMode {
  return typeof value === 'string' && (TAB_MODES as readonly string[]).includes(value);
}

/**
 * Container value for "no container": the agent tab shares the user's
 * cookies and logins
 */
export const CONTAINER_DEFAULT = 'default';

/**
 * Container value for a new container that the extension removes when the
 * session (the WebSocket connection) ends
 */
export const CONTAINER_TEMPORARY = 'temporary';

/**
 * Firefox container of the agent tabs:
 * - `default`: no container, share the user's cookies and logins
 * - `temporary`: a new container, removed when the session ends
 * - a container name (created when missing, e.g. "Fox Pilot") or a cookie
 *   store ID (e.g. "firefox-container-1")
 */
export type ContainerOption = typeof CONTAINER_DEFAULT | typeof CONTAINER_TEMPORARY | (string & {});

/**
 * Check that a value is a valid container option
 */
export function isContainerOption(value: unknown): value is ContainerOption {
  return typeof value === 'string' && value.trim() !== '';
}

/**
 * Sensitive actions that the action policy controls
 */
export type PolicyAction = 'evaluate' | 'upload' | 'newDomain';

/**
 * What the extension does for a sensitive action:
 * - `allow`: run it
 * - `confirm`: ask the user (popup and notification), deny after a timeout
 * - `deny`: fail with `ACTION_DENIED`
 */
export type PolicyDecision = 'allow' | 'confirm' | 'deny';

export type ActionPolicy = Partial<Record<PolicyAction, PolicyDecision>>;

export const POLICY_ACTIONS: readonly PolicyAction[] = ['evaluate', 'upload', 'newDomain'];
export const POLICY_DECISIONS: readonly PolicyDecision[] = ['allow', 'confirm', 'deny'];

/**
 * Security options of a session. They are sent with each command. They can
 * only add restrictions to the settings of the extension popup.
 */
export interface SecurityOptions {
  /**
   * Domains that the agent can use (subdomains included). Navigation and
   * commands outside these domains fail with `DOMAIN_NOT_ALLOWED`.
   */
  allowedDomains?: string[];
  /**
   * Wrap page-derived content (snapshot text, getText, getHTML, evaluate
   * results) in boundary markers with a random nonce.
   */
  contentBoundaries?: boolean;
  /**
   * Policy for sensitive actions
   */
  policy?: ActionPolicy;
}

/**
 * Effective security settings: the popup settings merged with the options
 * of the session
 */
export interface SecurityConfig {
  /** True when no domain allowlist applies */
  allDomainsAllowed: boolean;
  /** Domains that commands can use, with their subdomains (popup settings and session options together) */
  allowedDomains: string[];
  contentBoundaries: boolean;
  policy: Record<PolicyAction, PolicyDecision>;
  /** Time in ms for the user to confirm an action */
  confirmationTimeout: number;
}

/**
 * Parse a list of domains separated by commas, spaces or new lines
 */
export function parseDomainList(value: string): string[] {
  return value
    .split(/[\s,]+/)
    .map((domain) => domain.trim())
    .filter(Boolean);
}

/**
 * Parse a policy string such as `evaluate=deny,upload=confirm`
 */
export function parsePolicy(value: string): ActionPolicy {
  const policy: ActionPolicy = {};
  for (const entry of value
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)) {
    const [action, decision] = entry.split('=').map((part) => part.trim());
    if (!action || !(POLICY_ACTIONS as readonly string[]).includes(action)) {
      throw new Error(
        `Invalid policy action: ${String(action)}. Use one of: ${POLICY_ACTIONS.join(', ')}`,
      );
    }
    if (!decision || !(POLICY_DECISIONS as readonly string[]).includes(decision)) {
      throw new Error(
        `Invalid policy for ${action}: ${String(decision)}. Use one of: ${POLICY_DECISIONS.join(', ')}`,
      );
    }
    policy[action as PolicyAction] = decision as PolicyDecision;
  }
  return policy;
}

/**
 * Validate a policy object
 */
function validatePolicy(policy: ActionPolicy): ActionPolicy {
  for (const [action, decision] of Object.entries(policy)) {
    if (decision === undefined) {
      continue;
    }
    if (!(POLICY_ACTIONS as readonly string[]).includes(action)) {
      throw new Error(`Invalid policy action: ${action}. Use one of: ${POLICY_ACTIONS.join(', ')}`);
    }
    if (!(POLICY_DECISIONS as readonly string[]).includes(decision)) {
      throw new Error(
        `Invalid policy for ${action}: ${String(decision)}. Use one of: ${POLICY_DECISIONS.join(', ')}`,
      );
    }
  }
  return policy;
}

/**
 * Read the security options from the environment:
 * - `FOX_PILOT_ALLOWED_DOMAINS`: `example.com,example.org`
 * - `FOX_PILOT_CONTENT_BOUNDARIES`: `1` or `true`
 * - `FOX_PILOT_POLICY`: `evaluate=deny,upload=confirm,newDomain=confirm`
 */
export function getSecurityOptionsFromEnv(
  env: Record<string, string | undefined> = process.env,
): SecurityOptions {
  const options: SecurityOptions = {};
  if (env.FOX_PILOT_ALLOWED_DOMAINS) {
    options.allowedDomains = parseDomainList(env.FOX_PILOT_ALLOWED_DOMAINS);
  }
  if (env.FOX_PILOT_CONTENT_BOUNDARIES) {
    options.contentBoundaries = ['1', 'true', 'yes', 'on'].includes(
      env.FOX_PILOT_CONTENT_BOUNDARIES.toLowerCase(),
    );
  }
  if (env.FOX_PILOT_POLICY) {
    options.policy = parsePolicy(env.FOX_PILOT_POLICY);
  }
  return options;
}

/** URL of the native host when neither the `url` option nor `FOX_PILOT_URL` is set */
export const DEFAULT_URL = 'ws://localhost:9222';

export interface ClientOptions extends SecurityOptions {
  /**
   * WebSocket URL of the native host. Default: `FOX_PILOT_URL` environment
   * variable, else `ws://localhost:9222`. Set it to reach Firefox on another
   * machine, for example `ws://my-laptop.example-tailnet.ts.net:9222`.
   */
  url?: string;
  /** Authentication token. Default: `FOX_PILOT_TOKEN`, else the config file */
  token?: string;
  /**
   * Tab mode for this session. Overrides the default mode set in the
   * extension popup. Applies when the extension creates an agent tab.
   */
  tabMode?: TabMode;
  /**
   * Default tab for all commands. Without it, commands target the agent tab.
   */
  tabId?: number;
  /**
   * Session name. Clients with the same session name share the same agent
   * tab, also across processes. Without a name (option or
   * `FOX_PILOT_SESSION` env var), the client gets an anonymous session with
   * its own agent tab, released when the client disconnects.
   */
  session?: string;
  /**
   * Firefox container of the agent tabs for this session. Without it, the
   * extension uses the agent tab as it is.
   */
  container?: ContainerOption;
  /**
   * Default frame for content script commands. Without it, commands use the
   * frame selected with `selectFrame()` (default: the main frame).
   */
  frameId?: number;
}

/**
 * Target a specific tab instead of the agent tab, and a specific frame of
 * the tab. `frameId` applies to commands that run in the page (DOM,
 * snapshot, evaluate, wait); tab-level commands (navigation, URL, title,
 * visible screenshot) ignore it.
 */
export interface TabTargetOptions {
  tabId?: number;
  frameId?: number;
}

/**
 * A frame of a tab. The main frame has `frameId: 0` and
 * `parentFrameId: -1`.
 */
export interface Frame {
  frameId: number;
  parentFrameId: number;
  url: string;
  /** True for the frame that content script commands use */
  selected: boolean;
}

export interface FramesResult {
  tabId: number;
  selectedFrameId: number;
  frames: Frame[];
}

/**
 * Options of the actions click, dblclick, type, fill, select, check, uncheck
 * and hover.
 *
 * Before the action, the extension scrolls the element into view and checks
 * that it is visible, enabled (except for hover) and not covered by another
 * element. It retries these checks until `timeout`, then fails with one of
 * the {@link ActionErrorCode} codes.
 */
export interface ActionOptions extends TabTargetOptions, ObserveOptions {
  /** Skip the actionability checks (default: false) */
  force?: boolean;
  /** Time in ms to wait for the element to become actionable (default: 2000) */
  timeout?: number;
}

/**
 * Stable error codes of the actions (`error.code`)
 */
export type ActionErrorCode =
  /** No element matches the selector or the ref */
  | 'ELEMENT_NOT_FOUND'
  /** The element of a ref is no longer in the page */
  | 'ELEMENT_DETACHED'
  /** The element has no size, is `display: none` or `visibility: hidden` */
  | 'ELEMENT_NOT_VISIBLE'
  /** The element (or the option) is disabled */
  | 'ELEMENT_DISABLED'
  /** Another element receives the click at the center of the element */
  | 'ELEMENT_COVERED'
  /** The element does not accept text (fill, type) or is read-only */
  | 'NOT_EDITABLE'
  /** The input rejects the value, for example text in a number input */
  | 'INVALID_VALUE'
  /** Wrong element kind, for example select on an input */
  | 'INVALID_ELEMENT'
  /** check or uncheck clicked the element, but its state did not change */
  | 'STATE_NOT_CHANGED'
  /** The ref is from a previous page load: take a new snapshot */
  | 'STALE_REF'
  /** The page unloaded before the response of the action */
  | 'PAGE_UNLOADED';

/**
 * When a navigation command (navigate, back, forward, reload) returns:
 * - `load`: after the load event of the page (default)
 * - `domcontentloaded`: after the DOMContentLoaded event
 * - `commit`: when the browser starts to receive the new page
 * - `none`: at once, without waiting
 */
export type WaitUntil = 'load' | 'domcontentloaded' | 'commit' | 'none';

export const WAIT_UNTIL_VALUES: readonly WaitUntil[] = [
  'load',
  'domcontentloaded',
  'commit',
  'none',
];

/**
 * Load states for waitForLoadState(). `networkidle` waits until the page
 * loads no new resource for 500 ms (an approximation: requests that are
 * still pending are not seen).
 */
export type LoadState = 'load' | 'domcontentloaded' | 'networkidle';

export const LOAD_STATES: readonly LoadState[] = ['load', 'domcontentloaded', 'networkidle'];

/**
 * Element states for waitForSelector()
 */
export type SelectorState = 'visible' | 'hidden' | 'attached' | 'detached';

export const SELECTOR_STATES: readonly SelectorState[] = [
  'visible',
  'hidden',
  'attached',
  'detached',
];

export interface NavigationOptions extends TabTargetOptions {
  /** When the command returns (default: `load`) */
  waitUntil?: WaitUntil;
  /** Time in ms to wait for the page (default: 30000) */
  timeout?: number;
}

export interface NavigationResult {
  success: boolean;
  tabId: number;
  /** URL of the tab after the navigation */
  url?: string;
  title?: string;
  /** false when back() or forward() had no history entry to go to */
  navigated?: boolean;
}

export interface WaitForSelectorOptions extends TabTargetOptions {
  /** State to wait for (default: `visible`) */
  state?: SelectorState;
}

export interface WaitForUrlOptions extends TabTargetOptions {
  /** Time in ms (default: 30000) */
  timeout?: number;
  /** Load state to wait for after the URL matches (default: `load`) */
  waitUntil?: WaitUntil;
}

export interface WaitForLoadStateOptions extends TabTargetOptions {
  /** Time in ms (default: 30000) */
  timeout?: number;
}

export interface WaitForFunctionOptions extends TabTargetOptions {
  /** Time in ms (default: 30000) */
  timeout?: number;
  /** Time in ms between two evaluations (default: 100) */
  polling?: number;
}

/** Default time in ms to wait for the response of a command */
const DEFAULT_REQUEST_TIMEOUT = 30000;
/** Time in ms added to the timeout of a command for the response */
const REQUEST_TIMEOUT_MARGIN = 6000;

/**
 * Time to wait for the response of a command. Commands with a `timeout`
 * (or `ms`) param get this time and a margin, so that the extension can
 * send its own timeout error first.
 */
export function getRequestTimeout(params: object = {}): number {
  return Math.max(DEFAULT_REQUEST_TIMEOUT, getCommandDuration(params)) + REQUEST_TIMEOUT_MARGIN;
}

/**
 * Time in ms that a command can take: its `timeout` (or `ms`) param, else
 * the default time. A batch can take the sum of the times of its commands.
 */
function getCommandDuration(params: object): number {
  const { timeout, ms, commands } = params as {
    timeout?: unknown;
    ms?: unknown;
    commands?: unknown;
  };
  if (Array.isArray(commands)) {
    return commands.reduce<number>((total, command) => {
      const commandParams = (command as { params?: unknown } | null)?.params;
      return (
        total +
        getCommandDuration(commandParams && typeof commandParams === 'object' ? commandParams : {})
      );
    }, 0);
  }
  const durations = [timeout, ms].filter(
    (value): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0,
  );
  return durations.length ? Math.max(...durations) : DEFAULT_REQUEST_TIMEOUT;
}

/**
 * Convert a URL pattern to the string format of the extension: a RegExp
 * becomes "/source/flags"
 */
export function serializeUrlPattern(pattern: string | RegExp): string {
  return pattern instanceof RegExp ? `/${pattern.source}/${pattern.flags}` : pattern;
}

export type ConsoleLevel = 'log' | 'info' | 'warn' | 'error' | 'debug';

export const CONSOLE_LEVELS: readonly ConsoleLevel[] = ['log', 'info', 'warn', 'error', 'debug'];

export interface ConsoleOptions extends TabTargetOptions {
  /** Keep only these levels (default: all levels) */
  level?: ConsoleLevel | ConsoleLevel[];
  /** Clear the buffer after this call */
  clear?: boolean;
}

export interface ErrorsOptions extends TabTargetOptions {
  /** Clear the buffer after this call */
  clear?: boolean;
}

/** A console message of the page */
export interface ConsoleMessage {
  level: ConsoleLevel;
  text: string;
  /** URL of the frame that logged the message */
  url: string;
  frameId: number;
  timestamp: number;
}

/** An uncaught error or an unhandled promise rejection of the page */
export interface PageError {
  type: 'uncaught' | 'unhandledrejection';
  message: string;
  source?: string;
  line?: number;
  column?: number;
  stack?: string;
  /** URL of the frame where the error occurred */
  url: string;
  frameId: number;
  timestamp: number;
}

export interface AgentConfig {
  tabMode: TabMode;
  defaultTabMode: TabMode;
  /** Session of the client */
  session: string;
  agentTabId: number | null;
  agentWindowId: number | null;
  agentGroupId: number | null;
}

/**
 * A Firefox container. The first item of `getContainers()` is the default
 * cookie store (no container), with the name `default`.
 */
export interface Container {
  cookieStoreId: string;
  name: string;
  color: string | null;
  icon: string | null;
  /** True for a temporary container of a session */
  temporary: boolean;
}

export interface SnapshotOptions extends TabTargetOptions {
  interactive?: boolean;
  compact?: boolean;
  depth?: number | null;
  scope?: string | null;
  /**
   * Return only the changes since the last snapshot with the same options
   * (`delta`). Without a previous snapshot in the page, the result is a
   * full snapshot with `delta: null`.
   */
  delta?: boolean;
}

/**
 * Changes between two snapshots. Each item is a snapshot line, for example
 * `button "Save" [ref=@e4] [disabled]`.
 */
export interface SnapshotDelta {
  added: string[];
  removed: string[];
  changed: string[];
}

export interface SnapshotResult {
  tree: unknown;
  /** Snapshot text, or the delta ("+" added, "-" removed, "~" changed) with `delta: true` */
  text: string;
  /** Number of elements in the snapshot */
  refCount: number;
  /** With `delta: true`: the changes, null without a previous snapshot */
  delta?: SnapshotDelta | null;
  /** Frame of the snapshot (0: main frame) */
  frameId?: number;
  /** With content boundaries: the nonce of the markers around `text` */
  contentNonce?: string;
}

/**
 * Changes that an action caused (`observe` option)
 */
export interface ObservedChanges extends SnapshotDelta {
  /** The changes as text ("+" added, "-" removed, "~" changed) */
  text: string;
  /** true when the page started to navigate: take a new snapshot */
  navigated?: boolean;
}

export interface ObserveOptions {
  /**
   * Return the snapshot changes that the action caused (`observed`). Give
   * snapshot options (for example `{ interactive: true }`) or `true`.
   */
  observe?: boolean | Omit<SnapshotOptions, 'delta' | 'tabId'>;
}

export interface ActionResult {
  success: boolean;
  /** With the `observe` option */
  observed?: ObservedChanges;
}

export interface ScreenshotOptions extends TabTargetOptions {
  fullPage?: boolean;
}

export interface ScrollOptions extends TabTargetOptions, ObserveOptions {
  x?: number;
  y?: number;
  selector?: string;
  direction?: 'up' | 'down' | 'left' | 'right';
  amount?: number;
}

export interface FindByRoleOptions extends TabTargetOptions {
  name?: string;
  index?: number;
}

export interface FindByTextOptions extends TabTargetOptions {
  exact?: boolean;
  index?: number;
}

export interface FindByLabelOptions extends TabTargetOptions {
  index?: number;
}

export interface FindByPlaceholderOptions extends TabTargetOptions {
  index?: number;
}

export interface Tab {
  id: number;
  url: string;
  title: string;
  active: boolean;
  windowId: number;
  /** Container of the tab ("firefox-default" for no container) */
  cookieStoreId?: string;
  /** True for the agent tab of this session */
  agent: boolean;
  /** True for the agent tab of another session: commands on it fail with TAB_LOCKED */
  locked: boolean;
}

/**
 * One command of a batch: a protocol method and its params
 */
export interface BatchCommand {
  method: string;
  params?: Record<string, unknown>;
}

export interface BatchOptions extends TabTargetOptions {
  /** Skip the commands after the first failure (default: false) */
  stopOnError?: boolean;
}

export interface BatchCommandResult {
  index: number;
  method: string;
  success: boolean;
  result?: unknown;
  error?: { code: string; message: string };
  /** True when the command did not run because an earlier command failed */
  skipped?: boolean;
}

export interface BatchResult {
  /** True when all commands succeeded */
  success: boolean;
  results: BatchCommandResult[];
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

interface ResponseMessage {
  id?: string;
  event?: string;
  data?: unknown;
  success?: boolean;
  result?: unknown;
  error?: { code?: string; message?: string };
}

export interface FoxPilotError extends Error {
  code?: string;
}

// =============================================================================
// Client
// =============================================================================

export class FoxPilotClient {
  private url: string;
  private token: string;
  private tabMode: TabMode | undefined;
  private tabId: number | undefined;
  private sessionName: string | undefined;
  private session: string | null = null;
  private container: ContainerOption | undefined;
  private frameId: number | undefined;
  private security: SecurityOptions;
  private ws: WebSocket | null = null;
  private requestId = 0;
  private pendingRequests = new Map<string, PendingRequest>();
  private eventHandlers = new Map<string, Array<(data: unknown) => void>>();

  constructor(options: ClientOptions = {}) {
    // URL priority: explicit option > env var > localhost
    this.url = options.url || process.env.FOX_PILOT_URL || DEFAULT_URL;

    // Token priority: explicit option > env var > config file
    const token = options.token || getAuthToken();
    if (!token) {
      throw new Error(
        'No authentication token found. ' +
          'Set FOX_PILOT_TOKEN environment variable or run `fox-pilot install` to generate one.',
      );
    }
    this.token = token;

    if (options.tabMode !== undefined) {
      this.setTabMode(options.tabMode);
    }
    this.tabId = options.tabId;
    this.sessionName = options.session || process.env.FOX_PILOT_SESSION || undefined;
    this.frameId = options.frameId;

    if (options.container !== undefined) {
      this.setContainer(options.container);
    }

    // Security options: explicit option > env var
    const envSecurity = getSecurityOptionsFromEnv();
    this.security = {
      allowedDomains: options.allowedDomains ?? envSecurity.allowedDomains,
      contentBoundaries: options.contentBoundaries ?? envSecurity.contentBoundaries,
      policy: validatePolicy(options.policy ?? envSecurity.policy ?? {}),
    };
  }

  /**
   * Get the security options of this session
   */
  getSecurityOptions(): SecurityOptions {
    return { ...this.security };
  }

  /**
   * Get the session ID given by the server at authentication (null before
   * the connection). It is the session name, or an anonymous session ID.
   */
  getSession(): string | null {
    return this.session;
  }

  /**
   * Set the tab mode for this session. It is sent with each command.
   */
  setTabMode(mode: TabMode | undefined): void {
    if (mode !== undefined && !isTabMode(mode)) {
      throw new Error(`Invalid tab mode: ${String(mode)}. Use one of: ${TAB_MODES.join(', ')}`);
    }
    this.tabMode = mode;
  }

  /**
   * Get the tab mode of this session (undefined: the extension default)
   */
  getTabMode(): TabMode | undefined {
    return this.tabMode;
  }

  /**
   * Set the container of the agent tabs for this session. It is sent with
   * each command.
   */
  setContainer(container: ContainerOption | undefined): void {
    if (container !== undefined && !isContainerOption(container)) {
      throw new Error(`Invalid container: ${String(container)}`);
    }
    this.container = container;
  }

  /**
   * Get the container of this session (undefined: the agent tab as it is)
   */
  getContainer(): ContainerOption | undefined {
    return this.container;
  }

  /**
   * Connect to Fox Pilot server
   */
  async connect(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.url);

      this.ws.onopen = async () => {
        try {
          await this.authenticate();
          resolve();
        } catch (error) {
          reject(error);
        }
      };

      this.ws.onmessage = (event) => {
        const data = typeof event.data === 'string' ? event.data : event.data.toString();
        this.handleMessage(JSON.parse(data));
      };

      this.ws.onerror = (error) => {
        reject(error);
      };

      this.ws.onclose = () => {
        for (const [, { reject }] of this.pendingRequests) {
          reject(new Error('Connection closed'));
        }
        this.pendingRequests.clear();
      };
    });
  }

  /**
   * Check that the WebSocket connection is open
   */
  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  /**
   * Disconnect from server
   */
  disconnect(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
    this.session = null;
  }

  /**
   * Authenticate with the server
   */
  private async authenticate(): Promise<void> {
    const params: { token: string; session?: string } = { token: this.token };
    if (this.sessionName !== undefined) {
      params.session = this.sessionName;
    }
    const result = await this.send<{ authenticated: boolean; session?: string }>('auth', params);
    if (!result.authenticated) {
      throw new Error('Authentication failed');
    }
    this.session = result.session ?? null;
  }

  /**
   * Send a command and wait for response
   */
  async send<T = unknown>(method: string, params: object = {}): Promise<T> {
    return new Promise((resolve, reject) => {
      if (!this.ws) {
        reject(new Error('Not connected'));
        return;
      }

      const id = String(++this.requestId);

      this.pendingRequests.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });

      this.ws.send(JSON.stringify({ id, method, params: this.withTarget(method, params) }));

      // Wait longer than the timeout of the command itself
      setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`Request timeout: ${method}`));
        }
      }, getRequestTimeout(params));
    });
  }

  /**
   * Add the session tab mode, container and default tab to the command params
   */
  private withTarget(method: string, params: object): object {
    if (method === 'auth') {
      return params;
    }
    const defaults: {
      tabMode?: TabMode;
      tabId?: number;
      container?: ContainerOption;
      frameId?: number;
    } & SecurityOptions = {};

    if (this.tabMode !== undefined) {
      defaults.tabMode = this.tabMode;
    }
    if (this.tabId !== undefined) {
      defaults.tabId = this.tabId;
    }
    if (this.container !== undefined) {
      defaults.container = this.container;
    }
    if (this.frameId !== undefined) {
      defaults.frameId = this.frameId;
    }
    const { allowedDomains, contentBoundaries, policy } = this.security;
    if (allowedDomains && allowedDomains.length > 0) {
      defaults.allowedDomains = allowedDomains;
    }
    if (contentBoundaries) {
      defaults.contentBoundaries = true;
    }
    if (policy && Object.keys(policy).length > 0) {
      defaults.policy = policy;
    }
    const result: Record<string, unknown> = { ...defaults };
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) {
        result[key] = value;
      }
    }
    return result;
  }

  /**
   * Handle incoming message
   */
  private handleMessage(message: ResponseMessage): void {
    // Handle events
    if (message.event) {
      const handlers = this.eventHandlers.get(message.event) || [];
      for (const handler of handlers) {
        handler(message.data);
      }
      return;
    }

    // Handle responses
    const { id, success, result, error } = message;
    if (!id) {
      return;
    }

    const pending = this.pendingRequests.get(id);

    if (pending) {
      this.pendingRequests.delete(id);

      if (success) {
        pending.resolve(result);
      } else {
        const err: FoxPilotError = new Error(error?.message || 'Unknown error');
        err.code = error?.code;
        pending.reject(err);
      }
    }
  }

  /**
   * Register an event handler
   */
  on(event: string, handler: (data: unknown) => void): void {
    const handlers = this.eventHandlers.get(event) ?? [];
    handlers.push(handler);
    this.eventHandlers.set(event, handlers);
  }

  // ===========================================================================
  // Navigation
  // ===========================================================================

  /**
   * Navigate and wait for the page load (see `waitUntil`)
   */
  async navigate(url: string, options: NavigationOptions = {}): Promise<NavigationResult> {
    return this.send('navigate', { url, ...options });
  }

  async back(options: NavigationOptions = {}): Promise<NavigationResult> {
    return this.send('back', options);
  }

  async forward(options: NavigationOptions = {}): Promise<NavigationResult> {
    return this.send('forward', options);
  }

  async reload(options: NavigationOptions = {}): Promise<NavigationResult> {
    return this.send('reload', options);
  }

  // ===========================================================================
  // Tabs
  // ===========================================================================

  /**
   * List all tabs. The agent tab has `agent: true`.
   */
  async getTabs(): Promise<Tab[]> {
    return this.send('getTabs');
  }

  /**
   * Make a tab the agent tab. The tab is not activated: the user's view does
   * not change.
   */
  async switchTab(tabId: number): Promise<{ success: boolean; tabId: number }> {
    return this.send('switchTab', { tabId });
  }

  /**
   * Open a tab for the agent (per tab mode, never active in the user's
   * window) and make it the agent tab.
   */
  async newTab(url?: string): Promise<{ tabId: number }> {
    return this.send('newTab', { url });
  }

  /**
   * Close a tab (default: the agent tab)
   */
  async closeTab(tabId?: number): Promise<{ success: boolean }> {
    return this.send('closeTab', { tabId });
  }

  /**
   * Get the tab mode, the session and the agent tab, window and group IDs
   */
  async getConfig(): Promise<AgentConfig> {
    return this.send('getConfig');
  }

  /**
   * Release the session: its agent tab stays open, is no longer locked and
   * is no longer the agent tab of the session. The next command opens a new
   * agent tab.
   */
  async releaseSession(): Promise<{ success: boolean }> {
    return this.send('releaseSession', { forget: true });
  }

  // ===========================================================================
  // Containers
  // ===========================================================================

  /**
   * List the Firefox containers. The first item is the default cookie store.
   */
  async getContainers(): Promise<Container[]> {
    return this.send('getContainers');
  }

  // ===========================================================================
  // Frames
  // ===========================================================================

  /**
   * List the frames of the tab (main frame and iframes, cross-origin
   * included). The selected frame has `selected: true`.
   */
  async getFrames(options: Omit<TabTargetOptions, 'frameId'> = {}): Promise<FramesResult> {
    return this.send('getFrames', options);
  }

  /**
   * Select the frame that content script commands use in the tab (0: main
   * frame). The extension resets the selection when the main frame navigates.
   */
  async selectFrame(
    frameId: number,
    options: Omit<TabTargetOptions, 'frameId'> = {},
  ): Promise<{ success: boolean; tabId: number; frameId: number; url?: string }> {
    return this.send('selectFrame', { ...options, frameId });
  }

  /**
   * Get the effective security settings: the popup settings merged with the
   * security options of this session
   */
  async getSecurityConfig(): Promise<SecurityConfig> {
    return this.send('getSecurityConfig');
  }

  // ===========================================================================
  // DOM Interaction
  // ===========================================================================

  async query(
    selector: string,
    options: TabTargetOptions = {},
  ): Promise<{ count: number; elements: unknown[] }> {
    return this.send('query', { selector, ...options });
  }

  async click(selector: string, options: ActionOptions = {}): Promise<ActionResult> {
    return this.send('click', { selector, ...options });
  }

  async type(selector: string, text: string, options: ActionOptions = {}): Promise<ActionResult> {
    return this.send('type', { selector, text, ...options });
  }

  async scroll(options: ScrollOptions = {}): Promise<ActionResult> {
    return this.send('scroll', options);
  }

  async scrollTo(selector: string, options: TabTargetOptions = {}): Promise<{ success: boolean }> {
    return this.send('scroll', { selector, ...options });
  }

  async hover(selector: string, options: ActionOptions = {}): Promise<ActionResult> {
    return this.send('hover', { selector, ...options });
  }

  async fill(selector: string, text: string, options: ActionOptions = {}): Promise<ActionResult> {
    return this.send('fill', { selector, text, ...options });
  }

  async press(
    key: string,
    selector: string | null = null,
    options: TabTargetOptions & ObserveOptions = {},
  ): Promise<ActionResult> {
    return this.send('press', { key, selector, ...options });
  }

  /**
   * Select an option by value, or by visible text when no option has this value
   */
  async select(
    selector: string,
    value: string,
    options: ActionOptions = {},
  ): Promise<ActionResult & { selectedValue: string; selectedText: string }> {
    return this.send('select', { selector, value, ...options });
  }

  async check(
    selector: string,
    options: ActionOptions = {},
  ): Promise<ActionResult & { checked: boolean }> {
    return this.send('check', { selector, ...options });
  }

  async uncheck(
    selector: string,
    options: ActionOptions = {},
  ): Promise<ActionResult & { checked: boolean }> {
    return this.send('uncheck', { selector, ...options });
  }

  async getAttribute(
    selector: string,
    attribute: string,
    options: TabTargetOptions = {},
  ): Promise<{ value: string | null }> {
    return this.send('getAttribute', { selector, attribute, ...options });
  }

  async getProperty(
    selector: string,
    property: string,
    options: TabTargetOptions = {},
  ): Promise<{ value: unknown }> {
    return this.send('getProperty', { selector, property, ...options });
  }

  async getValue(selector: string, options: TabTargetOptions = {}): Promise<{ value: string }> {
    return this.send('getValue', { selector, ...options });
  }

  // ===========================================================================
  // Snapshot
  // ===========================================================================

  /**
   * Accessibility snapshot with refs (`@e1`). An element keeps its ref in
   * all the snapshots of a page. A ref of a previous page load fails with
   * `STALE_REF`.
   */
  async snapshot(options: SnapshotOptions = {}): Promise<SnapshotResult> {
    return this.send('snapshot', options);
  }

  // ===========================================================================
  // State Checks
  // ===========================================================================

  async isVisible(selector: string, options: TabTargetOptions = {}): Promise<{ visible: boolean }> {
    return this.send('isVisible', { selector, ...options });
  }

  async isEnabled(selector: string, options: TabTargetOptions = {}): Promise<{ enabled: boolean }> {
    return this.send('isEnabled', { selector, ...options });
  }

  async isChecked(selector: string, options: TabTargetOptions = {}): Promise<{ checked: boolean }> {
    return this.send('isChecked', { selector, ...options });
  }

  // ===========================================================================
  // Semantic Locators
  // ===========================================================================

  async findByRole(
    role: string,
    options: FindByRoleOptions = {},
  ): Promise<{ ref: string; role: string; name: string; count: number }> {
    return this.send('findByRole', { role, ...options });
  }

  async findByLabel(
    label: string,
    options: FindByLabelOptions = {},
  ): Promise<{ ref: string; tagName: string; type: string | null; count: number }> {
    return this.send('findByLabel', { label, ...options });
  }

  async findByText(
    text: string,
    options: FindByTextOptions = {},
  ): Promise<{ ref: string; tagName: string; text: string; count: number }> {
    return this.send('findByText', { text, ...options });
  }

  async findByPlaceholder(
    placeholder: string,
    options: FindByPlaceholderOptions = {},
  ): Promise<{
    ref: string;
    tagName: string;
    type: string | null;
    placeholder: string;
    count: number;
  }> {
    return this.send('findByPlaceholder', { placeholder, ...options });
  }

  // ===========================================================================
  // Data Extraction
  // ===========================================================================

  async getHTML(
    selector?: string,
    options: TabTargetOptions = {},
  ): Promise<{ html: string; contentNonce?: string }> {
    return this.send('getHTML', { selector, ...options });
  }

  async getText(
    selector?: string,
    options: TabTargetOptions = {},
  ): Promise<{ text: string; contentNonce?: string }> {
    return this.send('getText', { selector, ...options });
  }

  async getUrl(options: TabTargetOptions = {}): Promise<{ url: string }> {
    return this.send('getUrl', options);
  }

  async getTitle(options: TabTargetOptions = {}): Promise<{ title: string }> {
    return this.send('getTitle', options);
  }

  async screenshot(options: ScreenshotOptions = {}): Promise<{ dataUrl: string }> {
    return this.send('screenshot', options);
  }

  // ===========================================================================
  // Console & Errors
  // ===========================================================================

  /**
   * Get the console messages of the tab, oldest first. With `frameId`, only
   * the messages of this frame. `dropped` counts the messages removed
   * because the buffer was full.
   */
  async getConsole(
    options: ConsoleOptions = {},
  ): Promise<{ tabId: number; messages: ConsoleMessage[]; dropped: number }> {
    return this.send('getConsole', options);
  }

  /**
   * Get the uncaught errors and unhandled promise rejections of the tab,
   * oldest first.
   */
  async getErrors(
    options: ErrorsOptions = {},
  ): Promise<{ tabId: number; errors: PageError[]; dropped: number }> {
    return this.send('getErrors', options);
  }

  // ===========================================================================
  // JavaScript Execution
  // ===========================================================================

  /**
   * Run JavaScript in the page. With content boundaries on, `result` is a
   * string: the JSON of the value, wrapped in boundary markers.
   */
  async evaluate<T = unknown>(
    code: string,
    options: TabTargetOptions = {},
  ): Promise<{ result: T; contentNonce?: string } | { error: { code: string; message: string } }> {
    return this.send('evaluate', { code, ...options });
  }

  // ===========================================================================
  // Waiting
  // ===========================================================================

  /**
   * Wait for an element state (default: `visible`). For `visible` and
   * `attached`, the result has a ref to the element.
   */
  async waitForSelector(
    selector: string,
    timeout = 30000,
    options: WaitForSelectorOptions = {},
  ): Promise<{ success: boolean; state: SelectorState; ref?: string; element?: unknown }> {
    return this.send('waitForSelector', { selector, timeout, ...options });
  }

  /**
   * Wait until the URL of the tab matches a pattern, then for the page load.
   * Patterns: a glob (`**\/dashboard`, `*` does not match `/`), a RegExp,
   * or a part of the URL.
   */
  async waitForUrl(
    pattern: string | RegExp,
    options: WaitForUrlOptions = {},
  ): Promise<{ success: boolean; url: string }> {
    return this.send('waitForUrl', { url: serializeUrlPattern(pattern), ...options });
  }

  /**
   * Wait until the page reaches a load state (default: `load`)
   */
  async waitForLoadState(
    state: LoadState = 'load',
    options: WaitForLoadStateOptions = {},
  ): Promise<{ success: boolean; state: LoadState }> {
    return this.send('waitForLoadState', { state, ...options });
  }

  /**
   * Wait until a JavaScript condition is truthy in the page. `code` is an
   * expression (`document.querySelector('.done')`), a function, or a
   * function body with `return`. The result has the value of the condition.
   */
  async waitForFunction<T = unknown>(
    code: string,
    options: WaitForFunctionOptions = {},
  ): Promise<{ success: boolean; value: T }> {
    return this.send('waitForFunction', { code, ...options });
  }

  async waitForText(
    text: string,
    timeout = 30000,
    options: TabTargetOptions = {},
  ): Promise<{ success: boolean; found: boolean }> {
    return this.send('waitForText', { text, timeout, ...options });
  }

  async wait(ms: number): Promise<{ success: boolean }> {
    return this.send('wait', { ms });
  }

  // ===========================================================================
  // Batch
  // ===========================================================================

  /**
   * Run several commands in sequence, in one round trip. The batch `tabId`
   * applies to each command that does not set its own. The whole batch must
   * end before the request timeout (30 seconds).
   *
   * @example
   * ```typescript
   * const { success, results } = await client.batch([
   *   { method: 'navigate', params: { url: 'https://example.com' } },
   *   { method: 'waitForSelector', params: { selector: 'h1' } },
   *   { method: 'getText', params: { selector: 'h1' } },
   * ], { stopOnError: true });
   * ```
   */
  async batch(commands: BatchCommand[], options: BatchOptions = {}): Promise<BatchResult> {
    if (!Array.isArray(commands)) {
      throw new Error('batch requires an array of commands');
    }
    for (const [index, command] of commands.entries()) {
      if (!command || typeof command.method !== 'string' || command.method === '') {
        throw new Error(
          `Invalid batch command at index ${index}: "method" must be a non-empty string`,
        );
      }
    }
    return this.send('batch', { commands, ...options });
  }
}

export default FoxPilotClient;
