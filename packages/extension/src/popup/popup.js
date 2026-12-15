/**
 * Fox Pilot - Popup Script
 */

const statusIndicator = document.querySelector('#statusIndicator');
const statusText = document.querySelector('#statusText');
const reconnectBtn = document.querySelector('#reconnectBtn');
const tabModeSelect = document.querySelector('#tabModeSelect');
const tabModeHint = document.querySelector('#tabModeHint');

const TAB_MODE_STORAGE_KEY = 'agentTabMode';
const DEFAULT_TAB_MODE = 'window';
const TAB_MODE_HINTS = {
  window: 'The agent works in its own window, without focus.',
  group: 'The agent works in background tabs of your current window.',
};

/**
 * Update the connection status display
 * @param {boolean} connected
 */
function updateStatus(connected) {
  if (connected) {
    statusIndicator.classList.add('connected');
    statusText.textContent = 'Connected';
  } else {
    statusIndicator.classList.remove('connected');
    statusText.textContent = 'Disconnected';
  }
}

/**
 * Check connection status from background script
 */
async function checkStatus() {
  try {
    const response = await browser.runtime.sendMessage({ type: 'getStatus' });
    updateStatus(response.connected);
  } catch {
    updateStatus(false);
  }
}

/**
 * Request reconnection
 */
async function reconnect() {
  try {
    await browser.runtime.sendMessage({ type: 'reconnect' });
    statusText.textContent = 'Reconnecting...';
    setTimeout(checkStatus, 1000);
  } catch (error) {
    console.error('Reconnect failed:', error);
  }
}

/**
 * Show the default agent tab mode
 * @param {string} mode
 */
function updateTabMode(mode) {
  const value = mode in TAB_MODE_HINTS ? mode : DEFAULT_TAB_MODE;
  tabModeSelect.value = value;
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
 */
async function saveTabMode() {
  const mode = tabModeSelect.value;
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

const SECURITY_STORAGE_KEY = 'securitySettings';
const POLICY_LABELS = { allow: 'Allow', confirm: 'Ask me', deny: 'Deny' };

const allowedDomainsInput = document.querySelector('#allowedDomainsInput');
const contentBoundariesInput = document.querySelector('#contentBoundariesInput');
const policySelects = [...document.querySelectorAll('select[data-action]')];
const confirmationsPanel = document.querySelector('#confirmations');
const confirmationList = document.querySelector('#confirmationList');

for (const select of policySelects) {
  for (const [value, label] of Object.entries(POLICY_LABELS)) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = label;
    select.append(option);
  }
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
  for (const select of policySelects) {
    const value = settings.policy && settings.policy[select.dataset.action];
    select.value = value in POLICY_LABELS ? value : 'allow';
  }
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
  for (const select of policySelects) {
    policy[select.dataset.action] = select.value;
  }
  try {
    await browser.storage.local.set({
      [SECURITY_STORAGE_KEY]: {
        allowedDomains,
        contentBoundaries: contentBoundariesInput.checked,
        policy,
      },
    });
  } catch (error) {
    console.error('Failed to save the security settings:', error);
  }
}

// ============================================================================
// Confirmations
// ============================================================================

/**
 * Answer a pending confirmation
 * @param {string} id
 * @param {boolean} allowed
 */
async function answerConfirmation(id, allowed) {
  try {
    await browser.runtime.sendMessage({ type: 'resolveConfirmation', id, allowed });
  } catch (error) {
    console.error('Failed to answer the confirmation:', error);
  }
  checkConfirmations();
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

  confirmationsPanel.hidden = confirmations.length === 0;
  confirmationList.replaceChildren(
    ...confirmations.map(({ id, detail, expiresAt }) => {
      const item = document.createElement('div');
      item.className = 'confirmation';

      const text = document.createElement('p');
      text.textContent = `The agent wants to ${detail}.`;

      const expires = document.createElement('p');
      expires.className = 'expires';
      const seconds = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
      expires.textContent = `Denied in ${seconds} s without an answer.`;

      const actions = document.createElement('div');
      actions.className = 'actions';
      const allow = document.createElement('button');
      allow.textContent = 'Allow';
      allow.addEventListener('click', () => answerConfirmation(id, true));
      const deny = document.createElement('button');
      deny.className = 'deny';
      deny.textContent = 'Deny';
      deny.addEventListener('click', () => answerConfirmation(id, false));
      actions.append(allow, deny);

      item.append(text, expires, actions);
      return item;
    }),
  );
}

// Event listeners
reconnectBtn.addEventListener('click', reconnect);
tabModeSelect.addEventListener('change', saveTabMode);
allowedDomainsInput.addEventListener('input', saveSecuritySettings);
contentBoundariesInput.addEventListener('change', saveSecuritySettings);
for (const select of policySelects) {
  select.addEventListener('change', saveSecuritySettings);
}

loadTabMode();
loadSecuritySettings();
checkConfirmations();
setInterval(checkConfirmations, 1000);

// Initial status check
checkStatus();

// Periodic status check
setInterval(checkStatus, 2000);
