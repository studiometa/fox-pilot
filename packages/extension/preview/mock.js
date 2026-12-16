/**
 * Fox Pilot - Mock of the WebExtension API for the popup preview
 *
 * The preview page (index.html) loads this script in each popup frame before
 * popup.js. It reads the scenario from window.foxPilotPreview and gives
 * popup.js a fake `browser` object: runtime messages answer like
 * background.js, and storage, tabs and windows work in memory. Each action
 * is logged to the preview page.
 *
 * This file is not part of the extension package (web-ext uses src/ only).
 */

(() => {
  const config = window.foxPilotPreview || {};
  const scenario = config.scenario || {};

  if (config.theme) {
    document.documentElement.dataset.theme = config.theme;
  }

  /**
   * Send a line to the event log of the preview page
   * @param {string} text
   */
  function log(text) {
    window.parent.postMessage(
      { source: 'fox-pilot-preview', frame: config.frame, text },
      window.parent.location.origin,
    );
  }

  /**
   * Copy a value, as runtime messages do
   * @param {unknown} value
   * @returns {unknown}
   */
  function clone(value) {
    return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  }

  const state = {
    connected: scenario.connected === true,
    hostVersion: scenario.hostVersion ?? null,
    endpoint: scenario.endpoint ?? null,
    sessions: clone(scenario.sessions || []),
    confirmations: (scenario.confirmations || []).map((confirmation, index) => ({
      id: `fox-pilot-confirmation-${index + 1}`,
      action: confirmation.action,
      detail: confirmation.detail,
      expiresAt: Date.now() + confirmation.expiresIn,
    })),
  };
  const storage = clone(scenario.storage || {});

  /** Tabs of the sessions, by ID */
  const tabs = new Map(
    state.sessions
      .filter((session) => session.agentTabId !== null)
      .map((session) => [
        session.agentTabId,
        {
          id: session.agentTabId,
          windowId: session.windowId,
          title: session.tabTitle,
          url: session.tabUrl,
          active: false,
        },
      ]),
  );

  /**
   * Remove the confirmations after their timeout: the background denies them
   */
  function expireConfirmations() {
    const now = Date.now();
    for (const confirmation of state.confirmations.filter((entry) => entry.expiresAt <= now)) {
      log(`Denied without an answer: ${confirmation.detail}`);
    }
    state.confirmations = state.confirmations.filter((entry) => entry.expiresAt > now);
  }

  const tabsApi = {
    async get(id) {
      const tab = tabs.get(id);
      if (!tab) {
        throw new Error(`Invalid tab ID: ${id}`);
      }
      return clone(tab);
    },
    async query() {
      return clone([...tabs.values()]);
    },
    async update(id, properties) {
      const tab = await tabsApi.get(id);
      Object.assign(tabs.get(id), properties);
      log(`tabs.update(${id}, ${JSON.stringify(properties)})`);
      return { ...tab, ...properties };
    },
  };

  const windowsApi = {
    async get(id) {
      return { id, focused: false };
    },
    async update(id, properties) {
      log(`windows.update(${id}, ${JSON.stringify(properties)})`);
      return { id, ...properties };
    },
  };

  /** Answers of the background script, by message type (see background.js) */
  const handlers = {
    getStatus: () => ({
      connected: state.connected,
      sessions: state.sessions,
      hostVersion: state.connected ? state.hostVersion : null,
      endpoint: state.connected ? state.endpoint : null,
    }),
    getConfirmations: () => {
      expireConfirmations();
      return { confirmations: state.confirmations };
    },
    resolveConfirmation: ({ id, allowed }) => {
      const index = state.confirmations.findIndex((confirmation) => confirmation.id === id);
      if (index === -1) {
        return { resolved: false };
      }
      const [confirmation] = state.confirmations.splice(index, 1);
      log(`${allowed ? 'Allowed' : 'Denied'}: ${confirmation.detail}`);
      return { resolved: true };
    },
    reconnect: () => {
      log('Reconnect');
      if (!state.connected) {
        state.connected = true;
        state.hostVersion = scenario.reconnectHostVersion ?? '0.4.1';
        state.endpoint = scenario.reconnectEndpoint ?? 'ws://127.0.0.1:9222';
      }
      return { connected: true };
    },
    showSessionTab: async ({ session: id }) => {
      const session = state.sessions.find((entry) => entry.id === id);
      if (!session || session.agentTabId === null) {
        return { shown: false };
      }
      const tab = await tabsApi.update(session.agentTabId, { active: true });
      await windowsApi.update(tab.windowId, { focused: true });
      return { shown: true };
    },
    releaseSession: ({ session: id }) => {
      const index = state.sessions.findIndex((entry) => entry.id === id);
      if (index === -1) {
        return { released: false };
      }
      state.sessions.splice(index, 1);
      log(`Released session ${id}`);
      return { released: true };
    },
  };

  /**
   * Read keys from the storage, as storage.local.get does
   * @param {string | string[] | Record<string, unknown> | null} [keys]
   * @returns {Record<string, unknown>}
   */
  function readStorage(keys) {
    if (keys === null || keys === undefined) {
      return clone(storage);
    }
    const defaults = typeof keys === 'object' && !Array.isArray(keys) ? keys : {};
    const names =
      typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
    const result = {};
    for (const name of names) {
      if (name in storage) {
        result[name] = clone(storage[name]);
      } else if (name in defaults) {
        result[name] = defaults[name];
      }
    }
    return result;
  }

  const listeners = new Set();

  window.browser = {
    runtime: {
      id: 'fox-pilot@preview',
      getManifest: () => ({ name: 'Fox Pilot', version: scenario.extensionVersion || '0.4.1' }),
      async sendMessage(message) {
        // Messages are asynchronous
        await new Promise((resolve) => {
          setTimeout(resolve, 20);
        });
        const handler = Object.hasOwn(handlers, message.type) ? handlers[message.type] : null;
        if (!handler) {
          throw new Error(`Unknown message: ${message.type}`);
        }
        return clone(await handler(message));
      },
      onMessage: {
        addListener: (listener) => listeners.add(listener),
        removeListener: (listener) => listeners.delete(listener),
        hasListener: (listener) => listeners.has(listener),
      },
    },
    storage: {
      local: {
        async get(keys) {
          return readStorage(keys);
        },
        async set(values) {
          Object.assign(storage, clone(values));
          for (const [key, value] of Object.entries(values)) {
            log(`storage.local.set ${key} = ${JSON.stringify(value)}`);
          }
        },
      },
    },
    tabs: tabsApi,
    windows: windowsApi,
  };

  if (scenario.openSecurity) {
    document.addEventListener('DOMContentLoaded', () => {
      const security = document.querySelector('#security');
      if (security) {
        security.open = true;
      }
    });
  }
})();
