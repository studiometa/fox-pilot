import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Set test token before importing the client
process.env.FOX_PILOT_TOKEN = 'test-token';

import {
  FoxPilotClient,
  getRequestTimeout,
  getSecurityOptionsFromEnv,
  parseDomainList,
  parsePolicy,
  serializeUrlPattern,
} from './index';

// Mock WebSocket
class MockWebSocket {
  static OPEN = 1;
  static CLOSED = 3;

  url: string;
  readyState = MockWebSocket.OPEN;

  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: ((error: Error) => void) | null = null;
  onclose: (() => void) | null = null;

  sentMessages: string[] = [];

  constructor(url: string) {
    this.url = url;
    // Simulate async connection
    setTimeout(() => this.onopen?.(), 0);
  }

  send(data: string) {
    this.sentMessages.push(data);
  }

  close() {
    this.readyState = MockWebSocket.CLOSED;
    this.onclose?.();
  }

  // Test helper to simulate receiving a message
  receiveMessage(data: object) {
    this.onmessage?.({ data: JSON.stringify(data) });
  }

  // Test helper to simulate error
  triggerError(error: Error) {
    this.onerror?.(error);
  }
}

// Store reference to mock instances
let mockWsInstance: MockWebSocket | null = null;

vi.stubGlobal(
  'WebSocket',
  class extends MockWebSocket {
    constructor(url: string) {
      super(url);
      mockWsInstance = this;
    }
  },
);

describe('FoxPilotClient', () => {
  beforeEach(() => {
    mockWsInstance = null;
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('constructor', () => {
    it('should use token from environment variable', () => {
      const client = new FoxPilotClient();
      expect(client).toBeDefined();
    });

    it('should accept custom URL and token', () => {
      const client = new FoxPilotClient({
        url: 'ws://custom:1234',
        token: 'custom-token',
      });
      expect(client).toBeDefined();
    });

    const urlOf = (client: FoxPilotClient) => (client as unknown as { url: string }).url;

    it('should use FOX_PILOT_URL without a url option', () => {
      process.env.FOX_PILOT_URL = 'ws://my-laptop.example-tailnet.ts.net:9222';
      try {
        expect(urlOf(new FoxPilotClient())).toBe('ws://my-laptop.example-tailnet.ts.net:9222');
      } finally {
        delete process.env.FOX_PILOT_URL;
      }
    });

    it('should prefer the url option over FOX_PILOT_URL', () => {
      process.env.FOX_PILOT_URL = 'ws://my-laptop.example-tailnet.ts.net:9222';
      try {
        expect(urlOf(new FoxPilotClient({ url: 'ws://custom:1234' }))).toBe('ws://custom:1234');
      } finally {
        delete process.env.FOX_PILOT_URL;
      }
    });

    it('should connect to localhost by default', () => {
      expect(urlOf(new FoxPilotClient())).toBe('ws://localhost:9222');
    });

    it('should throw error when no token is available', () => {
      // Use an empty config directory: do not read the config file of the
      // native host installed on this machine
      const configDir = mkdtempSync(join(tmpdir(), 'fox-pilot-test-'));
      vi.stubEnv('FOX_PILOT_TOKEN', '');
      vi.stubEnv('XDG_CONFIG_HOME', configDir);
      vi.stubEnv('APPDATA', configDir);

      try {
        expect(() => new FoxPilotClient()).toThrow('No authentication token found');
      } finally {
        vi.unstubAllEnvs();
        rmSync(configDir, { recursive: true, force: true });
      }
    });
  });

  describe('connect', () => {
    it('should connect and authenticate', async () => {
      const client = new FoxPilotClient();
      const connectPromise = client.connect();

      // Wait for WebSocket to be created
      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      // Simulate auth response
      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;

      expect(mockWsInstance!.sentMessages).toHaveLength(1);
      const sentAuth = JSON.parse(mockWsInstance!.sentMessages[0]!);
      expect(sentAuth.method).toBe('auth');
      expect(sentAuth.params.token).toBe('test-token');
    });

    it('should reject on authentication failure', async () => {
      const client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: false },
        });
      }, 10);

      await expect(connectPromise).rejects.toThrow('Authentication failed');
    });

    it('should reject on WebSocket error', async () => {
      const client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        mockWsInstance!.triggerError(new Error('Connection refused'));
      }, 10);

      await expect(connectPromise).rejects.toThrow();
    });
  });

  describe('disconnect', () => {
    it('should close WebSocket connection', async () => {
      const client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;

      client.disconnect();
      expect(mockWsInstance!.readyState).toBe(MockWebSocket.CLOSED);
    });

    it('isConnected() should follow the connection state', async () => {
      const client = new FoxPilotClient();
      expect(client.isConnected()).toBe(false);

      const connectPromise = client.connect();
      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());
      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);
      await connectPromise;

      expect(client.isConnected()).toBe(true);
      mockWsInstance!.close();
      expect(client.isConnected()).toBe(false);
    });

    it('should handle disconnect when not connected', () => {
      const client = new FoxPilotClient();
      expect(() => client.disconnect()).not.toThrow();
    });
  });

  describe('send', () => {
    let client: FoxPilotClient;

    beforeEach(async () => {
      client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
    });

    it('should send command and receive response', async () => {
      const responsePromise = client.send('navigate', { url: 'https://example.com' });

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sentMessage = JSON.parse(mockWsInstance!.sentMessages[1]!);
      mockWsInstance!.receiveMessage({
        id: sentMessage.id,
        success: true,
        result: { success: true },
      });

      const response = await responsePromise;
      expect(response).toEqual({ success: true });
    });

    it('should reject on error response', async () => {
      const responsePromise = client.send('navigate', { url: 'invalid' });

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sentMessage = JSON.parse(mockWsInstance!.sentMessages[1]!);
      mockWsInstance!.receiveMessage({
        id: sentMessage.id,
        success: false,
        error: { code: 'INVALID_URL', message: 'Invalid URL' },
      });

      await expect(responsePromise).rejects.toThrow('Invalid URL');
    });
  });

  describe('navigation methods', () => {
    let client: FoxPilotClient;

    beforeEach(async () => {
      client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
    });

    it('navigate() should send navigate command', async () => {
      const promise = client.navigate('https://example.com');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('navigate');
      expect(sent.params.url).toBe('https://example.com');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('back() should send back command', async () => {
      const promise = client.back();

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('back');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('forward() should send forward command', async () => {
      const promise = client.forward();

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('forward');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('reload() should send reload command', async () => {
      const promise = client.reload();

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('reload');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });
  });

  describe('DOM interaction methods', () => {
    let client: FoxPilotClient;

    beforeEach(async () => {
      client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
    });

    it('click() should send click command', async () => {
      const promise = client.click('#button');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('click');
      expect(sent.params.selector).toBe('#button');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('type() should send type command', async () => {
      const promise = client.type('#input', 'hello');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('type');
      expect(sent.params.selector).toBe('#input');
      expect(sent.params.text).toBe('hello');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('fill() should send fill command', async () => {
      const promise = client.fill('#input', 'hello');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('fill');
      expect(sent.params.selector).toBe('#input');
      expect(sent.params.text).toBe('hello');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('hover() should send hover command', async () => {
      const promise = client.hover('#element');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('hover');
      expect(sent.params.selector).toBe('#element');

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('click() should send the force and timeout options', async () => {
      const promise = client.click('#button', { force: true, timeout: 500 });

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.params).toEqual({ selector: '#button', force: true, timeout: 500 });

      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
    });

    it('select() should send the value and the action options', async () => {
      const promise = client.select('#country', 'France', { timeout: 100 });

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('select');
      expect(sent.params).toEqual({ selector: '#country', value: 'France', timeout: 100 });

      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: { success: true, selectedValue: 'fr', selectedText: 'France' },
      });
      await promise;
    });

    it('should reject with the actionability error code', async () => {
      const promise = client.click('#button');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: false,
        error: { code: 'ELEMENT_COVERED', message: 'Element button is covered by div.overlay' },
      });

      await expect(promise).rejects.toMatchObject({
        code: 'ELEMENT_COVERED',
        message: 'Element button is covered by div.overlay',
      });
    });
  });

  describe('data extraction methods', () => {
    let client: FoxPilotClient;

    beforeEach(async () => {
      client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
    });

    it('getText() should return text content', async () => {
      const promise = client.getText('#content');

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('getText');

      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: { text: 'Hello World' },
      });

      const result = await promise;
      expect(result.text).toBe('Hello World');
    });

    it('getUrl() should return current URL', async () => {
      const promise = client.getUrl();

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('getUrl');

      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: { url: 'https://example.com' },
      });

      const result = await promise;
      expect(result.url).toBe('https://example.com');
    });

    it('getTitle() should return page title', async () => {
      const promise = client.getTitle();

      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));

      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      expect(sent.method).toBe('getTitle');

      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: { title: 'Example Page' },
      });

      const result = await promise;
      expect(result.title).toBe('Example Page');
    });
  });

  describe('agent tab targeting', () => {
    async function connect(options: ConstructorParameters<typeof FoxPilotClient>[0] = {}) {
      const client = new FoxPilotClient(options);
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
      return client;
    }

    async function lastSent(promise: Promise<unknown>, result?: unknown) {
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: result ?? { success: true },
      });
      await promise;
      return sent;
    }

    it('should not send a tab mode by default', async () => {
      const client = await connect();
      const sent = await lastSent(client.navigate('https://example.com'));
      expect(sent.params).toEqual({ url: 'https://example.com' });
    });

    it('should send the session tab mode with each command', async () => {
      const client = await connect({ tabMode: 'group' });
      const sent = await lastSent(client.click('#button'));
      expect(sent.params).toEqual({ selector: '#button', tabMode: 'group' });
    });

    it('should not send the tab mode with the auth command', async () => {
      await connect({ tabMode: 'window' });
      const auth = JSON.parse(mockWsInstance!.sentMessages[0]!);
      expect(auth.params).toEqual({ token: 'test-token' });
    });

    it('setTabMode() should change the tab mode of the session', async () => {
      const client = await connect();
      client.setTabMode('window');
      expect(client.getTabMode()).toBe('window');
      const sent = await lastSent(client.getUrl(), { url: 'https://example.com' });
      expect(sent.params.tabMode).toBe('window');
    });

    it('should reject an invalid tab mode', () => {
      expect(() => new FoxPilotClient({ tabMode: 'popup' as never })).toThrow(
        'Invalid tab mode: popup',
      );
      const client = new FoxPilotClient();
      expect(() => client.setTabMode('tab' as never)).toThrow('Invalid tab mode');
    });

    it('should send the default tabId of the client', async () => {
      const client = await connect({ tabId: 42 });
      const sent = await lastSent(client.reload());
      expect(sent.params).toEqual({ tabId: 42 });
    });

    it('should let a per-call tabId override the client default', async () => {
      const client = await connect({ tabId: 42 });
      const sent = await lastSent(client.getText('#content', { tabId: 7 }), { text: '' });
      expect(sent.params).toEqual({ selector: '#content', tabId: 7 });
    });

    it('should send tabId with option objects', async () => {
      const client = await connect();
      const sent = await lastSent(client.screenshot({ tabId: 3 }), { dataUrl: 'data:' });
      expect(sent.method).toBe('screenshot');
      expect(sent.params).toEqual({ tabId: 3 });
    });

    it('should send tabId with positional arguments', async () => {
      const client = await connect();
      const sent = await lastSent(client.press('Enter', '#input', { tabId: 5 }));
      expect(sent.params).toEqual({ key: 'Enter', selector: '#input', tabId: 5 });
    });

    it('switchTab() should send switchTab command', async () => {
      const client = await connect();
      const sent = await lastSent(client.switchTab(12), { success: true, tabId: 12 });
      expect(sent.method).toBe('switchTab');
      expect(sent.params).toEqual({ tabId: 12 });
    });

    it('newTab() should send newTab command with the tab mode', async () => {
      const client = await connect({ tabMode: 'group' });
      const sent = await lastSent(client.newTab('https://example.com'), { tabId: 12 });
      expect(sent.method).toBe('newTab');
      expect(sent.params).toEqual({ url: 'https://example.com', tabMode: 'group' });
    });

    it('getTabs() should return tabs with the agent flag', async () => {
      const client = await connect();
      const tabs = [
        {
          id: 1,
          url: 'https://example.com',
          title: 'Example',
          active: false,
          windowId: 2,
          agent: true,
          locked: false,
        },
      ];
      const promise = client.getTabs();
      await lastSent(promise, tabs);
      expect((await promise)[0]!.agent).toBe(true);
    });

    it('should send the default frameId of the client', async () => {
      const client = await connect({ frameId: 7 });
      const sent = await lastSent(client.click('@e1'));
      expect(sent.params).toEqual({ selector: '@e1', frameId: 7 });
    });

    it('should let a per-call frameId override the client default', async () => {
      const client = await connect({ frameId: 7 });
      const sent = await lastSent(client.getText('#content', { frameId: 0 }), { text: '' });
      expect(sent.params).toEqual({ selector: '#content', frameId: 0 });
    });

    it('getFrames() should send getFrames command', async () => {
      const client = await connect();
      const frames = {
        tabId: 4,
        selectedFrameId: 0,
        frames: [{ frameId: 0, parentFrameId: -1, url: 'https://example.com/', selected: true }],
      };
      const promise = client.getFrames({ tabId: 4 });
      const sent = await lastSent(promise, frames);
      expect(sent.method).toBe('getFrames');
      expect(sent.params).toEqual({ tabId: 4 });
      expect(await promise).toEqual(frames);
    });

    it('selectFrame() should send selectFrame command with the frame ID', async () => {
      const client = await connect({ frameId: 3 });
      const sent = await lastSent(client.selectFrame(9), { success: true, tabId: 4, frameId: 9 });
      expect(sent.method).toBe('selectFrame');
      expect(sent.params).toEqual({ frameId: 9 });
    });

    it('getConsole() should send getConsole command with level and clear', async () => {
      const client = await connect();
      const result = {
        tabId: 4,
        messages: [
          { level: 'warn', text: 'careful', url: 'https://example.com/', frameId: 0, timestamp: 1 },
        ],
        dropped: 0,
      };
      const promise = client.getConsole({ level: ['warn', 'error'], clear: true });
      const sent = await lastSent(promise, result);
      expect(sent.method).toBe('getConsole');
      expect(sent.params).toEqual({ level: ['warn', 'error'], clear: true });
      expect(await promise).toEqual(result);
    });

    it('getErrors() should send getErrors command', async () => {
      const client = await connect({ tabId: 4 });
      const result = { tabId: 4, errors: [], dropped: 0 };
      const promise = client.getErrors();
      const sent = await lastSent(promise, result);
      expect(sent.method).toBe('getErrors');
      expect(sent.params).toEqual({ tabId: 4 });
      expect(await promise).toEqual(result);
    });

    it('getConfig() should send getConfig command', async () => {
      const client = await connect();
      const config = {
        tabMode: 'window',
        defaultTabMode: 'window',
        agentTabId: 4,
        agentWindowId: 2,
        agentGroupId: null,
      };
      const promise = client.getConfig();
      const sent = await lastSent(promise, config);
      expect(sent.method).toBe('getConfig');
      expect(await promise).toEqual(config);
    });
  });

  describe('sessions', () => {
    async function connect(
      options: ConstructorParameters<typeof FoxPilotClient>[0] = {},
      authResult: object = {},
    ) {
      const client = new FoxPilotClient(options);
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true, ...authResult },
        });
      }, 10);

      await connectPromise;
      return client;
    }

    function authParams() {
      return JSON.parse(mockWsInstance!.sentMessages[0]!).params;
    }

    afterEach(() => {
      delete process.env.FOX_PILOT_SESSION;
    });

    it('should not send a session name by default', async () => {
      await connect();
      expect(authParams()).toEqual({ token: 'test-token' });
    });

    it('should send the session name with the auth command', async () => {
      await connect({ session: 'agent-1' });
      expect(authParams()).toEqual({ token: 'test-token', session: 'agent-1' });
    });

    it('should read the session name from FOX_PILOT_SESSION', async () => {
      process.env.FOX_PILOT_SESSION = 'from-env';
      await connect();
      expect(authParams().session).toBe('from-env');
    });

    it('should prefer the session option over FOX_PILOT_SESSION', async () => {
      process.env.FOX_PILOT_SESSION = 'from-env';
      await connect({ session: 'from-option' });
      expect(authParams().session).toBe('from-option');
    });

    it('should not send the session name with other commands', async () => {
      const client = await connect({ session: 'agent-1' });
      const promise = client.getUrl();
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBe(2));
      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { url: '' } });
      await promise;
      expect(sent.params).toEqual({});
    });

    it('getSession() should return the session given by the server', async () => {
      const client = await connect({}, { session: 'anonymous:abc' });
      expect(client.getSession()).toBe('anonymous:abc');
      client.disconnect();
      expect(client.getSession()).toBeNull();
    });

    it('getSession() should return null with a server without sessions', async () => {
      const client = await connect();
      expect(client.getSession()).toBeNull();
    });

    it('releaseSession() should send releaseSession command', async () => {
      const client = await connect({ session: 'agent-1' });
      const promise = client.releaseSession();
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBe(2));
      const sent = JSON.parse(mockWsInstance!.sentMessages[1]!);
      mockWsInstance!.receiveMessage({ id: sent.id, success: true, result: { success: true } });
      await promise;
      expect(sent.method).toBe('releaseSession');
      expect(sent.params).toEqual({ forget: true });
    });

    it('should reject with the TAB_LOCKED and TAB_GONE codes', async () => {
      const client = await connect();
      for (const code of ['TAB_LOCKED', 'TAB_GONE']) {
        const promise = client.click('#button');
        await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
        const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
        mockWsInstance!.receiveMessage({
          id: sent.id,
          success: false,
          error: { code, message: code },
        });
        await expect(promise).rejects.toMatchObject({ code });
      }
    });
  });

  describe('containers', () => {
    async function connect(options: ConstructorParameters<typeof FoxPilotClient>[0] = {}) {
      const client = new FoxPilotClient(options);
      const connectPromise = client.connect();
      await vi.waitFor(() => expect(mockWsInstance?.sentMessages.length).toBe(1));
      const auth = JSON.parse(mockWsInstance!.sentMessages[0]!);
      mockWsInstance!.receiveMessage({
        id: auth.id,
        success: true,
        result: { authenticated: true },
      });
      await connectPromise;
      return client;
    }

    async function lastSent(promise: Promise<unknown>, result?: unknown) {
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: result ?? { success: true },
      });
      await promise;
      return sent;
    }

    it('should not send a container by default', async () => {
      const client = await connect();
      const sent = await lastSent(client.navigate('https://example.com'));
      expect(sent.params).toEqual({ url: 'https://example.com' });
    });

    it('should send the session container with each command', async () => {
      const client = await connect({ container: 'Fox Pilot' });
      const sent = await lastSent(client.click('#button'));
      expect(sent.params).toEqual({ selector: '#button', container: 'Fox Pilot' });
    });

    it('should send the container with newTab()', async () => {
      const client = await connect({ container: 'temporary', tabMode: 'group' });
      const sent = await lastSent(client.newTab('https://example.com'), { tabId: 3 });
      expect(sent.params).toEqual({
        url: 'https://example.com',
        tabMode: 'group',
        container: 'temporary',
      });
    });

    it('should not send the container with the auth command', async () => {
      await connect({ container: 'default' });
      const auth = JSON.parse(mockWsInstance!.sentMessages[0]!);
      expect(auth.params).toEqual({ token: 'test-token' });
    });

    it('setContainer() should change the container of the session', async () => {
      const client = await connect();
      client.setContainer('default');
      expect(client.getContainer()).toBe('default');
      const sent = await lastSent(client.getUrl(), { url: 'https://example.com' });
      expect(sent.params.container).toBe('default');

      client.setContainer(undefined);
      const next = await lastSent(client.getUrl(), { url: 'https://example.com' });
      expect(next.params).toEqual({});
    });

    it('should reject an invalid container', () => {
      expect(() => new FoxPilotClient({ container: '' })).toThrow('Invalid container');
      const client = new FoxPilotClient();
      expect(() => client.setContainer('  ')).toThrow('Invalid container');
      expect(() => client.setContainer(42 as never)).toThrow('Invalid container');
    });

    it('getContainers() should send getContainers command', async () => {
      const client = await connect();
      const containers = [
        {
          cookieStoreId: 'firefox-default',
          name: 'default',
          color: null,
          icon: null,
          temporary: false,
        },
        {
          cookieStoreId: 'firefox-container-1',
          name: 'Fox Pilot',
          color: 'orange',
          icon: 'fingerprint',
          temporary: false,
        },
      ];
      const promise = client.getContainers();
      const sent = await lastSent(promise, containers);
      expect(sent.method).toBe('getContainers');
      expect(await promise).toEqual(containers);
    });
  });

  describe('batch', () => {
    async function connect(options: ConstructorParameters<typeof FoxPilotClient>[0] = {}) {
      const client = new FoxPilotClient(options);
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
      return client;
    }

    async function lastSent(promise: Promise<unknown>, result?: unknown) {
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: result ?? { success: true, results: [] },
      });
      await promise;
      return sent;
    }

    const commands = [
      { method: 'navigate', params: { url: 'https://example.com' } },
      { method: 'getTitle' },
    ];

    it('batch() should send all commands in one request', async () => {
      const client = await connect();
      const sent = await lastSent(client.batch(commands));
      expect(mockWsInstance!.sentMessages).toHaveLength(2);
      expect(sent.method).toBe('batch');
      expect(sent.params).toEqual({ commands });
    });

    it('batch() should send stopOnError and the target tab', async () => {
      const client = await connect({ tabMode: 'group' });
      const sent = await lastSent(client.batch(commands, { stopOnError: true, tabId: 4 }));
      expect(sent.params).toEqual({ commands, stopOnError: true, tabId: 4, tabMode: 'group' });
    });

    it('batch() should return the results', async () => {
      const client = await connect();
      const result = {
        success: false,
        results: [
          { index: 0, method: 'navigate', success: true, result: { success: true, tabId: 3 } },
          {
            index: 1,
            method: 'getTitle',
            success: false,
            error: { code: 'TAB_NOT_FOUND', message: 'Tab not found' },
          },
        ],
      };
      const promise = client.batch(commands);
      await lastSent(promise, result);
      expect(await promise).toEqual(result);
    });

    it('batch() should reject commands without a method', async () => {
      const client = await connect();
      await expect(client.batch([{ method: '' }])).rejects.toThrow(
        'Invalid batch command at index 0',
      );
      await expect(client.batch({} as never)).rejects.toThrow('array of commands');
      expect(mockWsInstance!.sentMessages).toHaveLength(1);
    });
  });

  describe('security options', () => {
    const ENV_KEYS = [
      'FOX_PILOT_ALLOWED_DOMAINS',
      'FOX_PILOT_CONTENT_BOUNDARIES',
      'FOX_PILOT_POLICY',
    ];

    afterEach(() => {
      for (const key of ENV_KEYS) {
        delete process.env[key];
      }
    });

    async function connect(options: ConstructorParameters<typeof FoxPilotClient>[0] = {}) {
      const client = new FoxPilotClient(options);
      const connectPromise = client.connect();
      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());
      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);
      await connectPromise;
      return client;
    }

    async function lastSent(promise: Promise<unknown>, result?: unknown) {
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: result ?? { success: true },
      });
      await promise;
      return sent;
    }

    it('should not send security options by default', async () => {
      const client = await connect();
      const sent = await lastSent(client.getText('main'), { text: '' });
      expect(sent.params).toEqual({ selector: 'main' });
    });

    it('should send the security options with each command', async () => {
      const client = await connect({
        allowedDomains: ['example.com'],
        contentBoundaries: true,
        policy: { evaluate: 'deny' },
      });
      const sent = await lastSent(client.navigate('https://example.com'));
      expect(sent.params).toEqual({
        url: 'https://example.com',
        allowedDomains: ['example.com'],
        contentBoundaries: true,
        policy: { evaluate: 'deny' },
      });
    });

    it('should not send the security options with the auth command', async () => {
      await connect({ allowedDomains: ['example.com'] });
      const auth = JSON.parse(mockWsInstance!.sentMessages[0]!);
      expect(auth.params).toEqual({ token: 'test-token' });
    });

    it('should read the security options from the environment', async () => {
      process.env.FOX_PILOT_ALLOWED_DOMAINS = 'example.com, example.org';
      process.env.FOX_PILOT_CONTENT_BOUNDARIES = '1';
      process.env.FOX_PILOT_POLICY = 'evaluate=confirm,upload=deny';
      const client = await connect();
      expect(client.getSecurityOptions()).toEqual({
        allowedDomains: ['example.com', 'example.org'],
        contentBoundaries: true,
        policy: { evaluate: 'confirm', upload: 'deny' },
      });
    });

    it('should prefer the explicit options over the environment', () => {
      process.env.FOX_PILOT_ALLOWED_DOMAINS = 'example.com';
      process.env.FOX_PILOT_CONTENT_BOUNDARIES = 'true';
      const client = new FoxPilotClient({
        allowedDomains: ['example.org'],
        contentBoundaries: false,
      });
      expect(client.getSecurityOptions()).toMatchObject({
        allowedDomains: ['example.org'],
        contentBoundaries: false,
      });
    });

    it('should reject an invalid policy', () => {
      expect(() => new FoxPilotClient({ policy: { evaluate: 'maybe' as never } })).toThrow(
        'Invalid policy for evaluate',
      );
      process.env.FOX_PILOT_POLICY = 'download=deny';
      expect(() => new FoxPilotClient()).toThrow('Invalid policy action: download');
    });

    it('getSecurityConfig() should send getSecurityConfig command', async () => {
      const client = await connect();
      const config = {
        allDomainsAllowed: true,
        allowedDomains: [],
        contentBoundaries: false,
        policy: { evaluate: 'allow', upload: 'allow', newDomain: 'allow' },
        confirmationTimeout: 20000,
      };
      const promise = client.getSecurityConfig();
      const sent = await lastSent(promise, config);
      expect(sent.method).toBe('getSecurityConfig');
      expect(await promise).toEqual(config);
    });
  });

  describe('security option parsers', () => {
    it('parseDomainList() should split on commas, spaces and new lines', () => {
      expect(parseDomainList('a.com, b.com\nc.com  d.com,')).toEqual([
        'a.com',
        'b.com',
        'c.com',
        'd.com',
      ]);
    });

    it('parsePolicy() should parse action=decision pairs', () => {
      expect(parsePolicy('evaluate=deny, upload=confirm,newDomain=allow')).toEqual({
        evaluate: 'deny',
        upload: 'confirm',
        newDomain: 'allow',
      });
      expect(parsePolicy('')).toEqual({});
      expect(() => parsePolicy('evaluate')).toThrow('Invalid policy for evaluate');
    });

    it('getSecurityOptionsFromEnv() should read the given environment', () => {
      expect(getSecurityOptionsFromEnv({ FOX_PILOT_CONTENT_BOUNDARIES: 'no' })).toEqual({
        contentBoundaries: false,
      });
      expect(getSecurityOptionsFromEnv({})).toEqual({});
    });
  });

  describe('event handling', () => {
    it('on() should register event handlers', async () => {
      const client = new FoxPilotClient();
      const handler = vi.fn();

      client.on('pageLoad', handler);

      const connectPromise = client.connect();
      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;

      // Simulate event from server
      mockWsInstance!.receiveMessage({
        event: 'pageLoad',
        data: { url: 'https://example.com' },
      });

      expect(handler).toHaveBeenCalledWith({ url: 'https://example.com' });
    });
  });

  describe('waits', () => {
    async function connect() {
      const client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
      return client;
    }

    async function lastSent(promise: Promise<unknown>, result?: unknown) {
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: result ?? { success: true },
      });
      await promise;
      return sent;
    }

    it('navigate() should send waitUntil and timeout', async () => {
      const client = await connect();
      const result = { success: true, tabId: 3, url: 'https://example.com/', title: 'Example' };
      const promise = client.navigate('https://example.com', {
        waitUntil: 'domcontentloaded',
        timeout: 10000,
      });
      const sent = await lastSent(promise, result);

      expect(sent.params).toEqual({
        url: 'https://example.com',
        waitUntil: 'domcontentloaded',
        timeout: 10000,
      });
      expect(await promise).toEqual(result);
    });

    it('back(), forward() and reload() should send waitUntil', async () => {
      const client = await connect();
      for (const method of ['back', 'forward', 'reload'] as const) {
        const sent = await lastSent(client[method]({ waitUntil: 'commit' }));
        expect(sent).toMatchObject({ method, params: { waitUntil: 'commit' } });
      }
    });

    it('waitForSelector() should send the state', async () => {
      const client = await connect();
      const sent = await lastSent(client.waitForSelector('.spinner', 5000, { state: 'hidden' }));

      expect(sent).toMatchObject({
        method: 'waitForSelector',
        params: { selector: '.spinner', timeout: 5000, state: 'hidden' },
      });
    });

    it('waitForUrl() should send a glob or a RegExp as a string', async () => {
      const client = await connect();

      let sent = await lastSent(client.waitForUrl('**/dashboard', { timeout: 5000 }));
      expect(sent).toMatchObject({
        method: 'waitForUrl',
        params: { url: '**/dashboard', timeout: 5000 },
      });

      sent = await lastSent(client.waitForUrl(/\/items\/\d+/i));
      expect(sent.params.url).toBe('/\\/items\\/\\d+/i');
    });

    it('waitForLoadState() should send the state', async () => {
      const client = await connect();
      const sent = await lastSent(client.waitForLoadState('networkidle'));

      expect(sent).toMatchObject({ method: 'waitForLoadState', params: { state: 'networkidle' } });
    });

    it('waitForLoadState() should wait for "load" by default', async () => {
      const client = await connect();
      const sent = await lastSent(client.waitForLoadState());

      expect(sent.params.state).toBe('load');
    });

    it('waitForFunction() should send the code and return the value', async () => {
      const client = await connect();
      const promise = client.waitForFunction<number>('window.items.length', { polling: 200 });
      const sent = await lastSent(promise, { success: true, value: 3 });

      expect(sent).toMatchObject({
        method: 'waitForFunction',
        params: { code: 'window.items.length', polling: 200 },
      });
      expect((await promise).value).toBe(3);
    });

    it('should wait longer than the timeout of the command', async () => {
      vi.useFakeTimers();
      try {
        const client = new FoxPilotClient();
        (client as unknown as { ws: unknown }).ws = { send: vi.fn() };

        const promise = client.waitForFunction('false', { timeout: 60000 });
        const state = { error: undefined as unknown };
        promise.catch((error) => (state.error = error));

        await vi.advanceTimersByTimeAsync(60000);
        expect(state.error).toBeUndefined();

        await vi.advanceTimersByTimeAsync(10000);
        expect(state.error).toBeInstanceOf(Error);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('getRequestTimeout', () => {
    it('should use 30 s and a margin by default', () => {
      expect(getRequestTimeout()).toBe(36000);
      expect(getRequestTimeout({ selector: '#a' })).toBe(36000);
    });

    it('should use the timeout or the duration of the command', () => {
      expect(getRequestTimeout({ timeout: 60000 })).toBe(66000);
      expect(getRequestTimeout({ ms: 45000 })).toBe(51000);
      expect(getRequestTimeout({ timeout: 2000 })).toBe(36000);
    });

    it('should use the sum of the durations of the commands of a batch', () => {
      expect(getRequestTimeout({ commands: [] })).toBe(36000);
      expect(
        getRequestTimeout({
          commands: [
            { method: 'navigate', params: { url: 'https://example.com' } },
            { method: 'wait', params: { ms: 5000 } },
            { method: 'getTitle' },
          ],
        }),
      ).toBe(71000);
    });
  });

  describe('serializeUrlPattern', () => {
    it('should keep strings and convert RegExps', () => {
      expect(serializeUrlPattern('**/login')).toBe('**/login');
      expect(serializeUrlPattern(/login$/i)).toBe('/login$/i');
    });
  });

  describe('snapshots and observe', () => {
    async function connect() {
      const client = new FoxPilotClient();
      const connectPromise = client.connect();

      await vi.waitFor(() => expect(mockWsInstance).not.toBeNull());

      setTimeout(() => {
        const authMessage = JSON.parse(mockWsInstance!.sentMessages[0]!);
        mockWsInstance!.receiveMessage({
          id: authMessage.id,
          success: true,
          result: { authenticated: true },
        });
      }, 10);

      await connectPromise;
      return client;
    }

    async function lastSent(promise: Promise<unknown>, result?: unknown) {
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: true,
        result: result ?? { success: true },
      });
      await promise;
      return sent;
    }

    it('snapshot() should send the delta option and return the delta', async () => {
      const client = await connect();
      const delta = { added: ['button "Close" [ref=@e9]'], removed: [], changed: [] };
      const promise = client.snapshot({ interactive: true, delta: true });
      const sent = await lastSent(promise, {
        tree: [],
        text: '+ button "Close" [ref=@e9]',
        refCount: 4,
        delta,
      });

      expect(sent.params).toEqual({ interactive: true, delta: true });
      expect((await promise).delta).toEqual(delta);
    });

    it('click() should send the observe option and return the observed changes', async () => {
      const client = await connect();
      const observed = {
        added: ['dialog "Cart" [ref=@e12]'],
        removed: [],
        changed: [],
        text: '+ dialog "Cart" [ref=@e12]',
      };
      const promise = client.click('@e4', { observe: { interactive: true } });
      const sent = await lastSent(promise, { success: true, observed });

      expect(sent.params).toEqual({ selector: '@e4', observe: { interactive: true } });
      expect((await promise).observed).toEqual(observed);
    });

    it('press() should send the observe option', async () => {
      const client = await connect();
      const sent = await lastSent(client.press('Enter', '#search', { observe: true }));

      expect(sent.params).toEqual({ key: 'Enter', selector: '#search', observe: true });
    });

    it('should reject a stale ref with STALE_REF', async () => {
      const client = await connect();
      const promise = client.click('@e3');
      await vi.waitFor(() => expect(mockWsInstance!.sentMessages.length).toBeGreaterThan(1));
      const sent = JSON.parse(mockWsInstance!.sentMessages.at(-1)!);
      mockWsInstance!.receiveMessage({
        id: sent.id,
        success: false,
        error: { code: 'STALE_REF', message: 'Ref @e3 is not from the current page' },
      });

      await expect(promise).rejects.toMatchObject({ code: 'STALE_REF' });
    });
  });
});
