/**
 * Fox Pilot - Background Script
 *
 * Handles communication between native messaging host and content scripts.
 * Acts as the central hub for all browser control operations.
 */

const NATIVE_HOST_NAME = 'fox_pilot';

let nativePort = null;
let isConnected = false;

// ============================================================================
// Agent Tab State
// ============================================================================

/**
 * Tab modes:
 * - "window": agent tabs open in a separate, unfocused window.
 * - "group": agent tabs open as background tabs in the user's current
 *   window, inside a "Fox Pilot" tab group.
 */
const TAB_MODES = ['window', 'group'];
const DEFAULT_TAB_MODE = 'window';
const TAB_MODE_STORAGE_KEY = 'agentTabMode';
const AGENT_GROUP_TITLE = 'Fox Pilot';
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
 *   forgotten. Named sessions keep their tab for their next client.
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
 * @property {Promise<browser.tabs.Tab> | null} tabPromise - Pending agent tab
 *   creation, so that parallel commands share one tab
 */

/** @type {Map<string, Session>} */
const sessions = new Map();

/** ID of the window that holds agent tabs in "window" mode */
let agentWindowId = null;
/** ID of the tab group that holds agent tabs in "group" mode */
let agentGroupId = null;
/** Focus order of the windows (higher is more recent), to find the user's window */
const windowFocusOrder = new Map();
let windowFocusCount = 0;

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
      releaseAllSessions();

      // Attempt reconnection after delay
      setTimeout(connectToNativeHost, 5000);
    });

    isConnected = true;
    console.log('[Fox Pilot] Connected to native host');
  } catch (error) {
    console.error('[Fox Pilot] Failed to connect to native host:', error);
    setTimeout(connectToNativeHost, 5000);
  }
}

/**
 * Handle messages from native host
 * @param {object} message
 */
async function handleNativeMessage(message) {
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
    wait,

    // Semantic Locators
    findByRole,
    findByLabel,
    findByText,
    findByPlaceholder,
  };

  const handler = commands[method];
  if (!handler) {
    const error = new Error(`Unknown method: ${method}`);
    error.code = 'UNKNOWN_METHOD';
    throw error;
  }

  const session = getSession(sessionId);
  if (method !== 'releaseSession') {
    session.active = true;
  }

  // The session always comes from the message, never from the client params
  return handler({ ...params, session: session.id });
}

// ============================================================================
// Navigation Commands
// ============================================================================

async function navigate({ url, ...target }) {
  // navigate opens a new tab when the session tab was closed
  const tab = await getTargetTab(target, { recreate: true });
  await browser.tabs.update(tab.id, { url });
  return { success: true, tabId: tab.id };
}

async function back(target = {}) {
  const tab = await getTargetTab(target);
  await browser.tabs.goBack(tab.id);
  return { success: true };
}

async function forward(target = {}) {
  const tab = await getTargetTab(target);
  await browser.tabs.goForward(tab.id);
  return { success: true };
}

async function reload(target = {}) {
  const tab = await getTargetTab(target);
  await browser.tabs.reload(tab.id);
  return { success: true };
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
  return { success: true, tabId: tab.id };
}

/**
 * Open a new tab for the agent (according to the tab mode) and make it the
 * agent tab. The tab never becomes the active tab of the user's window.
 */
async function newTab({ url, tabMode, session } = {}) {
  const mode = await resolveTabMode(tabMode);
  const tab = await createAgentTab(getSession(session), mode, url);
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
    agentWindowId,
    agentGroupId,
  };
}

/**
 * Release the session of the client. Its tab stays open and is no longer
 * locked. With `forget`, the session also forgets its tab; else the session
 * gets its tab back on its next command (when no other session took it).
 */
async function releaseSession({ forget = false, session } = {}) {
  const current = getSession(session);
  if (forget) {
    sessions.delete(current.id);
  } else {
    current.active = false;
  }
  return { success: true };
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

async function click({ selector, ...target }) {
  return executeInContentScript('click', { selector }, target);
}

async function type({ selector, text, ...target }) {
  return executeInContentScript('type', { selector, text }, target);
}

async function fill({ selector, text, ...target }) {
  return executeInContentScript('fill', { selector, text }, target);
}

async function press({ selector, key, ...target }) {
  return executeInContentScript('press', { selector, key }, target);
}

async function select({ selector, value, label, ...target }) {
  return executeInContentScript('select', { selector, value, label }, target);
}

async function check({ selector, ...target }) {
  return executeInContentScript('check', { selector }, target);
}

async function uncheck({ selector, ...target }) {
  return executeInContentScript('uncheck', { selector }, target);
}

async function scroll(params) {
  return executeInContentScript('scroll', params);
}

async function hover({ selector, ...target }) {
  return executeInContentScript('hover', { selector }, target);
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

async function waitForSelector({ selector, timeout = 30000, ...target }) {
  return executeInContentScript('waitForSelector', { selector, timeout }, target);
}

async function waitForText({ text, timeout = 30000, ...target }) {
  return executeInContentScript('waitForText', { text, timeout }, target);
}

async function wait({ ms }) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  return { success: true };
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
      `Invalid tab mode: ${mode}. Use one of: ${TAB_MODES.join(', ')}`
    );
  }
  return mode;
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
    session = { id, tabId: null, tabGone: false, active: true, tabPromise: null };
    sessions.set(id, session);
  }
  return session;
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
  for (const session of [...sessions.values()]) {
    if (session.id.startsWith(ANONYMOUS_SESSION_PREFIX)) {
      sessions.delete(session.id);
    } else {
      session.active = false;
    }
  }
}

/**
 * Get the tab that a command targets: the tab given with `tabId`, else the
 * agent tab of the session (created when necessary).
 * @param {{ tabId?: number, tabMode?: string, session?: string }} [target]
 * @param {{ recreate?: boolean }} [options] - recreate: open a new tab when
 *   the session tab was closed, instead of failing with TAB_GONE
 * @returns {Promise<browser.tabs.Tab>}
 */
async function getTargetTab({ tabId, tabMode, session } = {}, { recreate = false } = {}) {
  const current = getSession(session);
  if (tabId !== undefined && tabId !== null) {
    const tab = await getTabById(tabId);
    assertTabNotLocked(tab.id, current);
    return tab;
  }
  return getAgentTab(current, tabMode, recreate);
}

/**
 * Get the agent tab of a session. Create it when the session has no tab yet.
 * @param {Session} session
 * @param {string} [tabMode]
 * @param {boolean} [recreate] - Create a new tab when the tab was closed
 * @returns {Promise<browser.tabs.Tab>}
 */
async function getAgentTab(session, tabMode, recreate = false) {
  if (session.tabPromise) {
    return session.tabPromise;
  }

  if (session.tabId !== null) {
    try {
      return await browser.tabs.get(session.tabId);
    } catch {
      session.tabId = null;
      session.tabGone = true;
    }
  }

  if (session.tabGone && !recreate) {
    throw createError(
      'TAB_GONE',
      'The tab of this session was closed. Use navigate or newTab to open a new tab'
    );
  }

  session.tabPromise = (async () => {
    const mode = await resolveTabMode(tabMode);
    return createAgentTab(session, mode);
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
 * @returns {Promise<browser.tabs.Tab>}
 */
async function createAgentTab(session, mode, url) {
  const tabUrl = url || 'about:blank';
  const tab =
    mode === 'group'
      ? await createTabInAgentGroup(tabUrl)
      : await createTabInAgentWindow(tabUrl);
  session.tabId = tab.id;
  session.tabGone = false;
  return tab;
}

/**
 * Mode "window": open the tab in the agent window. Create the window
 * (unfocused) when it does not exist.
 * @param {string} url
 * @returns {Promise<browser.tabs.Tab>}
 */
async function createTabInAgentWindow(url) {
  if (agentWindowId !== null) {
    try {
      await browser.windows.get(agentWindowId);
      // The agent window is not focused, so the active tab of this window
      // is not visible to the user. An active tab keeps normal rendering and
      // timers, which helps page scripts and screenshots.
      return await browser.tabs.create({ windowId: agentWindowId, url, active: true });
    } catch {
      agentWindowId = null;
    }
  }

  const agentWindow = await createUnfocusedWindow(url);
  agentWindowId = agentWindow.id;

  const tab = agentWindow.tabs && agentWindow.tabs[0];
  if (tab) {
    return tab;
  }
  const [firstTab] = await browser.tabs.query({ windowId: agentWindow.id });
  return firstTab;
}

/**
 * Create a window without focus. If the browser refuses `focused: false`,
 * create the window and give the focus back to the previous window.
 * @param {string} url
 * @returns {Promise<browser.windows.Window>}
 */
async function createUnfocusedWindow(url) {
  const previous = await browser.windows.getLastFocused().catch(() => null);

  let agentWindow;
  try {
    agentWindow = await browser.windows.create({ url, focused: false });
  } catch (error) {
    console.warn('[Fox Pilot] Cannot create an unfocused window:', error);
    agentWindow = await browser.windows.create({ url });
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
 * Check if a window holds agent tabs in "window" mode
 * @param {number} windowId
 * @returns {boolean}
 */
function isAgentWindow(windowId) {
  return windowId === agentWindowId;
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
  candidates.sort(
    (a, b) => (windowFocusOrder.get(b.id) || 0) - (windowFocusOrder.get(a.id) || 0),
  );
  return candidates[0] || null;
}

/**
 * Mode "group": open a background tab in the user's current window and put it
 * in the "Fox Pilot" tab group.
 * @param {string} url
 * @returns {Promise<browser.tabs.Tab>}
 */
async function createTabInAgentGroup(url) {
  const userWindow = await findUserWindow();

  let tab;
  if (userWindow) {
    tab = await browser.tabs.create({ url, active: false, windowId: userWindow.id });
  } else {
    // No window of the user: open the tab in a new window, without focus
    const newWindow = await createUnfocusedWindow(url);
    tab =
      (newWindow.tabs && newWindow.tabs[0]) ||
      (await browser.tabs.query({ windowId: newWindow.id }))[0];
  }

  await addTabToAgentGroup(tab);
  return tab;
}

/**
 * Put a tab in the "Fox Pilot" tab group of its window. Do nothing when the
 * tab group API is not available.
 * @param {browser.tabs.Tab} tab
 * @returns {Promise<void>}
 */
async function addTabToAgentGroup(tab) {
  if (typeof browser.tabs.group !== 'function') {
    console.warn('[Fox Pilot] Tab groups are not available, the agent tab is not grouped');
    return;
  }

  try {
    const groupId = await findAgentGroup(tab.windowId);
    const options = groupId === null
      ? { tabIds: [tab.id], createProperties: { windowId: tab.windowId } }
      : { tabIds: [tab.id], groupId };

    agentGroupId = await browser.tabs.group(options);

    if (groupId === null && browser.tabGroups && typeof browser.tabGroups.update === 'function') {
      await browser.tabGroups.update(agentGroupId, {
        title: AGENT_GROUP_TITLE,
        color: AGENT_GROUP_COLOR,
      });
    }
  } catch (error) {
    console.warn('[Fox Pilot] Failed to group the agent tab:', error);
  }
}

/**
 * Find the "Fox Pilot" tab group in a window
 * @param {number} windowId
 * @returns {Promise<number | null>}
 */
async function findAgentGroup(windowId) {
  const tabGroups = browser.tabGroups;
  if (!tabGroups) {
    return null;
  }

  if (agentGroupId !== null && typeof tabGroups.get === 'function') {
    try {
      const group = await tabGroups.get(agentGroupId);
      if (group.windowId === windowId) {
        return group.id;
      }
    } catch {
      agentGroupId = null;
    }
  }

  if (typeof tabGroups.query === 'function') {
    try {
      const groups = await tabGroups.query({ windowId, title: AGENT_GROUP_TITLE });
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
 * Execute a command in the content script of the target tab
 * @param {string} action
 * @param {object} params
 * @param {{ tabId?: number, tabMode?: string }} [target]
 * @returns {Promise<any>}
 */
async function executeInContentScript(action, params = {}, target = params) {
  const tab = await getTargetTab(target);
  const { tabId, tabMode, session, ...actionParams } = params;
  const message = { action, params: actionParams };

  try {
    const response = await browser.tabs.sendMessage(tab.id, message);
    return response;
  } catch {
    // Content script might not be loaded, try injecting it
    await browser.tabs.executeScript(tab.id, { file: 'content.js' });
    return browser.tabs.sendMessage(tab.id, message);
  }
}

// ============================================================================
// Initialization
// ============================================================================

// Connect to native host on startup
connectToNativeHost();

// When the user closes the tab of a session, commands of the session fail with
// TAB_GONE until navigate or newTab opens a new tab.
browser.tabs.onRemoved.addListener((tabId) => {
  for (const session of sessions.values()) {
    if (session.tabId === tabId) {
      session.tabId = null;
      session.tabGone = true;
    }
  }
});

// Forget the agent window or group when the user closes them, so that the
// next agent tab creates them again.
browser.windows.onRemoved.addListener((windowId) => {
  windowFocusOrder.delete(windowId);
  if (windowId === agentWindowId) {
    agentWindowId = null;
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

if (browser.tabGroups && browser.tabGroups.onRemoved) {
  browser.tabGroups.onRemoved.addListener((group) => {
    if (group && group.id === agentGroupId) {
      agentGroupId = null;
    }
  });
}

// Listen for messages from popup
browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.type === 'getStatus') {
    const activeSessions = [...sessions.values()].filter((session) => session.active);
    sendResponse({ connected: isConnected, sessions: activeSessions.length });
  }
});

console.log('[Fox Pilot] Extension loaded');
