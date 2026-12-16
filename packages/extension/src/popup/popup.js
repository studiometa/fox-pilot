/**
 * Fox Pilot - Popup Script
 */

const TAB_MODE_STORAGE_KEY = 'agentTabMode';
const DEFAULT_TAB_MODE = 'group';
const TAB_MODE_HINTS = {
  group: 'The agent works in background tabs of your current window.',
  window: 'The agent works in its own window, without focus.',
};
const TAB_MODE_LABELS = { group: 'Group', window: 'Window' };

const SECURITY_STORAGE_KEY = 'securitySettings';
const POLICY_LABELS = { allow: 'Allow', confirm: 'Ask', deny: 'Deny' };

/** Time to answer a confirmation (CONFIRMATION_TIMEOUT_MS in security.js) */
const CONFIRMATION_TIMEOUT_MS = 20000;

const STATUS_LABELS = {
  checking: 'Checking…',
  reconnecting: 'Reconnecting…',
  connected: 'Connected',
  disconnected: 'Disconnected',
};
const UNKNOWN = 'unknown';

const statusPill = document.querySelector('#statusPill');
const statusText = document.querySelector('#statusText');
const hostVersion = document.querySelector('#hostVersion');
const endpoint = document.querySelector('#endpoint');
const reconnectBtn = document.querySelector('#reconnectBtn');
const extensionVersion = document.querySelector('#extensionVersion');

const sessionsTitle = document.querySelector('#sessionsTitle');
const sessionCount = document.querySelector('#sessionCount');
const sessionList = document.querySelector('#sessionList');
const sessionsEmpty = document.querySelector('#sessionsEmpty');

const tabModeInputs = [...document.querySelectorAll('input[name="tabMode"]')];
const tabModeHint = document.querySelector('#tabModeHint');

const securityState = document.querySelector('#securityState');
const allowedDomainsInput = document.querySelector('#allowedDomainsInput');
const contentBoundariesInput = document.querySelector('#contentBoundariesInput');
const policyGroups = [...document.querySelectorAll('.segmented[data-action]')];

const approvalsPanel = document.querySelector('#approvals');
const confirmationList = document.querySelector('#confirmationList');

/**
 * Create an element
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

/**
 * Set the text of an element, only when it changes (live regions announce
 * each change)
 * @param {Element} element
 * @param {string} text
 */
function setText(element, text) {
  if (element.textContent !== text) {
    element.textContent = text;
  }
}

/**
 * Update a keyed list: create the missing items, update all items, keep their
 * order and remove the items that are gone. Existing items keep their
 * elements, so the keyboard focus stays on their buttons.
 * @param {HTMLElement} list
 * @param {Map<string, { root: HTMLElement }>} items
 * @param {object[]} data
 * @param {(entry: object) => { root: HTMLElement }} create
 * @param {(item: object, entry: object) => void} update
 */
function renderKeyedList(list, items, data, create, update) {
  const ids = new Set();
  for (const [index, entry] of data.entries()) {
    ids.add(entry.id);
    let item = items.get(entry.id);
    if (!item) {
      item = create(entry);
      items.set(entry.id, item);
    }
    update(item, entry);
    const current = list.children[index];
    if (current !== item.root) {
      if (current) {
        current.before(item.root);
      } else {
        list.append(item.root);
      }
    }
  }
  for (const [id, item] of items) {
    if (!ids.has(id)) {
      item.root.remove();
      items.delete(id);
    }
  }
}

/**
 * Move the focus to a fallback element when the focused element was removed
 * @param {HTMLElement} fallback
 */
function keepFocus(fallback) {
  if (document.activeElement === document.body || !document.activeElement) {
    fallback.focus();
  }
}

// ============================================================================
// Status
// ============================================================================

/**
 * Show the connection status
 * @param {'checking' | 'reconnecting' | 'connected' | 'disconnected'} state
 */
function setStatus(state) {
  statusPill.dataset.state = state === 'reconnecting' ? 'checking' : state;
  setText(statusText, STATUS_LABELS[state]);
}

/**
 * Show the version and the address of the native host
 * @param {{ hostVersion?: string | null, endpoint?: string | null } | null} status
 */
function renderHostInfo(status) {
  setText(hostVersion, (status && status.hostVersion) || UNKNOWN);
  setText(endpoint, (status && status.endpoint) || UNKNOWN);
}

/**
 * Check the connection status and the sessions
 */
async function checkStatus() {
  let response = null;
  try {
    response = await browser.runtime.sendMessage({ type: 'getStatus' });
  } catch {
    response = null;
  }

  setStatus(response && response.connected ? 'connected' : 'disconnected');
  renderHostInfo(response);
  renderSessions(response && Array.isArray(response.sessions) ? response.sessions : []);
}

/**
 * Connect again to the native host
 */
async function reconnect() {
  setStatus('reconnecting');
  try {
    await browser.runtime.sendMessage({ type: 'reconnect' });
  } catch (error) {
    console.error('Reconnect failed:', error);
  }
  setTimeout(checkStatus, 1000);
}

// ============================================================================
// Sessions
// ============================================================================

/** @type {Map<string, object>} */
const sessionItems = new Map();

/**
 * Format the URL of a tab without its scheme
 * @param {string} url
 * @returns {string}
 */
function formatUrl(url) {
  return url.replace(/^https?:\/\//, '');
}

/**
 * Create the list item of a session
 * @param {{ id: string }} session
 * @returns {object}
 */
function createSessionItem({ id }) {
  const root = createElement('li', 'session');
  const head = createElement('div', 'session-head');
  const name = createElement('span', 'session-name');
  const mode = createElement('span', 'badge');
  const container = createElement('span', 'badge badge-container');
  head.append(name, mode, container);

  const tab = createElement('p', 'session-tab');
  const tabTitle = createElement('span', 'session-tab-title');
  const tabUrl = createElement('span', 'session-tab-url');
  tab.append(tabTitle, tabUrl);

  const actions = createElement('div', 'session-actions');
  const show = createElement('button', 'button button-small', 'Show tab');
  show.type = 'button';
  show.addEventListener('click', () => showSessionTab(id));
  const release = createElement('button', 'button button-small button-ghost', 'Release');
  release.type = 'button';
  release.addEventListener('click', () => releaseSession(id));
  actions.append(show, release);

  root.append(head, tab, actions);
  return { root, name, mode, container, tabTitle, tabUrl, show, release };
}

/**
 * Update the list item of a session
 * @param {object} item
 * @param {object} session
 */
function updateSessionItem(item, session) {
  const name = session.name || session.id;
  setText(item.name, name);
  item.name.title = session.id;

  const mode = TAB_MODE_LABELS[session.tabMode] || TAB_MODE_LABELS[DEFAULT_TAB_MODE];
  setText(item.mode, mode);
  item.mode.title = `Agent tab mode: ${mode.toLowerCase()}`;

  item.container.hidden = !session.container;
  setText(item.container, session.container || '');
  item.container.title = session.container ? `Container: ${session.container}` : '';

  const hasTab = session.agentTabId !== null && session.agentTabId !== undefined;
  const url = session.tabUrl || '';
  setText(item.tabTitle, hasTab ? session.tabTitle || formatUrl(url) || 'New tab' : 'No tab yet');
  setText(item.tabUrl, hasTab ? formatUrl(url) : '');
  item.tabUrl.hidden = !hasTab || !url;
  item.tabTitle.title = session.tabTitle || '';
  item.tabUrl.title = url;

  item.show.disabled = !hasTab;
  item.show.setAttribute('aria-label', `Show the tab of session ${name}`);
  item.release.setAttribute('aria-label', `Release session ${name}`);
}

/**
 * Show the active sessions
 * @param {object[]} sessions
 */
function renderSessions(sessions) {
  renderKeyedList(sessionList, sessionItems, sessions, createSessionItem, updateSessionItem);
  sessionList.hidden = sessions.length === 0;
  sessionsEmpty.hidden = sessions.length > 0;
  setText(sessionCount, String(sessions.length));
  sessionCount.setAttribute(
    'aria-label',
    `${sessions.length} active ${sessions.length === 1 ? 'session' : 'sessions'}`,
  );
}

/**
 * Activate the agent tab of a session and focus its window
 * @param {string} id
 */
async function showSessionTab(id) {
  try {
    await browser.runtime.sendMessage({ type: 'showSessionTab', session: id });
  } catch (error) {
    console.error('Failed to show the tab:', error);
  }
}

/**
 * Release a session: its tab stays open and is no longer locked
 * @param {string} id
 */
async function releaseSession(id) {
  try {
    await browser.runtime.sendMessage({ type: 'releaseSession', session: id });
  } catch (error) {
    console.error('Failed to release the session:', error);
  }
  await checkStatus();
  keepFocus(sessionsTitle);
}

// ============================================================================
// Agent tab mode
// ============================================================================

/**
 * Show the default agent tab mode
 * @param {string} mode
 */
function updateTabMode(mode) {
  const value = mode in TAB_MODE_HINTS ? mode : DEFAULT_TAB_MODE;
  for (const input of tabModeInputs) {
    input.checked = input.value === value;
  }
  tabModeHint.textContent = TAB_MODE_HINTS[value];
}

/**
 * Load the default agent tab mode from storage
 */
async function loadTabMode() {
  try {
    const stored = await browser.storage.local.get(TAB_MODE_STORAGE_KEY);
    updateTabMode(stored[TAB_MODE_STORAGE_KEY]);
  } catch {
    updateTabMode(DEFAULT_TAB_MODE);
  }
}

/**
 * Save the default agent tab mode
 * @param {Event} event
 */
async function saveTabMode(event) {
  const mode = event.target.value;
  updateTabMode(mode);
  try {
    await browser.storage.local.set({ [TAB_MODE_STORAGE_KEY]: mode });
  } catch (error) {
    console.error('Failed to save the tab mode:', error);
  }
}

// ============================================================================
// Security Settings
// ============================================================================

for (const group of policyGroups) {
  const { action } = group.dataset;
  for (const [value, label] of Object.entries(POLICY_LABELS)) {
    const input = createElement('input');
    input.type = 'radio';
    input.name = `policy-${action}`;
    input.id = `policy-${action}-${value}`;
    input.value = value;
    const text = createElement('label', '', label);
    text.htmlFor = input.id;
    group.append(input, text);
  }
}

/**
 * Get the selected value of a policy
 * @param {HTMLElement} group
 * @returns {string}
 */
function getPolicy(group) {
  const checked = group.querySelector('input:checked');
  return checked ? checked.value : 'allow';
}

/**
 * Show if a security setting is on in the summary of the section
 * @param {{ allowedDomains: string[], contentBoundaries: boolean, policy: Record<string, string> }} settings
 */
function updateSecurityState({ allowedDomains, contentBoundaries, policy }) {
  const on =
    allowedDomains.length > 0 ||
    contentBoundaries ||
    Object.values(policy).some((value) => value !== 'allow');
  setText(securityState, on ? 'On' : 'Off');
}

/**
 * Show the stored security settings
 */
async function loadSecuritySettings() {
  let settings = {};
  try {
    const stored = await browser.storage.local.get(SECURITY_STORAGE_KEY);
    settings = stored[SECURITY_STORAGE_KEY] || {};
  } catch (error) {
    console.error('Failed to load the security settings:', error);
  }
  allowedDomainsInput.value = (settings.allowedDomains || []).join('\n');
  contentBoundariesInput.checked = settings.contentBoundaries === true;
  const policy = {};
  for (const group of policyGroups) {
    const { action } = group.dataset;
    const stored = settings.policy && settings.policy[action];
    policy[action] = stored in POLICY_LABELS ? stored : 'allow';
    for (const input of group.querySelectorAll('input')) {
      input.checked = input.value === policy[action];
    }
  }
  updateSecurityState({
    allowedDomains: settings.allowedDomains || [],
    contentBoundaries: contentBoundariesInput.checked,
    policy,
  });
}

/**
 * Save the security settings
 */
async function saveSecuritySettings() {
  const allowedDomains = allowedDomainsInput.value
    .split(/[\s,]+/)
    .map((domain) => domain.trim())
    .filter(Boolean);
  const policy = {};
  for (const group of policyGroups) {
    policy[group.dataset.action] = getPolicy(group);
  }
  const settings = { allowedDomains, contentBoundaries: contentBoundariesInput.checked, policy };
  updateSecurityState(settings);
  try {
    await browser.storage.local.set({ [SECURITY_STORAGE_KEY]: settings });
  } catch (error) {
    console.error('Failed to save the security settings:', error);
  }
}

// ============================================================================
// Confirmations
// ============================================================================

/** @type {Map<string, object>} */
const confirmationItems = new Map();

/**
 * Answer a pending confirmation
 * @param {object} item
 * @param {string} id
 * @param {boolean} allowed
 */
async function answerConfirmation(item, id, allowed) {
  item.allow.disabled = true;
  item.deny.disabled = true;
  try {
    await browser.runtime.sendMessage({ type: 'resolveConfirmation', id, allowed });
  } catch (error) {
    console.error('Failed to answer the confirmation:', error);
  }
  await checkConfirmations();
  keepFocus(sessionsTitle);
}

/**
 * Create the list item of a confirmation
 * @param {{ id: string }} confirmation
 * @returns {object}
 */
function createConfirmationItem({ id }) {
  const root = createElement('li', 'approval');
  const text = createElement('p', 'approval-text');

  const countdown = createElement('div', 'countdown');
  countdown.setAttribute('role', 'progressbar');
  countdown.setAttribute('aria-label', 'Time left to answer');
  countdown.setAttribute('aria-valuemin', '0');
  countdown.setAttribute('aria-valuemax', String(CONFIRMATION_TIMEOUT_MS / 1000));
  const bar = createElement('div', 'countdown-bar');
  countdown.append(bar);
  const expires = createElement('p', 'approval-expires');

  const actions = createElement('div', 'approval-actions');
  const allow = createElement('button', 'button button-primary', 'Allow');
  allow.type = 'button';
  const deny = createElement('button', 'button', 'Deny');
  deny.type = 'button';
  actions.append(allow, deny);

  root.append(text, actions, countdown, expires);
  const item = { root, text, countdown, bar, expires, allow, deny, expiresAt: 0 };
  allow.addEventListener('click', () => answerConfirmation(item, id, true));
  deny.addEventListener('click', () => answerConfirmation(item, id, false));
  return item;
}

/**
 * Update the list item of a confirmation
 * @param {object} item
 * @param {{ detail: string, expiresAt: number }} confirmation
 */
function updateConfirmationItem(item, { detail, expiresAt }) {
  setText(item.text, `The agent wants to ${detail}.`);
  item.expiresAt = expiresAt;
  updateCountdown(item);
}

/**
 * Show the time left to answer a confirmation
 * @param {object} item
 */
function updateCountdown(item) {
  const remaining = Math.max(0, item.expiresAt - Date.now());
  const seconds = Math.round(remaining / 1000);
  setText(item.expires, `Denied in ${seconds} s without an answer.`);
  item.bar.style.setProperty(
    '--progress',
    String(Math.min(1, remaining / CONFIRMATION_TIMEOUT_MS).toFixed(3)),
  );
  item.countdown.setAttribute('aria-valuenow', String(seconds));
}

/**
 * Show the pending confirmations
 */
async function checkConfirmations() {
  let confirmations = [];
  try {
    const response = await browser.runtime.sendMessage({ type: 'getConfirmations' });
    confirmations = (response && response.confirmations) || [];
  } catch {
    confirmations = [];
  }

  approvalsPanel.hidden = confirmations.length === 0;
  renderKeyedList(
    confirmationList,
    confirmationItems,
    confirmations,
    createConfirmationItem,
    updateConfirmationItem,
  );
}

// ============================================================================
// Start
// ============================================================================

extensionVersion.textContent = `Version ${browser.runtime.getManifest().version}`;

reconnectBtn.addEventListener('click', reconnect);
for (const input of tabModeInputs) {
  input.addEventListener('change', saveTabMode);
}
allowedDomainsInput.addEventListener('input', saveSecuritySettings);
contentBoundariesInput.addEventListener('change', saveSecuritySettings);
for (const group of policyGroups) {
  group.addEventListener('change', saveSecuritySettings);
}

loadTabMode();
loadSecuritySettings();
checkStatus();
checkConfirmations();

setInterval(checkStatus, 2000);
setInterval(checkConfirmations, 1000);
setInterval(() => {
  for (const item of confirmationItems.values()) {
    updateCountdown(item);
  }
}, 250);
