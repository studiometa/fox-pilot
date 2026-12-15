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
 * // The agent works in its own tab: a separate window (default) or a
 * // background tab in a "Fox Pilot · <session>" tab group (`tabMode: 'group'`)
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

export interface ClientOptions {
  url?: string;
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
}

/**
 * Target a specific tab instead of the agent tab
 */
export interface TabTargetOptions {
  tabId?: number;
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
export interface ActionOptions extends TabTargetOptions {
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
  | 'STATE_NOT_CHANGED';

export interface AgentConfig {
  tabMode: TabMode;
  defaultTabMode: TabMode;
  /** Session of the client */
  session: string;
  agentTabId: number | null;
  agentWindowId: number | null;
  agentGroupId: number | null;
}

export interface SnapshotOptions extends TabTargetOptions {
  interactive?: boolean;
  compact?: boolean;
  depth?: number | null;
  scope?: string | null;
}

export interface ScreenshotOptions extends TabTargetOptions {
  fullPage?: boolean;
}

export interface ScrollOptions extends TabTargetOptions {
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
  /** True for the agent tab of this session */
  agent: boolean;
  /** True for the agent tab of another session: commands on it fail with TAB_LOCKED */
  locked: boolean;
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
  private ws: WebSocket | null = null;
  private requestId = 0;
  private pendingRequests = new Map<string, PendingRequest>();
  private eventHandlers = new Map<string, Array<(data: unknown) => void>>();

  constructor(options: ClientOptions = {}) {
    this.url = options.url || 'ws://localhost:9222';

    // Token priority: explicit option > env var > config file
    const token = options.token || getAuthToken();
    if (!token) {
      throw new Error(
        'No authentication token found. ' +
        'Set FOX_PILOT_TOKEN environment variable or run `fox-pilot install` to generate one.'
      );
    }
    this.token = token;

    if (options.tabMode !== undefined) {
      this.setTabMode(options.tabMode);
    }
    this.tabId = options.tabId;
    this.sessionName = options.session || process.env.FOX_PILOT_SESSION || undefined;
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

      // Timeout after 30 seconds
      setTimeout(() => {
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          reject(new Error(`Request timeout: ${method}`));
        }
      }, 30000);
    });
  }

  /**
   * Add the session tab mode and default tab to the command params
   */
  private withTarget(method: string, params: object): object {
    if (method === 'auth') {
      return params;
    }
    const defaults: { tabMode?: TabMode; tabId?: number } = {};
    if (this.tabMode !== undefined) {
      defaults.tabMode = this.tabMode;
    }
    if (this.tabId !== undefined) {
      defaults.tabId = this.tabId;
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

  async navigate(url: string, options: TabTargetOptions = {}): Promise<{ success: boolean; tabId: number }> {
    return this.send('navigate', { url, ...options });
  }

  async back(options: TabTargetOptions = {}): Promise<{ success: boolean }> {
    return this.send('back', options);
  }

  async forward(options: TabTargetOptions = {}): Promise<{ success: boolean }> {
    return this.send('forward', options);
  }

  async reload(options: TabTargetOptions = {}): Promise<{ success: boolean }> {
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
  // DOM Interaction
  // ===========================================================================

  async query(selector: string, options: TabTargetOptions = {}): Promise<{ count: number; elements: unknown[] }> {
    return this.send('query', { selector, ...options });
  }

  async click(selector: string, options: ActionOptions = {}): Promise<{ success: boolean }> {
    return this.send('click', { selector, ...options });
  }

  async type(selector: string, text: string, options: ActionOptions = {}): Promise<{ success: boolean }> {
    return this.send('type', { selector, text, ...options });
  }

  async scroll(options: ScrollOptions = {}): Promise<{ success: boolean }> {
    return this.send('scroll', options);
  }

  async scrollTo(selector: string, options: TabTargetOptions = {}): Promise<{ success: boolean }> {
    return this.send('scroll', { selector, ...options });
  }

  async hover(selector: string, options: ActionOptions = {}): Promise<{ success: boolean }> {
    return this.send('hover', { selector, ...options });
  }

  async fill(selector: string, text: string, options: ActionOptions = {}): Promise<{ success: boolean }> {
    return this.send('fill', { selector, text, ...options });
  }

  async press(key: string, selector: string | null = null, options: TabTargetOptions = {}): Promise<{ success: boolean }> {
    return this.send('press', { key, selector, ...options });
  }

  /**
   * Select an option by value, or by visible text when no option has this value
   */
  async select(selector: string, value: string, options: ActionOptions = {}): Promise<{ success: boolean; selectedValue: string; selectedText: string }> {
    return this.send('select', { selector, value, ...options });
  }

  async check(selector: string, options: ActionOptions = {}): Promise<{ success: boolean; checked: boolean }> {
    return this.send('check', { selector, ...options });
  }

  async uncheck(selector: string, options: ActionOptions = {}): Promise<{ success: boolean; checked: boolean }> {
    return this.send('uncheck', { selector, ...options });
  }

  async getAttribute(selector: string, attribute: string, options: TabTargetOptions = {}): Promise<{ value: string | null }> {
    return this.send('getAttribute', { selector, attribute, ...options });
  }

  async getProperty(selector: string, property: string, options: TabTargetOptions = {}): Promise<{ value: unknown }> {
    return this.send('getProperty', { selector, property, ...options });
  }

  async getValue(selector: string, options: TabTargetOptions = {}): Promise<{ value: string }> {
    return this.send('getValue', { selector, ...options });
  }

  // ===========================================================================
  // Snapshot
  // ===========================================================================

  async snapshot(options: SnapshotOptions = {}): Promise<{ tree: unknown; text: string; refCount: number }> {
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

  async findByRole(role: string, options: FindByRoleOptions = {}): Promise<{ ref: string; role: string; name: string; count: number }> {
    return this.send('findByRole', { role, ...options });
  }

  async findByLabel(label: string, options: FindByLabelOptions = {}): Promise<{ ref: string; tagName: string; type: string | null; count: number }> {
    return this.send('findByLabel', { label, ...options });
  }

  async findByText(text: string, options: FindByTextOptions = {}): Promise<{ ref: string; tagName: string; text: string; count: number }> {
    return this.send('findByText', { text, ...options });
  }

  async findByPlaceholder(placeholder: string, options: FindByPlaceholderOptions = {}): Promise<{ ref: string; tagName: string; type: string | null; placeholder: string; count: number }> {
    return this.send('findByPlaceholder', { placeholder, ...options });
  }

  // ===========================================================================
  // Data Extraction
  // ===========================================================================

  async getHTML(selector?: string, options: TabTargetOptions = {}): Promise<{ html: string }> {
    return this.send('getHTML', { selector, ...options });
  }

  async getText(selector?: string, options: TabTargetOptions = {}): Promise<{ text: string }> {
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
  // JavaScript Execution
  // ===========================================================================

  async evaluate<T = unknown>(code: string, options: TabTargetOptions = {}): Promise<{ result: T } | { error: { code: string; message: string } }> {
    return this.send('evaluate', { code, ...options });
  }

  // ===========================================================================
  // Waiting
  // ===========================================================================

  async waitForSelector(selector: string, timeout = 30000, options: TabTargetOptions = {}): Promise<{ success: boolean; ref: string; element: unknown }> {
    return this.send('waitForSelector', { selector, timeout, ...options });
  }

  async waitForText(text: string, timeout = 30000, options: TabTargetOptions = {}): Promise<{ success: boolean; found: boolean }> {
    return this.send('waitForText', { text, timeout, ...options });
  }

  async wait(ms: number): Promise<{ success: boolean }> {
    return this.send('wait', { ms });
  }
}

export default FoxPilotClient;
