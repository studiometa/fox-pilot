/**
 * Fox Pilot - Security Controls
 *
 * Protections for an agent that works in the user's real browser profile.
 * This script is loaded before background.js and shares its global scope.
 *
 * All controls are off by default:
 * - Content boundaries: wrap page-derived text in markers with a random nonce.
 * - Domain allowlist: block navigation and commands outside allowed domains.
 * - Action policy: allow, confirm or deny sensitive commands.
 *
 * Settings come from two sources:
 * - The extension popup (stored in `browser.storage.local`).
 * - The options that the client sends with each command.
 * The options of a command can make the stored settings stricter, never
 * weaker. Thus an agent cannot remove a restriction that the user set.
 */

const SECURITY_STORAGE_KEY = 'securitySettings';

/** Sensitive actions that the policy controls */
const POLICY_ACTIONS = ['evaluate', 'upload', 'newDomain'];

/** Policy values, from the weakest to the strictest */
const POLICY_VALUES = ['allow', 'confirm', 'deny'];

/** Time for the user to answer a confirmation, after which it is denied */
const CONFIRMATION_TIMEOUT_MS = 20000;

/** Result fields that hold page-derived content, per command */
const BOUNDARY_FIELDS = {
  snapshot: ['text'],
  getText: ['text'],
  getHTML: ['html'],
  evaluate: ['result'],
};

/** Commands that do not act on the content of a tab */
const NO_TAB_COMMANDS = new Set([
  'getTabs',
  'getConfig',
  'getSecurityConfig',
  'wait',
  'newTab',
  'closeTab',
  'releaseSession',
  'getContainers',
  // The security checks run for each command of the batch
  'batch',
]);

/** Tabs that the agent opened (agent tabs and the tabs they opened) */
const agentOwnedTabs = new Set();

/** Security options of the last command that targeted each tab */
const tabSecurityOptions = new Map();

/** Domains that the user approved in this browser session */
const approvedDomains = new Set();

/** Confirmations that wait for an answer of the user */
const pendingConfirmations = new Map();
let nextConfirmationId = 1;

// ============================================================================
// Settings
// ============================================================================

/**
 * @typedef {'allow' | 'confirm' | 'deny'} PolicyValue
 * @typedef {{ evaluate: PolicyValue, upload: PolicyValue, newDomain: PolicyValue }} ActionPolicy
 * @typedef {{ allowedDomains: string[], contentBoundaries: boolean, policy: ActionPolicy }} SecuritySettings
 * @typedef {{
 *   domainLists: string[][],
 *   trustedDomains: string[],
 *   contentBoundaries: boolean,
 *   policy: ActionPolicy,
 * }} EffectiveSecurity
 */

/**
 * @returns {SecuritySettings}
 */
function defaultSecuritySettings() {
  return {
    allowedDomains: [],
    contentBoundaries: false,
    policy: { evaluate: 'allow', upload: 'allow', newDomain: 'allow' },
  };
}

/**
 * Normalize a domain entry: "https://*.Example.com:8080/path" -> "example.com".
 * @param {string} entry
 * @returns {string | null}
 */
function normalizeDomain(entry) {
  let domain = String(entry).trim().toLowerCase();
  domain = domain.replace(/^[a-z][a-z0-9+.-]*:\/\//, '');
  domain = domain.split(/[/?#]/)[0];
  domain = domain.replace(/:\d+$/, '');
  domain = domain.replace(/^(\*\.|\.)+/, '');
  domain = domain.replace(/\.$/, '');
  return domain || null;
}

/**
 * Parse a list of domains: an array, or a string with commas, spaces or new
 * lines between the domains.
 * @param {unknown} value
 * @returns {string[]}
 */
function parseDomainList(value) {
  if (value === undefined || value === null) {
    return [];
  }
  let entries;
  if (Array.isArray(value)) {
    entries = value;
  } else if (typeof value === 'string') {
    entries = value.split(/[\s,]+/);
  } else {
    throw createSecurityError(
      'INVALID_SECURITY_OPTION',
      'allowedDomains must be a list of domains',
    );
  }
  const domains = [];
  for (const entry of entries) {
    if (typeof entry !== 'string') {
      throw createSecurityError(
        'INVALID_SECURITY_OPTION',
        'allowedDomains must be a list of domains',
      );
    }
    const domain = normalizeDomain(entry);
    if (domain && !domains.includes(domain)) {
      domains.push(domain);
    }
  }
  return domains;
}

/**
 * Validate an action policy. Unknown actions and values cause an error.
 * @param {unknown} value
 * @returns {Partial<ActionPolicy>}
 */
function parsePolicy(value) {
  if (value === undefined || value === null) {
    return {};
  }
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw createSecurityError('INVALID_SECURITY_OPTION', 'policy must be an object');
  }
  const policy = {};
  for (const [action, decision] of Object.entries(value)) {
    if (decision === undefined) {
      continue;
    }
    if (!POLICY_ACTIONS.includes(action)) {
      throw createSecurityError(
        'INVALID_SECURITY_OPTION',
        `Unknown policy action: ${action}. Use one of: ${POLICY_ACTIONS.join(', ')}`,
      );
    }
    if (!POLICY_VALUES.includes(decision)) {
      throw createSecurityError(
        'INVALID_SECURITY_OPTION',
        `Invalid policy for ${action}: ${decision}. Use one of: ${POLICY_VALUES.join(', ')}`,
      );
    }
    policy[action] = decision;
  }
  return policy;
}

/**
 * Normalize the stored settings. Invalid values become the defaults.
 * @param {unknown} raw
 * @returns {SecuritySettings}
 */
function normalizeSecuritySettings(raw) {
  const settings = defaultSecuritySettings();
  if (!raw || typeof raw !== 'object') {
    return settings;
  }
  try {
    settings.allowedDomains = parseDomainList(raw.allowedDomains);
  } catch {
    // Keep the default
  }
  settings.contentBoundaries = raw.contentBoundaries === true;
  if (raw.policy && typeof raw.policy === 'object') {
    for (const action of POLICY_ACTIONS) {
      if (POLICY_VALUES.includes(raw.policy[action])) {
        settings.policy[action] = raw.policy[action];
      }
    }
  }
  return settings;
}

/**
 * Get the settings that the user set in the popup
 * @returns {Promise<SecuritySettings>}
 */
async function getStoredSecuritySettings() {
  try {
    const stored = await browser.storage.local.get(SECURITY_STORAGE_KEY);
    return normalizeSecuritySettings(stored[SECURITY_STORAGE_KEY]);
  } catch {
    return defaultSecuritySettings();
  }
}

/**
 * Keep the security options that a client sends with a command, as they are,
 * without the options that it does not set. A batch gives them to each of its
 * commands.
 * @param {{ allowedDomains?: unknown, contentBoundaries?: unknown, policy?: unknown }} options
 * @returns {object}
 */
function getSecurityParams({ allowedDomains, contentBoundaries, policy } = {}) {
  const params = {};
  if (allowedDomains !== undefined) {
    params.allowedDomains = allowedDomains;
  }
  if (contentBoundaries !== undefined) {
    params.contentBoundaries = contentBoundaries;
  }
  if (policy !== undefined) {
    params.policy = policy;
  }
  return params;
}

/**
 * Validate the security options that a client sends with a command
 * @param {{ allowedDomains?: unknown, contentBoundaries?: unknown, policy?: unknown }} options
 * @returns {{ allowedDomains?: string[], contentBoundaries?: boolean, policy?: Partial<ActionPolicy> }}
 */
function parseSecurityOptions({ allowedDomains, contentBoundaries, policy } = {}) {
  const options = {};
  if (allowedDomains !== undefined && allowedDomains !== null) {
    options.allowedDomains = parseDomainList(allowedDomains);
  }
  if (contentBoundaries !== undefined && contentBoundaries !== null) {
    if (typeof contentBoundaries !== 'boolean') {
      throw createSecurityError('INVALID_SECURITY_OPTION', 'contentBoundaries must be a boolean');
    }
    options.contentBoundaries = contentBoundaries;
  }
  if (policy !== undefined && policy !== null) {
    options.policy = parsePolicy(policy);
  }
  return options;
}

/**
 * Get the stricter of two policy values
 * @param {PolicyValue} a
 * @param {PolicyValue} b
 * @returns {PolicyValue}
 */
function stricterPolicy(a, b) {
  return POLICY_VALUES.indexOf(b) > POLICY_VALUES.indexOf(a) ? b : a;
}

/**
 * Merge the stored settings with the options of a command. The options can
 * only add restrictions:
 * - A domain must be in the stored list (when not empty) AND in the list of
 *   the command (when not empty).
 * - Content boundaries are on when the settings or the command turn them on.
 * - For each action, the stricter policy wins.
 * @param {SecuritySettings} stored
 * @param {ReturnType<typeof parseSecurityOptions>} [options]
 * @returns {EffectiveSecurity}
 */
function mergeSecuritySettings(stored, options = {}) {
  const domainLists = [];
  if (stored.allowedDomains.length > 0) {
    domainLists.push(stored.allowedDomains);
  }
  if (options.allowedDomains && options.allowedDomains.length > 0) {
    domainLists.push(options.allowedDomains);
  }

  const policy = { ...stored.policy };
  for (const [action, decision] of Object.entries(options.policy || {})) {
    policy[action] = stricterPolicy(policy[action], decision);
  }

  return {
    domainLists,
    trustedDomains: stored.allowedDomains,
    contentBoundaries: stored.contentBoundaries || options.contentBoundaries === true,
    policy,
  };
}

/**
 * Merge the domain lists into one list: the domains of the lists that each
 * list allows (with their subdomains). For example, ["example.com"] and
 * ["app.example.com", "other.org"] give ["app.example.com"].
 * @param {string[][]} domainLists
 * @returns {string[]}
 */
function getEffectiveDomains(domainLists) {
  const domains = [];
  for (const list of domainLists) {
    for (const domain of list) {
      if (
        !domains.includes(domain) &&
        domainLists.every((other) => other.some((allowed) => hostMatchesDomain(domain, allowed)))
      ) {
        domains.push(domain);
      }
    }
  }
  return domains;
}

/**
 * Describe the effective settings for the `getSecurityConfig` command
 * @param {EffectiveSecurity} security
 */
function describeSecurity(security) {
  return {
    allDomainsAllowed: security.domainLists.length === 0,
    allowedDomains: getEffectiveDomains(security.domainLists),
    contentBoundaries: security.contentBoundaries,
    policy: { ...security.policy },
    confirmationTimeout: CONFIRMATION_TIMEOUT_MS,
  };
}

// ============================================================================
// Domain Allowlist
// ============================================================================

/**
 * Check if a hostname is a domain or one of its subdomains
 * @param {string} hostname
 * @param {string} domain
 * @returns {boolean}
 */
function hostMatchesDomain(hostname, domain) {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

/**
 * Get the hostname of an http(s) URL
 * @param {string} url
 * @returns {string | null}
 */
function getHttpHost(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.hostname.toLowerCase().replaceAll(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

/**
 * Check a URL against the domain lists. Without lists, all URLs are allowed.
 * With lists, only http(s) URLs on allowed domains and about:blank are allowed.
 * @param {string | undefined} url
 * @param {string[][]} domainLists
 * @returns {boolean}
 */
function isUrlAllowed(url, domainLists) {
  if (domainLists.length === 0) {
    return true;
  }
  if (!url || url === 'about:blank') {
    return true;
  }
  const host = getHttpHost(url);
  if (!host) {
    return false;
  }
  return domainLists.every((list) => list.some((domain) => hostMatchesDomain(host, domain)));
}

/**
 * Describe a URL for errors and confirmations
 * @param {string | undefined} url
 * @returns {string}
 */
function describeUrl(url) {
  if (!url) {
    return 'an empty page';
  }
  return getHttpHost(url) || url.split(/[?#]/)[0].slice(0, 100);
}

/**
 * Throw when a URL is outside the allowed domains
 * @param {string | undefined} url
 * @param {EffectiveSecurity} security
 */
function assertUrlAllowed(url, security) {
  if (!isUrlAllowed(url, security.domainLists)) {
    throw createSecurityError('DOMAIN_NOT_ALLOWED', `Domain not allowed: ${describeUrl(url)}`);
  }
}

// ============================================================================
// Content Boundaries
// ============================================================================

/**
 * Create a random nonce (128 bits, hex)
 * @returns {string}
 */
function createNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Wrap page-derived content in boundary markers. The page cannot guess the
 * nonce, so it cannot fake the end marker.
 * @param {string} content
 * @param {string} nonce
 * @returns {string}
 */
function wrapPageContent(content, nonce) {
  return (
    `<<<PAGE_CONTENT nonce=${nonce}>>>\n` + `${content}\n` + `<<<END_PAGE_CONTENT nonce=${nonce}>>>`
  );
}

/**
 * Wrap the page-derived fields of a command result. Values that are not
 * strings (evaluate results) are serialized as JSON first. The nonce is
 * returned in `contentNonce`.
 * @param {string} method
 * @param {any} result
 * @returns {any}
 */
function applyContentBoundaries(method, result) {
  const fields = BOUNDARY_FIELDS[method];
  if (!fields || !result || typeof result !== 'object' || result.error) {
    return result;
  }

  const nonce = createNonce();
  const wrapped = { ...result };
  let changed = false;

  for (const field of fields) {
    if (!(field in result) || result[field] === undefined) {
      continue;
    }
    const value = result[field];
    const content = typeof value === 'string' ? value : JSON.stringify(value);
    wrapped[field] = wrapPageContent(content === undefined ? String(value) : content, nonce);
    changed = true;
  }

  if (changed) {
    wrapped.contentNonce = nonce;
  }
  return changed ? wrapped : result;
}

// ============================================================================
// Action Policy and Confirmations
// ============================================================================

/**
 * Apply the policy of an action: allow, ask the user, or deny.
 * @param {EffectiveSecurity} security
 * @param {'evaluate' | 'upload' | 'newDomain'} action
 * @param {string} detail - What the agent wants to do, for the user
 * @returns {Promise<void>}
 */
async function authorizeAction(security, action, detail) {
  const decision = security.policy[action];
  if (decision === 'allow') {
    return;
  }
  if (decision === 'deny') {
    throw createSecurityError('ACTION_DENIED', `Action denied by policy: ${detail}`);
  }
  const allowed = await requestConfirmation({ action, detail });
  if (!allowed) {
    throw createSecurityError(
      'ACTION_NOT_CONFIRMED',
      `Action not confirmed by the user: ${detail}`,
    );
  }
}

/**
 * Apply the "newDomain" policy to a navigation. A domain is new when it is
 * not the domain of the current page, not in the allowlist of the popup, and
 * not approved before in this browser session.
 * @param {string} url - Target URL
 * @param {string | undefined} currentUrl - URL of the tab before navigation
 * @param {EffectiveSecurity} security
 * @returns {Promise<void>}
 */
async function authorizeNavigation(url, currentUrl, security) {
  if (security.policy.newDomain === 'allow') {
    return;
  }
  const host = getHttpHost(url);
  if (!host) {
    return;
  }
  if (
    host === getHttpHost(currentUrl || '') ||
    approvedDomains.has(host) ||
    security.trustedDomains.some((domain) => hostMatchesDomain(host, domain))
  ) {
    return;
  }
  await authorizeAction(security, 'newDomain', `open a new domain: ${host}`);
  approvedDomains.add(host);
}

/**
 * Ask the user to allow an action. The popup lists the pending
 * confirmations, and a notification tells the user about them. Without an
 * answer before the timeout, the action is denied.
 * @param {{ action: string, detail: string }} request
 * @param {number} [timeoutMs]
 * @returns {Promise<boolean>}
 */
function requestConfirmation({ action, detail }, timeoutMs = CONFIRMATION_TIMEOUT_MS) {
  return new Promise((resolve) => {
    const id = `fox-pilot-confirmation-${nextConfirmationId++}`;
    const entry = {
      id,
      action,
      detail,
      expiresAt: Date.now() + timeoutMs,
      timer: null,
      finish(allowed) {
        if (!pendingConfirmations.has(id)) {
          return;
        }
        clearTimeout(entry.timer);
        pendingConfirmations.delete(id);
        clearConfirmationNotification(id);
        updateConfirmationBadge();
        resolve(allowed);
      },
    };
    entry.timer = setTimeout(() => entry.finish(false), timeoutMs);
    pendingConfirmations.set(id, entry);
    showConfirmationNotification(entry, timeoutMs);
    updateConfirmationBadge();
  });
}

/**
 * Answer a pending confirmation
 * @param {string} id
 * @param {boolean} allowed
 * @returns {boolean} False when the confirmation does not exist (anymore)
 */
function resolveConfirmation(id, allowed) {
  const entry = pendingConfirmations.get(id);
  if (!entry) {
    return false;
  }
  entry.finish(allowed === true);
  return true;
}

/**
 * List the pending confirmations for the popup
 */
function listConfirmations() {
  return [...pendingConfirmations.values()].map(({ id, action, detail, expiresAt }) => ({
    id,
    action,
    detail,
    expiresAt,
  }));
}

/**
 * @param {{ id: string, detail: string }} entry
 * @param {number} timeoutMs
 */
function showConfirmationNotification(entry, timeoutMs) {
  if (!browser.notifications || typeof browser.notifications.create !== 'function') {
    return;
  }
  const seconds = Math.round(timeoutMs / 1000);
  Promise.resolve(
    browser.notifications.create(entry.id, {
      type: 'basic',
      iconUrl: 'icons/icon-96.png',
      title: 'Fox Pilot: approval needed',
      message:
        `The agent wants to ${entry.detail}. ` +
        `Open the Fox Pilot popup to allow or deny. Denied after ${seconds} s.`,
    }),
  ).catch(() => null);
}

/**
 * @param {string} id
 */
function clearConfirmationNotification(id) {
  if (browser.notifications && typeof browser.notifications.clear === 'function') {
    Promise.resolve(browser.notifications.clear(id)).catch(() => null);
  }
}

/**
 * Show the number of pending confirmations on the toolbar button
 */
function updateConfirmationBadge() {
  const action = browser.browserAction;
  if (!action || typeof action.setBadgeText !== 'function') {
    return;
  }
  const count = pendingConfirmations.size;
  Promise.resolve(action.setBadgeText({ text: count > 0 ? String(count) : '' })).catch(() => null);
  if (count > 0 && typeof action.setBadgeBackgroundColor === 'function') {
    Promise.resolve(action.setBadgeBackgroundColor({ color: '#d70022' })).catch(() => null);
  }
}

// ============================================================================
// Command Checks
// ============================================================================

/**
 * Check a command against the effective settings before it runs. The checks
 * use the tab only when a control is on, so the default path does not change.
 * @param {string} method
 * @param {object} params - Command params, without the security options
 * @param {EffectiveSecurity} security
 * @param {ReturnType<typeof parseSecurityOptions>} options - Security options of the command
 * @returns {Promise<void>}
 */
async function enforceSecurity(method, params, security, options) {
  const active =
    security.domainLists.length > 0 ||
    POLICY_ACTIONS.some((action) => security.policy[action] !== 'allow');
  if (!active) {
    return;
  }

  let tab = null;
  if (!NO_TAB_COMMANDS.has(method)) {
    // navigate opens a new tab when the session tab was closed
    tab = await getTargetTab(params, { recreate: method === 'navigate' });
    if (Object.keys(options).length > 0) {
      tabSecurityOptions.set(tab.id, options);
    }
    assertUrlAllowed(tab.url, security);
  }

  const location = tab ? describeUrl(tab.url) : 'a new tab';

  if ((method === 'navigate' || method === 'newTab') && params.url) {
    const url = String(params.url);
    if (/^\s*javascript:/i.test(url)) {
      await authorizeAction(security, 'evaluate', `run a javascript: URL on ${location}`);
    }
    assertUrlAllowed(url, security);
    await authorizeNavigation(url, tab ? tab.url : undefined, security);
  }

  if (method === 'evaluate') {
    await authorizeAction(security, 'evaluate', `run JavaScript on ${location}`);
  }

  if (method === 'upload') {
    await authorizeAction(security, 'upload', `upload files on ${location}`);
  }
}

/**
 * Keep the security options of a command for a tab that it created, so that
 * the request checks apply them.
 * @param {number} tabId
 * @param {ReturnType<typeof parseSecurityOptions>} options
 */
function rememberTabSecurityOptions(tabId, options) {
  if (Object.keys(options).length > 0) {
    tabSecurityOptions.set(tabId, options);
  }
}

// ============================================================================
// Request Checks (webRequest)
// ============================================================================

/**
 * Mark a tab as opened by the agent
 * @param {number} tabId
 */
function markAgentTab(tabId) {
  agentOwnedTabs.add(tabId);
}

/**
 * Check if the request checks apply to a tab: the tabs of the sessions (agent
 * tabs and the tabs that a session locked with switchTab), and the tabs that
 * they opened. The user's own tabs are never blocked.
 * @param {number} tabId
 * @returns {boolean}
 */
function isAgentTab(tabId) {
  return findTabOwner(tabId) !== null || agentOwnedTabs.has(tabId);
}

/**
 * Check a top-level navigation of an agent tab. This catches the navigations
 * that commands do not start: links, forms, redirects and page scripts.
 * @param {{ tabId: number, url: string }} details
 * @returns {Promise<{ cancel?: boolean }>}
 */
async function checkAgentRequest(details) {
  const options = tabSecurityOptions.get(details.tabId) || {};
  const security = mergeSecuritySettings(await getStoredSecuritySettings(), options);

  if (!isUrlAllowed(details.url, security.domainLists)) {
    console.warn(
      '[Fox Pilot] Blocked navigation to a domain that is not allowed:',
      describeUrl(details.url),
    );
    return { cancel: true };
  }

  if (security.policy.newDomain !== 'allow') {
    const tab = await browser.tabs.get(details.tabId).catch(() => null);
    try {
      await authorizeNavigation(details.url, tab ? tab.url : undefined, security);
    } catch (error) {
      console.warn('[Fox Pilot] Blocked navigation:', error.message);
      return { cancel: true };
    }
  }

  return {};
}

/**
 * webRequest.onBeforeRequest listener. Returns nothing for the user's tabs,
 * so their requests do not wait.
 * @param {{ tabId: number, url: string }} details
 */
function onBeforeAgentRequest(details) {
  if (details.tabId === undefined || details.tabId < 0 || !isAgentTab(details.tabId)) {
    return;
  }
  return checkAgentRequest(details);
}

/**
 * Register the listeners of the security controls
 */
function initSecurity() {
  if (browser.webRequest && browser.webRequest.onBeforeRequest) {
    browser.webRequest.onBeforeRequest.addListener(
      onBeforeAgentRequest,
      { urls: ['<all_urls>'], types: ['main_frame'] },
      ['blocking'],
    );
  }

  // Tabs that an agent tab opens (window.open, target="_blank") are agent
  // tabs too, with the same options.
  if (browser.tabs.onCreated) {
    browser.tabs.onCreated.addListener((tab) => {
      if (tab.openerTabId !== undefined && isAgentTab(tab.openerTabId)) {
        markAgentTab(tab.id);
        const options = tabSecurityOptions.get(tab.openerTabId);
        if (options) {
          tabSecurityOptions.set(tab.id, options);
        }
      }
    });
  }

  browser.tabs.onRemoved.addListener((tabId) => {
    agentOwnedTabs.delete(tabId);
    tabSecurityOptions.delete(tabId);
  });

  if (browser.notifications && browser.notifications.onClicked) {
    browser.notifications.onClicked.addListener((notificationId) => {
      if (
        pendingConfirmations.has(notificationId) &&
        browser.browserAction &&
        typeof browser.browserAction.openPopup === 'function'
      ) {
        Promise.resolve(browser.browserAction.openPopup()).catch(() => null);
      }
    });
  }
}

/**
 * Create an error with a code
 * @param {string} code
 * @param {string} message
 * @returns {Error}
 */
function createSecurityError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
