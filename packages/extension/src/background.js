/**
 * Fox Pilot - Background Script
 *
 * Handles communication between native messaging host and content scripts.
 * Acts as the central hub for all browser control operations.
 */

const NATIVE_HOST_NAME = 'fox_pilot';

let nativePort = null;
let isConnected = false;

/**
 * Version and WebSocket address of the native host, sent by the host when it
 * starts (hostInfo message). Null with an older native host, which does not
 * send them.
 * @type {{ version: string | null, endpoint: string | null } | null}
 */
let hostInfo = null;

/** Timer of the next connection attempt after a disconnection */
let reconnectTimer = null;
const RECONNECT_DELAY_MS = 5000;

// ============================================================================
// Agent Tab State
// ============================================================================

/**
 * Tab modes:
 * - "window": agent tabs open in a separate, unfocused window, one window per
 *   session. The window title starts with "Fox Pilot · <session>".
 * - "group": agent tabs open as background tabs in the user's current
 *   window, inside a "Fox Pilot · <session>" tab group, one group per session.
 */
const TAB_MODES = ['window', 'group'];
const DEFAULT_TAB_MODE = 'group';
const TAB_MODE_STORAGE_KEY = 'agentTabMode';
const AGENT_TITLE = 'Fox Pilot';
const AGENT_GROUP_COLOR = 'orange';

// ============================================================================
// Sessions
// ============================================================================

/**
 * Each client of the native host works in a session, sent with each message.
 * Each session has its own agent tab, created with the tab mode logic below.
 *
 * - Tab lock: a session cannot act on the tab of another connected session
 *   (error TAB_LOCKED).
 * - When the tab of a session is closed, commands fail with TAB_GONE instead
 *   of acting on another tab. navigate and newTab open a new tab.
 * - When its last client disconnects, the native host releases the session:
 *   the tab stays open and is no longer locked. Anonymous sessions are
 *   forgotten, and their agent window closes. Named sessions keep their tab
 *   and their agent window for their next client.
 */

/** Session of messages without a session (older native host) */
const DEFAULT_SESSION = 'default';
/** Prefix of anonymous session IDs, given by the native host */
const ANONYMOUS_SESSION_PREFIX = 'anonymous:';

/**
 * @typedef {object} Session
 * @property {string} id
 * @property {number | null} tabId - ID of the agent tab of the session
 * @property {boolean} tabGone - True when the agent tab was closed
 * @property {boolean} active - False when the session is released
 * @property {number | null} windowId - ID of the agent window of the session
 *   ("window" mode)
 * @property {number | null} groupId - ID of the agent tab group of the session
 *   ("group" mode)
 * @property {'window' | 'group' | null} tabMode - Mode of the last agent tab
 *   that the session created
 * @property {Promise<browser.tabs.Tab> | null} tabPromise - Pending agent tab
 *   creation, so that parallel commands share one tab
 */

/** @type {Map<string, Session>} */
const sessions = new Map();

/** Focus order of the windows (higher is more recent), to find the user's window */
const windowFocusOrder = new Map();
let windowFocusCount = 0;

// ============================================================================
// Container State
// ============================================================================

/**
 * Container option of a command (`container` param):
 * - "default": no container, the tab shares the user's cookies and logins.
 * - "temporary": a new container for the session. It is removed when the
 *   session is forgotten (released with `forget`, for example an anonymous
 *   session whose client disconnects), when the native host disconnects and
 *   at startup. A named session keeps it between its connections.
 * - any other string: the container with this name (created when missing),
 *   or a cookie store ID ("firefox-container-1").
 */
const CONTAINER_DEFAULT = 'default';
const CONTAINER_TEMPORARY = 'temporary';
const DEFAULT_COOKIE_STORE_ID = 'firefox-default';
const CONTAINER_COOKIE_STORE_PREFIX = 'firefox-container-';
const CONTAINER_COLOR = 'orange';
const CONTAINER_ICON = 'fingerprint';
const TEMPORARY_CONTAINER_NAME = 'Fox Pilot Temporary';
const TEMPORARY_CONTAINER_COLOR = 'purple';
const TEMPORARY_CONTAINERS_STORAGE_KEY = 'temporaryContainers';

/** Temporary container of each session: session ID -> Promise<cookieStoreId> */
const temporaryContainers = new Map();
/** Pending creation of named containers: name -> Promise<cookieStoreId> */
const pendingContainers = new Map();
/** Queue for the updates of the stored temporary container list */
let temporaryContainersQueue = Promise.resolve();

// ============================================================================
// Frame State
// ============================================================================

/** ID of the main (top-level) frame of a tab */
const MAIN_FRAME_ID = 0;

/**
 * Frame selected for content script commands, by tab ID. Tabs without an
 * entry use the main frame.
 * @type {Map<number, number>}
 */
const selectedFrames = new Map();

// ============================================================================
// Console State
// ============================================================================

const CONSOLE_LEVELS = ['log', 'info', 'warn', 'error', 'debug'];
const MAX_CONSOLE_MESSAGES = 1000;
const MAX_PAGE_ERRORS = 200;

/**
 * Console messages and page errors by tab ID, sent by console-hook.js. The
 * buffers survive navigation and are removed with the tab. Only session tabs
 * (the agent tab of a session, locked or not) have a buffer: the entries of
 * the user's own tabs are dropped.
 * @type {Map<number, { messages: object[], errors: object[], droppedMessages: number, droppedErrors: number }>}
 */
const consoleBuffers = new Map();

/**
 * Connect to native messaging host
 */
function connectToNativeHost() {
  try {
    nativePort = browser.runtime.connectNative(NATIVE_HOST_NAME);

    nativePort.onMessage.addListener(handleNativeMessage);

    nativePort.onDisconnect.addListener((port) => {
      const error = port.error || browser.runtime.lastError;
      console.log('[Fox Pilot] Disconnected from native host');
      if (error) {
        console.error('[Fox Pilot] Disconnect reason:', error.message || error);
      }
      isConnected = false;
      nativePort = null;
      hostInfo = null;
      releaseAllSessions();

      // The native host ended, so all its sessions ended too
      removeAllTemporaryContainers();

      // Attempt reconnection after delay
      scheduleReconnect();
    });

    isConnected = true;
    console.log('[Fox Pilot] Connected to native host');
  } catch (error) {
    console.error('[Fox Pilot] Failed to connect to native host:', error);
    scheduleReconnect();
  }
}

/**
 * Connect to the native host again after a delay
 */
function scheduleReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectToNativeHost();
  }, RECONNECT_DELAY_MS);
}

/**
 * Connect to the native host now, when it is not connected (Reconnect button
 * of the popup)
 * @returns {{ connected: boolean }}
 */
function reconnectNow() {
  if (!isConnected) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
    connectToNativeHost();
  }
  return { connected: isConnected };
}

/**
 * Handle messages from native host
 * @param {object} message
 */
async function handleNativeMessage(message) {
  // Information about the native host, sent once when it starts. It is not a
  // command, so it gets no answer.
  if (message && message.type === 'hostInfo') {
    hostInfo = parseHostInfo(message);
    return;
  }

  const { id, method, params = {}, session } = message;

  try {
    const result = await executeCommand(method, params, session);
    sendToNativeHost({ id, success: true, result });
  } catch (error) {
    sendToNativeHost({
      id,
      success: false,
      error: {
        code: error.code || 'UNKNOWN_ERROR',
        message: error.message,
      },
    });
  }
}

/**
 * Read the information that the native host sends about itself
 * @param {{ version?: unknown, endpoint?: unknown }} message
 * @returns {{ version: string | null, endpoint: string | null }}
 */
function parseHostInfo({ version, endpoint }) {
  return {
    version: typeof version === 'string' && version ? version : null,
    endpoint: typeof endpoint === 'string' && endpoint ? endpoint : null,
  };
}

/**
 * Send message to native host
 * @param {object} message
 */
function sendToNativeHost(message) {
  if (nativePort && isConnected) {
    nativePort.postMessage(message);
  }
}

/**
 * Execute a browser command
 * @param {string} method
 * @param {object} params
 * @param {string} [sessionId] - Session of the client
 * @returns {Promise<any>}
 */
async function executeCommand(method, params, sessionId) {
  const commands = {
    // Navigation
    navigate,
    back,
    forward,
    reload,
    getTabs,
    switchTab,
    newTab,
    closeTab,
    getConfig,
    releaseSession,

    // Containers
    getContainers,

    // Frames
    getFrames,
    selectFrame,

    // Console & Errors
    getConsole,
    getErrors,

    // Snapshot
    snapshot,

    // DOM Query
    query,

    // DOM Interaction
    click,
    type,
    fill,
    press,
    select,
    check,
    uncheck,
    scroll,
    hover,
    upload,

    // Attributes & Properties
    getAttribute,
    getProperty,
    getValue,

    // Data Extraction
    getHTML,
    getText,
    getUrl,
    getTitle,
    screenshot,

    // State Checks
    isVisible,
    isEnabled,
    isChecked,

    // JavaScript
    evaluate,

    // Waiting
    waitForSelector,
    waitForText,
    waitForFunction,
    waitForUrl,
    waitForLoadState,
    wait,

    // Semantic Locators
    findByRole,
    findByLabel,
    findByText,
    findByPlaceholder,

    // Batch
    batch,
  };

  const handler = commands[method];
  if (!handler && method !== 'getSecurityConfig') {
    const error = new Error(`Unknown method: ${method}`);
    error.code = 'UNKNOWN_METHOD';
    throw error;
  }

  const session = getSession(sessionId);
  if (method !== 'releaseSession') {
    session.active = true;
  }

  // Security controls (see security.js)
  const { allowedDomains, contentBoundaries, policy, ...clientParams } = params || {};
  const securityOptions = parseSecurityOptions({ allowedDomains, contentBoundaries, policy });
  const security = mergeSecuritySettings(await getStoredSecuritySettings(), securityOptions);

  if (method === 'getSecurityConfig') {
    return describeSecurity(security);
  }

  // The session always comes from the message, never from the client params
  const commandParams = { ...clientParams, session: session.id };

  // A batch gives its security options to each of its commands
  if (method === 'batch') {
    commandParams.security = getSecurityParams({ allowedDomains, contentBoundaries, policy });
  }

  await enforceSecurity(method, commandParams, security, securityOptions);

  const result = await handler(commandParams);

  if (method === 'newTab' && result && result.tabId !== undefined) {
    rememberTabSecurityOptions(result.tabId, securityOptions);
  }

  return security.contentBoundaries ? applyContentBoundaries(method, result) : result;
}

// ============================================================================
// Navigation Commands
// ============================================================================

// Navigation commands wait for the page load: `waitUntil` is "load"
// (default), "domcontentloaded", "commit" or "none".

async function navigate({ url, waitUntil, timeout, ...target }) {
  // navigate opens a new tab when the session tab was closed
  const tab = await getTargetTab(target, { recreate: true });
  return navigateAndWait(tab.id, () => browser.tabs.update(tab.id, { url }), {
    waitUntil,
    timeout,
    // A new agent tab loads about:blank first: ignore this load
    ignoreUrl: (eventUrl) => eventUrl === 'about:blank' && url !== 'about:blank',
  });
}

async function back({ waitUntil, timeout, ...target } = {}) {
  const tab = await getTargetTab(target);
  return navigateAndWait(tab.id, () => browser.tabs.goBack(tab.id), {
    waitUntil,
    timeout,
    startTimeout: HISTORY_NAVIGATION_START_TIMEOUT,
  });
}

async function forward({ waitUntil, timeout, ...target } = {}) {
  const tab = await getTargetTab(target);
  return navigateAndWait(tab.id, () => browser.tabs.goForward(tab.id), {
    waitUntil,
    timeout,
    startTimeout: HISTORY_NAVIGATION_START_TIMEOUT,
  });
}

async function reload({ waitUntil, timeout, ...target } = {}) {
  const tab = await getTargetTab(target);
  return navigateAndWait(tab.id, () => browser.tabs.reload(tab.id), { waitUntil, timeout });
}

async function getTabs({ session } = {}) {
  const current = getSession(session);
  const tabs = await browser.tabs.query({});
  return tabs.map((tab) => ({
    id: tab.id,
    url: tab.url,
    title: tab.title,
    active: tab.active,
    windowId: tab.windowId,
    cookieStoreId: tab.cookieStoreId,
    agent: tab.id === current.tabId,
    locked: isTabLocked(tab.id, current),
  }));
}

/**
 * Make a tab the agent tab of the session. The tab is not activated, so the
 * user's view does not change.
 */
async function switchTab({ tabId, session }) {
  const tab = await getTabById(tabId);
  claimTab(getSession(session), tab.id);
  dropUnownedConsoleBuffers();
  return { success: true, tabId: tab.id };
}

/**
 * Open a new tab for the agent (according to the tab mode) and make it the
 * agent tab. The tab never becomes the active tab of the user's window.
 */
async function newTab({ url, tabMode, container, session } = {}) {
  const mode = await resolveTabMode(tabMode);
  const cookieStoreId = await resolveCookieStoreId(container, session);
  const tab = await createAgentTab(getSession(session), mode, url, cookieStoreId);
  return { tabId: tab.id };
}

async function closeTab({ tabId, session } = {}) {
  const current = getSession(session);
  let id = tabId;
  if (id === undefined || id === null) {
    if (current.tabId === null) {
      const error = new Error('No agent tab to close');
      error.code = 'NO_AGENT_TAB';
      throw error;
    }
    id = current.tabId;
  } else {
    assertTabNotLocked(id, current);
  }
  // The session closes its own tab on purpose: the next command opens a new
  // tab instead of failing with TAB_GONE.
  if (id === current.tabId) {
    current.tabId = null;
  }
  await browser.tabs.remove(id);
  return { success: true };
}

/**
 * Get the agent tab configuration
 */
async function getConfig({ tabMode, session } = {}) {
  const current = getSession(session);
  return {
    tabMode: await resolveTabMode(tabMode),
    defaultTabMode: await getStoredTabMode(),
    session: current.id,
    agentTabId: current.tabId,
    agentWindowId: current.windowId,
    agentGroupId: current.groupId,
  };
}

/**
 * Release the session of the client. Its tab stays open and is no longer
 * locked. With `forget`, the session also forgets its tab, and its temporary
 * container is removed with its tabs; else the session gets its tab and its
 * temporary container back on its next command (when no other session took
 * the tab).
 * A forgotten anonymous session closes its agent window.
 */
async function releaseSession({ forget = false, session } = {}) {
  const current = getSession(session);
  if (forget) {
    forgetSession(current);
    dropUnownedConsoleBuffers();
    await removeSessionContainer(current.id);
  } else {
    current.active = false;
  }
  return { success: true };
}

// ============================================================================
// Container Commands
// ============================================================================

/**
 * List the containers. The first item is the default cookie store (no
 * container).
 */
async function getContainers() {
  const temporary = new Set(await getStoredTemporaryContainers());
  const api = browser.contextualIdentities;
  const identities = api ? await api.query({}).catch(() => []) : [];

  return [
    {
      cookieStoreId: DEFAULT_COOKIE_STORE_ID,
      name: CONTAINER_DEFAULT,
      color: null,
      icon: null,
      temporary: false,
    },
    ...identities.map((identity) => ({
      cookieStoreId: identity.cookieStoreId,
      name: identity.name,
      color: identity.color,
      icon: identity.icon,
      temporary: temporary.has(identity.cookieStoreId),
    })),
  ];
}

// ============================================================================
// Frame Commands
// ============================================================================

/**
 * List the frames of the target tab (main frame and iframes, including
 * cross-origin iframes).
 */
async function getFrames(target = {}) {
  const tab = await getTargetTab(target);
  const frames = (await browser.webNavigation.getAllFrames({ tabId: tab.id })) || [];
  const selectedFrameId = getSelectedFrameId(tab.id);

  return {
    tabId: tab.id,
    selectedFrameId,
    frames: frames
      .map((frame) => ({
        frameId: frame.frameId,
        parentFrameId: frame.parentFrameId,
        url: frame.url,
        selected: frame.frameId === selectedFrameId,
      }))
      .sort((a, b) => a.frameId - b.frameId),
  };
}

/**
 * Select the frame that content script commands use in the target tab.
 * Frame 0 is the main frame. The selection is reset when the main frame
 * navigates.
 */
async function selectFrame({ frameId = MAIN_FRAME_ID, ...target } = {}) {
  const tab = await getTargetTab(target);
  const id = validateFrameId(frameId);

  if (id === MAIN_FRAME_ID) {
    selectedFrames.delete(tab.id);
    return { success: true, tabId: tab.id, frameId: id };
  }

  const frame = await getFrame(tab.id, id);
  if (!frame) {
    throw createError('FRAME_NOT_FOUND', `Frame not found: ${id} in tab ${tab.id}`);
  }

  selectedFrames.set(tab.id, id);
  return { success: true, tabId: tab.id, frameId: id, url: frame.url };
}

// ============================================================================
// Console & Error Commands
// ============================================================================

/**
 * Get the console messages of the target tab, oldest first.
 * @param {{ level?: string | string[], clear?: boolean, tabId?: number, tabMode?: string, frameId?: number }} params
 */
async function getConsole({ level, clear = false, ...target } = {}) {
  const tab = await getTargetTab(target);
  const levels = parseConsoleLevels(level);
  const buffer = consoleBuffers.get(tab.id);
  const all = buffer ? buffer.messages : [];

  const messages = all.filter(
    (entry) =>
      (levels === null || levels.includes(entry.level)) && matchesFrame(entry, target.frameId),
  );
  const dropped = buffer ? buffer.droppedMessages : 0;

  if (clear && buffer) {
    buffer.messages = [];
    buffer.droppedMessages = 0;
  }

  return { tabId: tab.id, messages, dropped };
}

/**
 * Get the page errors (uncaught errors and unhandled promise rejections) of
 * the target tab, oldest first.
 * @param {{ clear?: boolean, tabId?: number, tabMode?: string, frameId?: number }} params
 */
async function getErrors({ clear = false, ...target } = {}) {
  const tab = await getTargetTab(target);
  const buffer = consoleBuffers.get(tab.id);
  const all = buffer ? buffer.errors : [];

  const errors = all.filter((entry) => matchesFrame(entry, target.frameId));
  const dropped = buffer ? buffer.droppedErrors : 0;

  if (clear && buffer) {
    buffer.errors = [];
    buffer.droppedErrors = 0;
  }

  return { tabId: tab.id, errors, dropped };
}

/**
 * Parse the level filter of the console command
 * @param {string | string[] | undefined} level - One level, a comma-separated list or an array
 * @returns {string[] | null} Levels, or null for all levels
 */
function parseConsoleLevels(level) {
  if (level === undefined || level === null || level === '') {
    return null;
  }
  const levels = (Array.isArray(level) ? level : String(level).split(','))
    .map((item) => String(item).trim().toLowerCase())
    .filter(Boolean);
  for (const item of levels) {
    if (!CONSOLE_LEVELS.includes(item)) {
      throw createError(
        'INVALID_LEVEL',
        `Invalid console level: ${item}. Use one of: ${CONSOLE_LEVELS.join(', ')}`,
      );
    }
  }
  return levels;
}

/**
 * Check if an entry comes from a frame (all frames when frameId is not set)
 * @param {{ frameId?: number }} entry
 * @param {number | undefined | null} frameId
 * @returns {boolean}
 */
function matchesFrame(entry, frameId) {
  return frameId === undefined || frameId === null || entry.frameId === frameId;
}

/**
 * Remove the console buffers of the tabs that no longer belong to a session
 */
function dropUnownedConsoleBuffers() {
  for (const tabId of consoleBuffers.keys()) {
    if (!isSessionTab(tabId)) {
      consoleBuffers.delete(tabId);
    }
  }
}

/**
 * Store entries sent by console-hook.js
 * @param {object[]} entries
 * @param {{ tab?: { id: number }, frameId?: number }} sender
 */
function recordConsoleEntries(entries, sender) {
  if (!sender || !sender.tab || typeof sender.tab.id !== 'number' || !Array.isArray(entries)) {
    return;
  }
  // Keep the entries of session tabs only, not the ones of the user's tabs
  if (!isSessionTab(sender.tab.id)) {
    return;
  }

  let buffer = consoleBuffers.get(sender.tab.id);
  if (!buffer) {
    buffer = { messages: [], errors: [], droppedMessages: 0, droppedErrors: 0 };
    consoleBuffers.set(sender.tab.id, buffer);
  }

  const frameId = typeof sender.frameId === 'number' ? sender.frameId : MAIN_FRAME_ID;

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const { kind, ...data } = entry;

    if (kind === 'console' && CONSOLE_LEVELS.includes(data.level)) {
      buffer.messages.push({ ...data, frameId });
      if (buffer.messages.length > MAX_CONSOLE_MESSAGES) {
        buffer.droppedMessages += buffer.messages.length - MAX_CONSOLE_MESSAGES;
        buffer.messages.splice(0, buffer.messages.length - MAX_CONSOLE_MESSAGES);
      }
    } else if (kind === 'error') {
      buffer.errors.push({ ...data, frameId });
      if (buffer.errors.length > MAX_PAGE_ERRORS) {
        buffer.droppedErrors += buffer.errors.length - MAX_PAGE_ERRORS;
        buffer.errors.splice(0, buffer.errors.length - MAX_PAGE_ERRORS);
      }
    }
  }
}

// ============================================================================
// Snapshot Command
// ============================================================================

async function snapshot(params) {
  return executeInContentScript('snapshot', params);
}

// ============================================================================
// DOM Query Command
// ============================================================================

async function query({ selector, ...target }) {
  return executeInContentScript('query', { selector }, target);
}

// ============================================================================
// DOM Interaction Commands
// ============================================================================

// Actions forward all their params (for example `force` and `timeout`);
// executeInContentScript removes the target params.

async function click(params) {
  return executeInContentScript('click', params);
}

async function type(params) {
  return executeInContentScript('type', params);
}

async function fill(params) {
  return executeInContentScript('fill', params);
}

async function press(params) {
  return executeInContentScript('press', params);
}

async function select(params) {
  return executeInContentScript('select', params);
}

async function check(params) {
  return executeInContentScript('check', params);
}

async function uncheck(params) {
  return executeInContentScript('uncheck', params);
}

async function scroll(params) {
  return executeInContentScript('scroll', params);
}

async function hover(params) {
  return executeInContentScript('hover', params);
}

async function upload({ selector, files, ...target }) {
  return executeInContentScript('upload', { selector, files }, target);
}

async function getAttribute({ selector, attribute, ...target }) {
  return executeInContentScript('getAttribute', { selector, attribute }, target);
}

async function getProperty({ selector, property, ...target }) {
  return executeInContentScript('getProperty', { selector, property }, target);
}

async function getValue({ selector, ...target }) {
  return executeInContentScript('getValue', { selector }, target);
}

// ============================================================================
// State Check Commands
// ============================================================================

async function isVisible({ selector, ...target }) {
  return executeInContentScript('isVisible', { selector }, target);
}

async function isEnabled({ selector, ...target }) {
  return executeInContentScript('isEnabled', { selector }, target);
}

async function isChecked({ selector, ...target }) {
  return executeInContentScript('isChecked', { selector }, target);
}

// ============================================================================
// Semantic Locator Commands
// ============================================================================

async function findByRole(params) {
  return executeInContentScript('findByRole', params);
}

async function findByLabel(params) {
  return executeInContentScript('findByLabel', params);
}

async function findByText(params) {
  return executeInContentScript('findByText', params);
}

async function findByPlaceholder(params) {
  return executeInContentScript('findByPlaceholder', params);
}

// ============================================================================
// Data Extraction Commands
// ============================================================================

async function getHTML({ selector, ...target } = {}) {
  return executeInContentScript('getHTML', { selector }, target);
}

async function getText({ selector, ...target } = {}) {
  return executeInContentScript('getText', { selector }, target);
}

async function getUrl(target = {}) {
  const tab = await getTargetTab(target);
  return { url: tab.url };
}

async function getTitle(target = {}) {
  const tab = await getTargetTab(target);
  return { title: tab.title };
}

async function screenshot({ fullPage = false, ...target } = {}) {
  if (fullPage) {
    // Full page screenshot requires content script
    return executeInContentScript('screenshot', { fullPage: true }, target);
  }

  const tab = await getTargetTab(target);

  // captureTab works on tabs that are not visible (background tab or
  // unfocused window), unlike captureVisibleTab.
  const dataUrl = await browser.tabs.captureTab(tab.id, { format: 'png' });

  return { dataUrl };
}

// ============================================================================
// JavaScript Execution
// ============================================================================

async function evaluate({ code, ...target }) {
  return executeInContentScript('evaluate', { code }, target);
}

// ============================================================================
// Waiting Commands
// ============================================================================

/**
 * Wait for an element: `state` is "visible" (default), "hidden", "attached"
 * or "detached"
 */
async function waitForSelector({ selector, timeout = 30000, state, ...target }) {
  return executeInContentScript('waitForSelector', { selector, timeout, state }, target);
}

async function waitForText({ text, timeout = 30000, ...target }) {
  return executeInContentScript('waitForText', { text, timeout }, target);
}

async function wait({ ms }) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return { success: true };
}

/**
 * Wait until a JavaScript condition is truthy in the page. `code` is an
 * expression, a function, or a function body with `return`.
 */
async function waitForFunction({ code, timeout = 30000, polling, ...target }) {
  return executeInContentScript('waitForFunction', { code, timeout, polling }, target);
}

/**
 * Wait until the URL of the tab matches a pattern, then until the page
 * reaches the load state of `waitUntil` (default "load").
 *
 * Patterns: a glob when it contains "*" ("**" matches any characters, "*"
 * matches any characters except "/"), a regular expression as "/source/flags",
 * else a part of the URL.
 */
async function waitForUrl({ url, timeout, waitUntil, ...target }) {
  const matches = createUrlMatcher(url);
  const mode = resolveWaitUntil(waitUntil);
  const timeoutMs = resolveTimeout(timeout);
  const deadline = Date.now() + timeoutMs;
  const tab = await getTargetTab(target);

  for (;;) {
    const current = await getTabById(tab.id);
    if (matches(current.url || '')) {
      if (mode !== 'none' && mode !== 'commit') {
        await waitForTabState(tab.id, mode, Math.max(deadline - Date.now(), 0));
      }
      return { success: true, url: current.url };
    }
    if (Date.now() >= deadline) {
      throw createError(
        'TIMEOUT',
        `Timeout ${timeoutMs}ms waiting for URL ${url} (current URL: ${current.url})`,
      );
    }
    await delay(WAIT_POLLING_INTERVAL);
  }
}

/**
 * Wait until the page of the tab reaches a load state: "load" (default),
 * "domcontentloaded" or "networkidle" (no new network resource for 500 ms
 * after the load).
 */
async function waitForLoadState({ state = 'load', timeout, ...target } = {}) {
  if (!LOAD_STATES.includes(state)) {
    throw createError(
      'INVALID_LOAD_STATE',
      `Invalid load state: ${state}. Use one of: ${LOAD_STATES.join(', ')}`,
    );
  }
  const timeoutMs = resolveTimeout(timeout);
  const deadline = Date.now() + timeoutMs;
  const tab = await getTargetTab(target);

  await waitForTabState(tab.id, state === 'networkidle' ? 'load' : state, timeoutMs);

  if (state === 'networkidle') {
    await executeInContentScript(
      'waitForNetworkIdle',
      { timeout: Math.max(deadline - Date.now(), 0) },
      { ...target, tabId: tab.id },
    );
  }

  return { success: true, state };
}

// ============================================================================
// Page Load Tracking
// ============================================================================

/** Default timeout (ms) of navigations and waits */
const DEFAULT_WAIT_TIMEOUT = 30000;
/** Time (ms) between two checks of a polling wait */
const WAIT_POLLING_INTERVAL = 100;
/** back/forward without history do nothing: stop waiting after this time (ms) */
const HISTORY_NAVIGATION_START_TIMEOUT = 2000;
/** Time (ms) to wait for a new navigation after a navigation error */
const NAVIGATION_ERROR_GRACE = 1000;
/** Time (ms) to wait for the page to go on loading after an aborted load */
const NAVIGATION_ABORT_GRACE = 5000;
/** Error of a load replaced by another one: NS_BINDING_ABORTED (0x804B0002) */
const ABORT_ERROR = /NS_BINDING_ABORTED|2152398850/;

/**
 * Check if a navigation error comes from a load that another load replaced
 * @param {string} error
 * @returns {boolean}
 */
function isAbortError(error) {
  return ABORT_ERROR.test(String(error));
}

/**
 * Check if a URL is a Firefox error page (network error, certificate error,
 * blocked page)
 * @param {string} [url]
 * @returns {boolean}
 */
function isErrorPageUrl(url) {
  return /^about:(neterror|certerror|blocked)/.test(url || '');
}

const WAIT_UNTIL_VALUES = ['load', 'domcontentloaded', 'commit', 'none'];
const LOAD_STATES = ['load', 'domcontentloaded', 'networkidle'];

/** Order of the load states of a page */
const LOAD_STATE_RANK = {
  loading: 0,
  commit: 1,
  domcontentloaded: 2,
  load: 3,
};

/** Load state of the top frame of each tab, from webNavigation events */
const tabLoadStates = new Map();

/** Functions called with (type, details) for each top frame navigation event */
const navigationListeners = new Set();

/**
 * Record a navigation event of a top frame and notify the waiting commands
 * @param {'loading' | 'commit' | 'domcontentloaded' | 'load' | 'error' | 'samedocument'} type
 * @param {{ tabId: number, frameId: number, url?: string, error?: string }} details
 */
function handleNavigationEvent(type, details) {
  if (details.frameId !== 0) {
    return;
  }

  if (type in LOAD_STATE_RANK) {
    tabLoadStates.set(details.tabId, type);
  }

  // Copy the listeners: a listener can remove itself.
  // oxlint-disable-next-line unicorn/no-useless-spread
  for (const listener of [...navigationListeners]) {
    listener(type, details);
  }
}

/**
 * Check the waitUntil value of a navigation
 * @param {string} [value]
 * @returns {'load' | 'domcontentloaded' | 'commit' | 'none'}
 */
function resolveWaitUntil(value) {
  if (value === undefined || value === null) {
    return 'load';
  }
  if (!WAIT_UNTIL_VALUES.includes(value)) {
    throw createError(
      'INVALID_WAIT_UNTIL',
      `Invalid waitUntil: ${value}. Use one of: ${WAIT_UNTIL_VALUES.join(', ')}`,
    );
  }
  return value;
}

/**
 * Timeout in ms, with the default for a missing or invalid value
 * @param {unknown} value
 * @returns {number}
 */
function resolveTimeout(value) {
  const timeout = Number(value);
  return value !== undefined && value !== null && Number.isFinite(timeout) && timeout >= 0
    ? timeout
    : DEFAULT_WAIT_TIMEOUT;
}

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Create a function that tests a URL against a pattern (glob, "/regex/flags"
 * or part of the URL)
 * @param {string} pattern
 * @returns {(url: string) => boolean}
 */
function createUrlMatcher(pattern) {
  if (typeof pattern !== 'string' || pattern === '') {
    throw createError('INVALID_URL_PATTERN', 'The URL pattern must be a non-empty string');
  }

  const regexMatch = /^\/(.+)\/([a-z]*)$/.exec(pattern);
  if (regexMatch) {
    let regex;
    try {
      regex = new RegExp(regexMatch[1], regexMatch[2]);
    } catch {
      throw createError('INVALID_URL_PATTERN', `Invalid regular expression: ${pattern}`);
    }
    return (url) => regex.test(url);
  }

  if (pattern.includes('*')) {
    const source = pattern
      .split(/(\*\*|\*)/)
      .map((part) => {
        if (part === '**') {
          return '.*';
        }
        if (part === '*') {
          return '[^/]*';
        }
        return part.replaceAll(/[.+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('');
    const regex = new RegExp(`^${source}$`);
    return (url) => regex.test(url);
  }

  return (url) => url.includes(pattern);
}

/**
 * Check if the page of a tab reached a load state
 * @param {number} tabId
 * @param {'commit' | 'domcontentloaded' | 'load'} state
 * @returns {Promise<boolean>}
 */
async function isTabStateReached(tabId, state) {
  const tracked = tabLoadStates.get(tabId);
  if (tracked !== undefined && LOAD_STATE_RANK[tracked] >= LOAD_STATE_RANK[state]) {
    return true;
  }
  const tab = await getTabById(tabId);
  return tab.status === 'complete';
}

/**
 * Wait until the page of a tab reaches a load state
 * @param {number} tabId
 * @param {'commit' | 'domcontentloaded' | 'load'} state
 * @param {number} timeoutMs
 * @returns {Promise<void>}
 */
async function waitForTabState(tabId, state, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!(await isTabStateReached(tabId, state))) {
    if (Date.now() >= deadline) {
      throw createError('TIMEOUT', `Timeout ${timeoutMs}ms waiting for load state "${state}"`);
    }
    await delay(WAIT_POLLING_INTERVAL);
  }
}

/**
 * Start a navigation and wait until the top frame of the tab reaches the
 * load state of `waitUntil`. The listeners are set before the navigation
 * starts, so that no event is lost.
 *
 * @param {number} tabId
 * @param {() => Promise<unknown>} trigger - Starts the navigation
 * @param {object} options
 * @param {string} [options.waitUntil] - "load", "domcontentloaded", "commit" or "none"
 * @param {number} [options.timeout] - Timeout in ms (default 30000)
 * @param {number} [options.startTimeout] - Stop waiting (navigated: false)
 *   when no navigation starts within this time
 * @param {(url: string) => boolean} [options.ignoreUrl] - Ignore the events of these URLs
 * @returns {Promise<{ success: true, tabId: number, url?: string, title?: string, navigated?: false }>}
 */
async function navigateAndWait(
  tabId,
  trigger,
  { waitUntil, timeout, startTimeout, ignoreUrl = () => false } = {},
) {
  const mode = resolveWaitUntil(waitUntil);
  const timeoutMs = resolveTimeout(timeout);

  const result = async (extra = {}) => {
    const tab = await getTabById(tabId);
    return { success: true, tabId, url: tab.url, title: tab.title, ...extra };
  };

  if (mode === 'none') {
    await trigger();
    return result();
  }

  const target = LOAD_STATE_RANK[mode];
  let finish = () => null;

  const done = new Promise((resolve, reject) => {
    let started = false;
    /** URL of the current navigation (from its "loading" event) */
    let navigationUrl = null;
    /** Error of the current navigation, and its URL */
    let navigationError = null;
    let failedUrl = null;
    /** The current navigation was aborted (it can go on, for example after a process switch) */
    let aborted = false;
    let errorTimer = null;

    const timer = setTimeout(() => {
      finish(createError('TIMEOUT', `Timeout ${timeoutMs}ms waiting for "${mode}"`));
    }, timeoutMs);

    const startTimer = startTimeout
      ? setTimeout(() => {
          if (!started) {
            finish(null, { navigated: false });
          }
        }, startTimeout)
      : null;

    const reached = () => {
      if (navigationError) {
        finish(createError('NAVIGATION_FAILED', `Navigation failed: ${navigationError}`));
      } else {
        finish(null, {});
      }
    };

    const clearAbort = () => {
      if (aborted) {
        aborted = false;
        clearTimeout(errorTimer);
      }
    };

    const onNavigation = (type, details) => {
      if (details.tabId !== tabId) {
        return;
      }
      if (details.url && ignoreUrl(details.url)) {
        return;
      }

      if (type === 'error') {
        // Ignore the errors of an earlier navigation (for example the
        // about:blank load of a new tab)
        if (!started || (navigationUrl !== null && details.url && details.url !== navigationUrl)) {
          return;
        }
        const error = details.error || 'unknown error';
        clearTimeout(errorTimer);
        if (isAbortError(error)) {
          // A newer navigation or a process switch replaces this load: fail
          // only when the page does not go on loading
          aborted = true;
          errorTimer = setTimeout(() => {
            finish(createError('NAVIGATION_FAILED', `Navigation failed: ${error}`));
          }, NAVIGATION_ABORT_GRACE);
          return;
        }
        navigationError = error;
        failedUrl = details.url || navigationUrl;
        errorTimer = setTimeout(reached, NAVIGATION_ERROR_GRACE);
        return;
      }

      if (type === 'samedocument') {
        // Hash or history.pushState navigation: no page load
        if (!started) {
          finish(null, {});
        }
        return;
      }

      if (type === 'loading') {
        started = true;
        navigationUrl = details.url || null;
        clearAbort();
        if (navigationError && details.url !== failedUrl && !isErrorPageUrl(details.url)) {
          // A new navigation replaces the failed one. The commit of the error
          // page of the failed navigation does not clear the error.
          navigationError = null;
          failedUrl = null;
          clearTimeout(errorTimer);
        }
      }
      if (type === 'commit') {
        started = true;
      }
      if (type in LOAD_STATE_RANK && type !== 'loading') {
        clearAbort();
      }

      if (started && LOAD_STATE_RANK[type] >= target) {
        reached();
      }
    };

    const onUpdated = (updatedTabId, changeInfo, tab) => {
      if (updatedTabId !== tabId) {
        return;
      }
      const url = changeInfo.url || (tab && tab.url);
      if (url && ignoreUrl(url)) {
        return;
      }

      if (changeInfo.status === 'loading' || changeInfo.url) {
        started = true;
      }
      if (started && changeInfo.status === 'complete') {
        reached();
      }
    };

    finish = (error, value) => {
      clearTimeout(timer);
      clearTimeout(startTimer);
      clearTimeout(errorTimer);
      navigationListeners.delete(onNavigation);
      browser.tabs.onUpdated.removeListener(onUpdated);
      if (error) {
        reject(error);
      } else {
        resolve(value);
      }
    };

    navigationListeners.add(onNavigation);
    browser.tabs.onUpdated.addListener(onUpdated);
  });

  try {
    await trigger();
  } catch (error) {
    finish(error);
  }

  return result(await done);
}

// ============================================================================
// Batch Command
// ============================================================================

/** Target params of a batch that apply to each of its commands */
const BATCH_TARGET_PARAMS = ['tabId', 'tabMode', 'container', 'frameId'];

/**
 * Run several commands in sequence, in one round trip.
 *
 * Each command runs in the session of the batch, with the same session and
 * tab targeting logic as a command sent alone (agent tab, TAB_LOCKED,
 * TAB_GONE). The target params of the batch (`tabId`, `tabMode`,
 * `container`, `frameId`) apply to each command that does not set its own.
 * The security options of the batch (`allowedDomains`, `contentBoundaries`,
 * `policy`) apply to each command, and the security checks run for each
 * command.
 * A command fails when it throws, or when it returns an `error` (the content
 * script reports errors this way).
 *
 * @param {object} params
 * @param {Array<{ method: string, params?: object }>} params.commands
 * @param {boolean} [params.stopOnError] Skip the commands after the first failure (default: false)
 * @param {number} [params.tabId]
 * @param {string} [params.tabMode]
 * @param {string} [params.container]
 * @param {number} [params.frameId]
 * @param {string} [params.session] - Session of the client (set by executeCommand)
 * @param {object} [params.security] - Security options of the batch (set by executeCommand)
 * @returns {Promise<{ success: boolean, results: Array<object> }>}
 */
async function batch({ commands, stopOnError = false, session, security = {}, ...target } = {}) {
  if (!Array.isArray(commands)) {
    throw createError('INVALID_PARAMS', 'batch requires a "commands" array');
  }

  const defaults = {};
  for (const key of BATCH_TARGET_PARAMS) {
    if (target[key] !== undefined && target[key] !== null) {
      defaults[key] = target[key];
    }
  }

  const results = [];
  let success = true;

  for (let index = 0; index < commands.length; index++) {
    const command = commands[index];
    const method = command && command.method;

    if (stopOnError && !success) {
      results.push({ index, method, success: false, skipped: true });
      continue;
    }

    let entry;
    try {
      if (typeof method !== 'string' || method === '') {
        throw createError('INVALID_PARAMS', `Command ${index} has no method`);
      }
      if (method === 'batch') {
        throw createError('INVALID_PARAMS', 'A batch cannot contain a batch');
      }
      // The session of the batch, never a session from the command params.
      // The security options of the batch apply to each command.
      const params = { ...defaults, ...command.params, ...security };
      const result = await executeCommand(method, params, session);
      const resultError = getResultError(result);
      entry = resultError
        ? { index, method, success: false, error: resultError }
        : { index, method, success: true, result };
    } catch (error) {
      entry = {
        index,
        method,
        success: false,
        error: { code: error.code || 'UNKNOWN_ERROR', message: error.message },
      };
    }

    if (!entry.success) {
      success = false;
    }
    results.push(entry);
  }

  return { success, results };
}

/**
 * Get the error that a command returned in its result, if any
 * @param {any} result
 * @returns {{ code: string, message: string } | null}
 */
function getResultError(result) {
  if (!result || typeof result !== 'object' || !result.error) {
    return null;
  }
  const { error } = result;
  if (typeof error === 'string') {
    return { code: 'COMMAND_ERROR', message: error };
  }
  return {
    code: error.code || 'COMMAND_ERROR',
    message: error.message || 'Unknown error',
  };
}

// ============================================================================
// Utilities
// ============================================================================

/**
 * Create an error with a code
 * @param {string} code
 * @param {string} message
 * @returns {Error}
 */
function createError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

/**
 * Get the default tab mode from the extension storage
 * @returns {Promise<'window' | 'group'>}
 */
async function getStoredTabMode() {
  try {
    const stored = await browser.storage.local.get(TAB_MODE_STORAGE_KEY);
    const mode = stored[TAB_MODE_STORAGE_KEY];
    return TAB_MODES.includes(mode) ? mode : DEFAULT_TAB_MODE;
  } catch {
    return DEFAULT_TAB_MODE;
  }
}

/**
 * Resolve the tab mode: the mode sent with the command wins over the stored
 * default.
 * @param {string} [mode]
 * @returns {Promise<'window' | 'group'>}
 */
async function resolveTabMode(mode) {
  if (mode === undefined || mode === null) {
    return getStoredTabMode();
  }
  if (!TAB_MODES.includes(mode)) {
    throw createError(
      'INVALID_TAB_MODE',
      `Invalid tab mode: ${mode}. Use one of: ${TAB_MODES.join(', ')}`,
    );
  }
  return mode;
}

// ============================================================================
// Containers
// ============================================================================

/**
 * Get the contextual identities API, or fail when containers are not
 * available.
 */
function getContextualIdentities() {
  const api = browser.contextualIdentities;
  if (!api) {
    throw createError('CONTAINERS_UNAVAILABLE', 'Containers are not available in this browser');
  }
  return api;
}

/**
 * Get the cookie store ID for the container option of a command. Create the
 * container when necessary.
 * @param {string} [container]
 * @param {string} [sessionId]
 * @returns {Promise<string | undefined>} undefined when no container is asked
 */
async function resolveCookieStoreId(container, sessionId) {
  if (container === undefined || container === null) {
    return;
  }
  if (typeof container !== 'string' || container.trim() === '') {
    throw createError('INVALID_CONTAINER', `Invalid container: ${String(container)}`);
  }

  const name = container.trim();
  if (name === CONTAINER_DEFAULT || name === DEFAULT_COOKIE_STORE_ID) {
    return DEFAULT_COOKIE_STORE_ID;
  }
  if (name === CONTAINER_TEMPORARY) {
    return getTemporaryContainer(sessionId);
  }
  if (name.startsWith(CONTAINER_COOKIE_STORE_PREFIX)) {
    return getContainerById(name);
  }
  return getNamedContainer(name);
}

/**
 * Get a container by its cookie store ID
 * @param {string} cookieStoreId
 * @returns {Promise<string>}
 */
async function getContainerById(cookieStoreId) {
  const api = getContextualIdentities();
  try {
    const identity = await api.get(cookieStoreId);
    return identity.cookieStoreId;
  } catch {
    throw createError('CONTAINER_NOT_FOUND', `Container not found: ${cookieStoreId}`);
  }
}

/**
 * Get the container with a name. Create it when it does not exist.
 * @param {string} name
 * @returns {Promise<string>}
 */
function getNamedContainer(name) {
  const pending = pendingContainers.get(name);
  if (pending) {
    return pending;
  }

  const promise = (async () => {
    const api = getContextualIdentities();
    const [existing] = await api.query({ name });
    if (existing) {
      return existing.cookieStoreId;
    }
    const identity = await api.create({ name, color: CONTAINER_COLOR, icon: CONTAINER_ICON });
    return identity.cookieStoreId;
  })();

  pendingContainers.set(name, promise);
  const forget = () => pendingContainers.delete(name);
  promise.then(forget, forget);
  return promise;
}

/**
 * Get the temporary container of a session. Create it on first use.
 * @param {string} [sessionId]
 * @returns {Promise<string>}
 */
function getTemporaryContainer(sessionId) {
  const key = sessionId || DEFAULT_SESSION;
  const existing = temporaryContainers.get(key);
  if (existing) {
    return existing;
  }

  const promise = (async () => {
    const api = getContextualIdentities();
    const label = key.startsWith(ANONYMOUS_SESSION_PREFIX)
      ? key.slice(ANONYMOUS_SESSION_PREFIX.length, ANONYMOUS_SESSION_PREFIX.length + 8)
      : key;
    const identity = await api.create({
      name: `${TEMPORARY_CONTAINER_NAME} ${label}`,
      color: TEMPORARY_CONTAINER_COLOR,
      icon: CONTAINER_ICON,
    });
    await updateStoredTemporaryContainers((list) => [...list, identity.cookieStoreId]);
    return identity.cookieStoreId;
  })();

  temporaryContainers.set(key, promise);
  promise.catch(() => {
    if (temporaryContainers.get(key) === promise) {
      temporaryContainers.delete(key);
    }
  });
  return promise;
}

/**
 * Get the cookie store IDs of the temporary containers that still exist
 * @returns {Promise<string[]>}
 */
async function getStoredTemporaryContainers() {
  try {
    const stored = await browser.storage.local.get(TEMPORARY_CONTAINERS_STORAGE_KEY);
    const list = stored[TEMPORARY_CONTAINERS_STORAGE_KEY];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Update the stored list of temporary containers. The list is kept in the
 * storage, so that containers left by a crash are removed at startup.
 * @param {(list: string[]) => string[]} update
 * @returns {Promise<void>}
 */
function updateStoredTemporaryContainers(update) {
  temporaryContainersQueue = temporaryContainersQueue.then(async () => {
    try {
      const list = await getStoredTemporaryContainers();
      await browser.storage.local.set({ [TEMPORARY_CONTAINERS_STORAGE_KEY]: update(list) });
    } catch (error) {
      console.warn('[Fox Pilot] Failed to store the temporary containers:', error);
    }
  });
  return temporaryContainersQueue;
}

/**
 * Remove the temporary container of a session, with its tabs
 * @param {string} sessionId
 * @returns {Promise<string | null>} cookie store ID of the removed container
 */
async function removeSessionContainer(sessionId) {
  const pending = temporaryContainers.get(sessionId);
  if (!pending) {
    return null;
  }

  temporaryContainers.delete(sessionId);
  const cookieStoreId = await pending.catch(() => null);
  if (cookieStoreId) {
    await removeTemporaryContainer(cookieStoreId);
  }
  return cookieStoreId;
}

/**
 * Close the tabs of a temporary container and remove it. The sessions whose
 * agent tab is in the container lose their tab on purpose: their next command
 * opens a new tab instead of failing with TAB_GONE.
 * @param {string} cookieStoreId
 * @returns {Promise<void>}
 */
async function removeTemporaryContainer(cookieStoreId) {
  const api = browser.contextualIdentities;
  if (api) {
    try {
      const tabs = await browser.tabs.query({ cookieStoreId });
      const tabIds = new Set(tabs.map((tab) => tab.id));
      for (const session of sessions.values()) {
        if (tabIds.has(session.tabId)) {
          session.tabId = null;
          session.tabGone = false;
        }
      }
      if (tabs.length > 0) {
        await browser.tabs.remove(tabs.map((tab) => tab.id));
      }
    } catch (error) {
      console.warn('[Fox Pilot] Failed to close the tabs of a temporary container:', error);
    }

    try {
      await api.remove(cookieStoreId);
    } catch {
      // The container does not exist anymore
    }
  }

  await updateStoredTemporaryContainers((list) => list.filter((id) => id !== cookieStoreId));
}

/**
 * Remove all temporary containers: the ones of the current sessions and the
 * ones left by an earlier run.
 * @returns {Promise<void>}
 */
async function removeAllTemporaryContainers() {
  const pending = [...temporaryContainers.values()];
  temporaryContainers.clear();

  const ids = new Set(await getStoredTemporaryContainers());
  for (const id of await Promise.all(pending.map((promise) => promise.catch(() => null)))) {
    if (id) {
      ids.add(id);
    }
  }

  await Promise.all([...ids].map((id) => removeTemporaryContainer(id)));
}

/**
 * Check a frame ID sent with a command
 * @param {unknown} frameId
 * @returns {number}
 */
function validateFrameId(frameId) {
  if (!Number.isInteger(frameId) || frameId < 0) {
    throw createError('INVALID_FRAME_ID', `Invalid frame ID: ${frameId}`);
  }
  return frameId;
}

/**
 * Get the selected frame of a tab (default: the main frame)
 * @param {number} tabId
 * @returns {number}
 */
function getSelectedFrameId(tabId) {
  return selectedFrames.has(tabId) ? selectedFrames.get(tabId) : MAIN_FRAME_ID;
}

/**
 * Get a frame of a tab, or null when it does not exist
 * @param {number} tabId
 * @param {number} frameId
 * @returns {Promise<object | null>}
 */
async function getFrame(tabId, frameId) {
  try {
    return (await browser.webNavigation.getFrame({ tabId, frameId })) || null;
  } catch {
    return null;
  }
}

/**
 * Get a tab by its ID
 * @param {number} tabId
 * @returns {Promise<browser.tabs.Tab>}
 */
async function getTabById(tabId) {
  try {
    return await browser.tabs.get(tabId);
  } catch {
    throw createError('TAB_NOT_FOUND', `Tab not found: ${tabId}`);
  }
}

/**
 * Get a session, create it when it does not exist
 * @param {string} [sessionId]
 * @returns {Session}
 */
function getSession(sessionId) {
  const id = sessionId || DEFAULT_SESSION;
  let session = sessions.get(id);
  if (!session) {
    session = {
      id,
      tabId: null,
      tabGone: false,
      active: true,
      windowId: null,
      groupId: null,
      tabMode: null,
      tabPromise: null,
    };
    sessions.set(id, session);
  }
  return session;
}

/**
 * Check if a session is anonymous (no name given by the client)
 * @param {Session} session
 * @returns {boolean}
 */
function isAnonymousSession(session) {
  return session.id.startsWith(ANONYMOUS_SESSION_PREFIX);
}

/**
 * Get the title of the agent window and the agent tab group of a session:
 * "Fox Pilot · <session>". An anonymous session shows the start of its ID.
 * @param {Session} session
 * @returns {string}
 */
function getAgentTitle(session) {
  return `${AGENT_TITLE} · ${getSessionName(session)}`;
}

/**
 * Get the name of a session for the user. An anonymous session shows the
 * start of its ID.
 * @param {Session} session
 * @returns {string}
 */
function getSessionName(session) {
  return isAnonymousSession(session)
    ? `anonymous ${session.id.slice(ANONYMOUS_SESSION_PREFIX.length, ANONYMOUS_SESSION_PREFIX.length + 6)}`
    : session.id;
}

/**
 * Forget a session. Close the agent window of an anonymous session: no
 * client can get it back. A named session keeps its window open.
 * @param {Session} session
 */
function forgetSession(session) {
  sessions.delete(session.id);
  if (isAnonymousSession(session) && session.windowId !== null) {
    browser.windows.remove(session.windowId).catch((error) => {
      console.warn('[Fox Pilot] Cannot close the agent window:', error);
    });
  }
}

/**
 * Get the session that owns a tab
 * @param {number} tabId
 * @returns {Session | null}
 */
function findTabOwner(tabId) {
  for (const session of sessions.values()) {
    if (session.tabId === tabId) {
      return session;
    }
  }
  return null;
}

/**
 * Check if a tab belongs to a session: the agent tab of a session, active
 * (locked for other sessions) or released
 * @param {number} tabId
 * @returns {boolean}
 */
function isSessionTab(tabId) {
  return findTabOwner(tabId) !== null;
}

/**
 * Check if a tab is the agent tab of another active session
 * @param {number} tabId
 * @param {Session} session
 * @returns {boolean}
 */
function isTabLocked(tabId, session) {
  const owner = findTabOwner(tabId);
  return owner !== null && owner !== session && owner.active;
}

/**
 * Throw TAB_LOCKED when a tab is the agent tab of another active session
 * @param {number} tabId
 * @param {Session} session
 */
function assertTabNotLocked(tabId, session) {
  if (isTabLocked(tabId, session)) {
    throw createError('TAB_LOCKED', `Tab ${tabId} is used by another session`);
  }
}

/**
 * Make a tab the agent tab of a session. A released session that owned the
 * tab loses it.
 * @param {Session} session
 * @param {number} tabId
 */
function claimTab(session, tabId) {
  assertTabNotLocked(tabId, session);
  const owner = findTabOwner(tabId);
  if (owner && owner !== session) {
    owner.tabId = null;
    owner.tabGone = true;
  }
  session.tabId = tabId;
  session.tabGone = false;
}

/**
 * Release all sessions, for example when the native host disconnects. Forget
 * anonymous sessions.
 */
function releaseAllSessions() {
  for (const session of sessions.values()) {
    if (isAnonymousSession(session)) {
      forgetSession(session);
    } else {
      session.active = false;
    }
  }
  dropUnownedConsoleBuffers();
}

/**
 * Get the tab that a command targets: the tab given with `tabId`, else the
 * agent tab of the session (created when necessary).
 * @param {{ tabId?: number, tabMode?: string, session?: string }} [target]
 * @param {{ recreate?: boolean }} [options] - recreate: open a new tab when
 *   the session tab was closed, instead of failing with TAB_GONE
 * @returns {Promise<browser.tabs.Tab>}
 */
async function getTargetTab(
  { tabId, tabMode, container, session } = {},
  { recreate = false } = {},
) {
  const current = getSession(session);
  if (tabId !== undefined && tabId !== null) {
    const tab = await getTabById(tabId);
    assertTabNotLocked(tab.id, current);
    return tab;
  }
  return getAgentTab(current, tabMode, recreate, container);
}

/**
 * Get the agent tab of a session. Create it when the session has no tab yet,
 * or when its tab is not in the container that the command asks for.
 * @param {Session} session
 * @param {string} [tabMode]
 * @param {boolean} [recreate] - Create a new tab when the tab was closed
 * @param {string} [container]
 * @returns {Promise<browser.tabs.Tab>}
 */
async function getAgentTab(session, tabMode, recreate = false, container) {
  if (session.tabPromise) {
    return session.tabPromise;
  }

  const cookieStoreId =
    container === undefined || container === null
      ? undefined
      : await resolveCookieStoreId(container, session.id);

  if (session.tabPromise) {
    return session.tabPromise;
  }

  if (session.tabId !== null) {
    try {
      const tab = await browser.tabs.get(session.tabId);
      if (cookieStoreId === undefined || tab.cookieStoreId === cookieStoreId) {
        return tab;
      }
    } catch {
      session.tabId = null;
      session.tabGone = true;
    }
  }

  if (session.tabGone && !recreate) {
    throw createError(
      'TAB_GONE',
      'The tab of this session was closed. Use navigate or newTab to open a new tab',
    );
  }

  session.tabPromise = (async () => {
    const mode = await resolveTabMode(tabMode);
    return createAgentTab(session, mode, undefined, cookieStoreId);
  })();

  try {
    return await session.tabPromise;
  } finally {
    session.tabPromise = null;
  }
}

/**
 * Create a tab for the agent according to the mode, and make it the agent tab
 * of the session.
 * @param {Session} session
 * @param {'window' | 'group'} mode
 * @param {string} [url]
 * @param {string} [cookieStoreId] container of the tab
 * @returns {Promise<browser.tabs.Tab>}
 */
async function createAgentTab(session, mode, url, cookieStoreId) {
  const tabUrl = url || 'about:blank';
  const tab =
    mode === 'group'
      ? await createTabInAgentGroup(session, tabUrl, cookieStoreId)
      : await createTabInAgentWindow(session, tabUrl, cookieStoreId);
  session.tabId = tab.id;
  session.tabGone = false;
  session.tabMode = mode;

  return tab;
}

/**
 * Mode "window": open the tab in the agent window of the session. Create the
 * window (unfocused) when it does not exist.
 * @param {Session} session
 * @param {string} url
 * @param {string} [cookieStoreId]
 * @returns {Promise<browser.tabs.Tab>}
 */
async function createTabInAgentWindow(session, url, cookieStoreId) {
  if (session.windowId !== null) {
    try {
      await browser.windows.get(session.windowId);
      // The agent window is not focused, so the active tab of this window
      // is not visible to the user. An active tab keeps normal rendering and
      // timers, which helps page scripts and screenshots.
      return await browser.tabs.create(
        withCookieStoreId({ windowId: session.windowId, url, active: true }, cookieStoreId),
      );
    } catch {
      session.windowId = null;
    }
  }

  const agentWindow = await createUnfocusedWindow(url, cookieStoreId);
  session.windowId = agentWindow.id;
  await setAgentWindowTitle(session);

  const tab = agentWindow.tabs && agentWindow.tabs[0];
  if (tab) {
    return tab;
  }
  const [firstTab] = await browser.tabs.query({ windowId: agentWindow.id });
  return firstTab;
}

/**
 * Show the session in the title of its agent window: "Fox Pilot · <session> — <page>"
 * @param {Session} session
 * @returns {Promise<void>}
 */
async function setAgentWindowTitle(session) {
  try {
    await browser.windows.update(session.windowId, {
      titlePreface: `${getAgentTitle(session)} — `,
    });
  } catch (error) {
    console.warn('[Fox Pilot] Cannot set the title of the agent window:', error);
  }
}

/**
 * Create a window without focus. If the browser refuses `focused: false`,
 * create the window and give the focus back to the previous window.
 * @param {string} url
 * @param {string} [cookieStoreId]
 * @returns {Promise<browser.windows.Window>}
 */
async function createUnfocusedWindow(url, cookieStoreId) {
  const previous = await browser.windows.getLastFocused().catch(() => null);

  let agentWindow;
  try {
    agentWindow = await browser.windows.create(
      withCookieStoreId({ url, focused: false }, cookieStoreId),
    );
  } catch (error) {
    console.warn('[Fox Pilot] Cannot create an unfocused window:', error);
    agentWindow = await browser.windows.create(withCookieStoreId({ url }, cookieStoreId));
  }

  // Some systems (macOS) can focus the new window anyway: give the focus back
  // to the window of the user when it had the focus. When Firefox was not the
  // active application, do nothing: focusing a window would bring Firefox to
  // the front.
  if (previous && previous.id !== undefined && previous.focused && previous.id !== agentWindow.id) {
    await browser.windows.update(previous.id, { focused: true }).catch(() => null);
  }
  return agentWindow;
}

/**
 * Check if a window holds the agent tabs of a session in "window" mode
 * @param {number} windowId
 * @returns {boolean}
 */
function isAgentWindow(windowId) {
  for (const session of sessions.values()) {
    if (session.windowId === windowId) {
      return true;
    }
  }
  return false;
}

/**
 * Find the window of the user for a "group" mode tab: the last focused normal
 * window that is not an agent window.
 * @returns {Promise<browser.windows.Window | null>}
 */
async function findUserWindow() {
  const isUserWindow = (win) =>
    win && win.id !== undefined && (!win.type || win.type === 'normal') && !isAgentWindow(win.id);

  const lastFocused = await browser.windows
    .getLastFocused({ windowTypes: ['normal'] })
    .catch(() => null);
  if (isUserWindow(lastFocused)) {
    return lastFocused;
  }

  // The last focused window is an agent window: use the user window that had
  // the focus most recently
  const windows = await browser.windows.getAll({ windowTypes: ['normal'] }).catch(() => []);
  const candidates = windows.filter(isUserWindow);
  candidates.sort((a, b) => (windowFocusOrder.get(b.id) || 0) - (windowFocusOrder.get(a.id) || 0));
  return candidates[0] || null;
}

/**
 * Mode "group": open a background tab in the user's current window and put it
 * in the "Fox Pilot · <session>" tab group of the session.
 * @param {Session} session
 * @param {string} url
 * @param {string} [cookieStoreId]
 * @returns {Promise<browser.tabs.Tab>}
 */
async function createTabInAgentGroup(session, url, cookieStoreId) {
  const userWindow = await findUserWindow();

  let tab;
  if (userWindow) {
    tab = await browser.tabs.create(
      withCookieStoreId({ url, active: false, windowId: userWindow.id }, cookieStoreId),
    );
  } else {
    // No window of the user: open the tab in a new window, without focus
    const newWindow = await createUnfocusedWindow(url, cookieStoreId);
    tab =
      (newWindow.tabs && newWindow.tabs[0]) ||
      (await browser.tabs.query({ windowId: newWindow.id }))[0];
  }

  await addTabToAgentGroup(session, tab);
  return tab;
}

/**
 * Add the container to the properties of a new tab or window
 * @param {object} properties
 * @param {string} [cookieStoreId]
 * @returns {object}
 */
function withCookieStoreId(properties, cookieStoreId) {
  return cookieStoreId === undefined ? properties : { ...properties, cookieStoreId };
}

/**
 * Put a tab in the "Fox Pilot · <session>" tab group of its window. Do nothing
 * when the tab group API is not available.
 * @param {Session} session
 * @param {browser.tabs.Tab} tab
 * @returns {Promise<void>}
 */
async function addTabToAgentGroup(session, tab) {
  if (typeof browser.tabs.group !== 'function') {
    console.warn('[Fox Pilot] Tab groups are not available, the agent tab is not grouped');
    return;
  }

  try {
    const groupId = await findAgentGroup(session, tab.windowId);
    const options =
      groupId === null
        ? { tabIds: [tab.id], createProperties: { windowId: tab.windowId } }
        : { tabIds: [tab.id], groupId };

    session.groupId = await browser.tabs.group(options);

    if (groupId === null && browser.tabGroups && typeof browser.tabGroups.update === 'function') {
      await browser.tabGroups.update(session.groupId, {
        title: getAgentTitle(session),
        color: AGENT_GROUP_COLOR,
      });
    }
  } catch (error) {
    console.warn('[Fox Pilot] Failed to group the agent tab:', error);
  }
}

/**
 * Find the "Fox Pilot · <session>" tab group of a session in a window
 * @param {Session} session
 * @param {number} windowId
 * @returns {Promise<number | null>}
 */
async function findAgentGroup(session, windowId) {
  const tabGroups = browser.tabGroups;
  if (!tabGroups) {
    return null;
  }

  if (session.groupId !== null && typeof tabGroups.get === 'function') {
    try {
      const group = await tabGroups.get(session.groupId);
      if (group.windowId === windowId) {
        return group.id;
      }
    } catch {
      session.groupId = null;
    }
  }

  if (typeof tabGroups.query === 'function') {
    try {
      const groups = await tabGroups.query({ windowId, title: getAgentTitle(session) });
      if (groups.length > 0) {
        return groups[0].id;
      }
    } catch {
      // Ignore, a new group is created
    }
  }

  return null;
}

/**
/**
 * Next ref number of each tab. Ref numbers continue from one page load to
 * the next, so that the content script can detect refs of a previous page
 * load (STALE_REF).
 */
const nextRefNumbers = new Map();

/** Errors of sendMessage when the page unloads while the action runs */
const PAGE_UNLOAD_ERRORS = /Message manager disconnected|went out of scope/i;

/**
 * Execute a command in the content script of a frame of the target tab: the
 * frame given with `frameId`, else the selected frame, else the main frame.
 * The message always goes to one frame, because the content script runs in
 * all frames.
 * @param {string} action
 * @param {object} params
 * @param {{ tabId?: number, tabMode?: string, container?: string, session?: string, frameId?: number }} [target]
 * @returns {Promise<any>}
 */
async function executeInContentScript(action, params = {}, target = params) {
  const tab = await getTargetTab(target);
  const frameId =
    target.frameId === undefined || target.frameId === null
      ? getSelectedFrameId(tab.id)
      : validateFrameId(target.frameId);
  const { tabId, tabMode, container, session, frameId: _frameId, ...actionParams } = params;
  const message = { action, params: actionParams, refBase: nextRefNumbers.get(tab.id) || 1 };
  const options = { frameId };

  let response;
  try {
    response = await browser.tabs.sendMessage(tab.id, message, options);
  } catch (error) {
    if (PAGE_UNLOAD_ERRORS.test(error && error.message)) {
      // The action ran, but the page unloaded before the response: do not
      // run it again in the new page
      throw createError(
        'PAGE_UNLOADED',
        `The page unloaded during "${action}": take a new snapshot`,
      );
    }
    if (frameId !== MAIN_FRAME_ID && !(await getFrame(tab.id, frameId))) {
      if (selectedFrames.get(tab.id) === frameId) {
        selectedFrames.delete(tab.id);
      }
      throw createError('FRAME_NOT_FOUND', `Frame not found: ${frameId} in tab ${tab.id}`);
    }
    // Content script might not be loaded, try injecting it
    await browser.tabs.executeScript(tab.id, { file: 'content.js', frameId });
    response = await browser.tabs.sendMessage(tab.id, message, options);
  }

  return unwrapContentResponse(response, tab.id);
}

/**
 * Read the response of the content script: record the last ref number of
 * the page, turn an error into a rejected command (so that the client gets
 * `success: false` with the error code), and return the result.
 * @param {any} response
 * @param {number} [tabId]
 * @returns {any}
 */
function unwrapContentResponse(response, tabId) {
  if (response && Number.isInteger(response.__foxPilotRefCounter) && tabId !== undefined) {
    const next = response.__foxPilotRefCounter + 1;
    if (next > (nextRefNumbers.get(tabId) || 1)) {
      nextRefNumbers.set(tabId, next);
    }
  }

  if (response && response.__foxPilotError) {
    const { code, message } = response.__foxPilotError;
    throw createError(code || 'CONTENT_SCRIPT_ERROR', message || 'Content script error');
  }

  if (response && '__foxPilotResult' in response) {
    return response.__foxPilotResult;
  }

  return response;
}

// ============================================================================
// Initialization
// ============================================================================

// Remove the temporary containers left by an earlier run: their sessions
// ended with it.
removeAllTemporaryContainers();

// Connect to native host on startup
connectToNativeHost();

// Register the request checks of the security controls
initSecurity();

// When the user closes the tab of a session, commands of the session fail with
// TAB_GONE until navigate or newTab opens a new tab.

browser.tabs.onRemoved.addListener((tabId) => {
  for (const session of sessions.values()) {
    if (session.tabId === tabId) {
      session.tabId = null;
      session.tabGone = true;
    }
  }
  selectedFrames.delete(tabId);
  consoleBuffers.delete(tabId);
});

// A new document in the main frame removes all its iframes, so the frame
// selection of the tab goes back to the main frame.
if (browser.webNavigation && browser.webNavigation.onCommitted) {
  browser.webNavigation.onCommitted.addListener((details) => {
    if (details.frameId === MAIN_FRAME_ID) {
      selectedFrames.delete(details.tabId);
    }
  });
}

// Forget the agent window or group of a session when the user closes them, so
// that the next agent tab of the session creates them again.
browser.windows.onRemoved.addListener((windowId) => {
  windowFocusOrder.delete(windowId);
  for (const session of sessions.values()) {
    if (session.windowId === windowId) {
      session.windowId = null;
    }
  }
});

// Remember the focus order of the windows, to find the user's window
if (browser.windows.onFocusChanged) {
  browser.windows.onFocusChanged.addListener((windowId) => {
    if (windowId !== browser.windows.WINDOW_ID_NONE && windowId >= 0) {
      windowFocusCount += 1;
      windowFocusOrder.set(windowId, windowFocusCount);
    }
  });
}

browser.tabs.onRemoved.addListener((tabId) => {
  tabLoadStates.delete(tabId);
  nextRefNumbers.delete(tabId);
});

// Track the load state of the top frame of each tab
if (browser.webNavigation) {
  const navigationEvents = {
    onBeforeNavigate: 'loading',
    onCommitted: 'commit',
    onDOMContentLoaded: 'domcontentloaded',
    onCompleted: 'load',
    onErrorOccurred: 'error',
    onReferenceFragmentUpdated: 'samedocument',
    onHistoryStateUpdated: 'samedocument',
  };
  for (const [event, type] of Object.entries(navigationEvents)) {
    if (browser.webNavigation[event]) {
      browser.webNavigation[event].addListener((details) => handleNavigationEvent(type, details));
    }
  }
}

// Forget a temporary container when the user removes it
if (browser.contextualIdentities && browser.contextualIdentities.onRemoved) {
  browser.contextualIdentities.onRemoved.addListener(({ contextualIdentity }) => {
    const removedId = contextualIdentity && contextualIdentity.cookieStoreId;
    for (const [key, promise] of temporaryContainers) {
      promise
        .then((id) => {
          if (id === removedId && temporaryContainers.get(key) === promise) {
            temporaryContainers.delete(key);
          }
        })
        .catch(() => null);
    }
    if (removedId) {
      updateStoredTemporaryContainers((list) => list.filter((id) => id !== removedId));
    }
  });
}

if (browser.tabGroups && browser.tabGroups.onRemoved) {
  browser.tabGroups.onRemoved.addListener((group) => {
    for (const session of sessions.values()) {
      if (group && session.groupId === group.id) {
        session.groupId = null;
      }
    }
  });
}

// Listen for console messages and page errors from console-hook.js
browser.runtime.onMessage.addListener((message, sender) => {
  if (message && message.type === 'foxPilotConsole') {
    recordConsoleEntries(message.entries, sender);
  }
});

// ============================================================================
// Popup
// ============================================================================

/**
 * Describe the active sessions for the popup
 * @returns {Promise<object[]>}
 */
function describeSessions() {
  const active = [...sessions.values()].filter((session) => session.active);
  return Promise.all(active.map((session) => describeSession(session)));
}

/**
 * Describe a session and its agent tab for the popup
 * @param {Session} session
 * @returns {Promise<object>}
 */
async function describeSession(session) {
  const tab =
    session.tabId === null ? null : await browser.tabs.get(session.tabId).catch(() => null);
  return {
    id: session.id,
    name: getSessionName(session),
    anonymous: isAnonymousSession(session),
    tabMode: session.tabMode || (session.windowId === null ? 'group' : 'window'),
    container: tab ? await getContainerName(tab.cookieStoreId) : null,
    agentTabId: tab ? tab.id : null,
    tabTitle: tab ? tab.title || '' : null,
    tabUrl: tab ? tab.url || '' : null,
    windowId: tab ? tab.windowId : null,
  };
}

/**
 * Get the name of the container of a tab, null for no container
 * @param {string} [cookieStoreId]
 * @returns {Promise<string | null>}
 */
async function getContainerName(cookieStoreId) {
  const api = browser.contextualIdentities;
  if (!cookieStoreId || cookieStoreId === DEFAULT_COOKIE_STORE_ID || !api) {
    return null;
  }
  try {
    const identity = await api.get(cookieStoreId);
    return identity.name;
  } catch {
    return null;
  }
}

/**
 * Show the agent tab of a session: activate the tab and focus its window
 * @param {string} sessionId
 * @returns {Promise<{ shown: boolean }>}
 */
async function showSessionTab(sessionId) {
  const session = sessions.get(sessionId);
  if (!session || !session.active || session.tabId === null) {
    return { shown: false };
  }
  try {
    const tab = await browser.tabs.update(session.tabId, { active: true });
    await browser.windows.update(tab.windowId, { focused: true });
    return { shown: true };
  } catch (error) {
    console.warn('[Fox Pilot] Cannot show the agent tab:', error);
    return { shown: false };
  }
}

/**
 * Release a session from the popup, as the releaseSession command does: its
 * tab stays open and is no longer locked. The next command of the session
 * makes it active again.
 * @param {string} sessionId
 * @returns {Promise<{ released: boolean }>}
 */
async function releaseSessionFromPopup(sessionId) {
  const session = sessions.get(sessionId);
  if (!session || !session.active) {
    return { released: false };
  }
  await releaseSession({ session: session.id });
  return { released: true };
}

/**
 * Messages of the popup, by type
 * @type {Record<string, (message: object) => unknown>}
 */
const popupMessages = {
  getStatus: async () => ({
    connected: isConnected,
    sessions: await describeSessions(),
    hostVersion: hostInfo ? hostInfo.version : null,
    endpoint: hostInfo ? hostInfo.endpoint : null,
  }),
  getConfirmations: () => ({ confirmations: listConfirmations() }),
  resolveConfirmation: (message) => ({
    resolved: resolveConfirmation(message.id, message.allowed === true),
  }),
  reconnect: () => reconnectNow(),
  showSessionTab: (message) => showSessionTab(message.session),
  releaseSession: (message) => releaseSessionFromPopup(message.session),
};

// Listen for messages from popup
browser.runtime.onMessage.addListener((message, sender) => {
  // Only extension pages (the popup) can see the sessions and the
  // confirmations, and act on them. Content scripts send messages with
  // `sender.tab`.
  if (!message || (sender && sender.tab)) {
    return;
  }

  const handler = Object.hasOwn(popupMessages, message.type) ? popupMessages[message.type] : null;
  if (!handler) {
    return;
  }
  return Promise.resolve(handler(message));
});

console.log('[Fox Pilot] Extension loaded');
