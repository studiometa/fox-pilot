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

// Event listeners
reconnectBtn.addEventListener('click', reconnect);
tabModeSelect.addEventListener('change', saveTabMode);

loadTabMode();

// Initial status check
checkStatus();

// Periodic status check
setInterval(checkStatus, 2000);
