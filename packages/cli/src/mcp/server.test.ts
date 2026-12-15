import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { FoxPilotClient } from '@fox-pilot/client';
import { ClientProvider, createMcpServer } from './server.ts';
import { tools, getResultError } from './tools.ts';

/**
 * Fake client: each method resolves to a result that names the call
 */
function createFakeClient() {
  const fake = {
    connect: vi.fn(async () => null),
    disconnect: vi.fn(),
    isConnected: vi.fn(() => true),
    navigate: vi.fn(async (_url: string, _options?: object) => ({ success: true, tabId: 7 })),
    snapshot: vi.fn(async (_options?: object) => ({
      tree: {},
      text: '- button "Submit" [ref=@e1]',
      refCount: 1,
    })),
    click: vi.fn(async (_selector: string, _options?: object) => ({ success: true })),
    fill: vi.fn(async (_selector: string, _text: string, _options?: object) => ({ success: true })),
    check: vi.fn(async () => ({ success: true, checked: true })),
    uncheck: vi.fn(async () => ({ success: true, checked: false })),
    getUrl: vi.fn(async () => ({ url: 'https://example.com/' })),
    getTitle: vi.fn(async () => ({ title: 'Example' })),
    getText: vi.fn(async () => ({ text: 'Hello' })),
    screenshot: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,iVBORw0KGgo=' })),
    findByRole: vi.fn(async () => ({ ref: '@e4', role: 'button', name: 'Submit', count: 1 })),
    wait: vi.fn(async () => ({ success: true })),
    waitForText: vi.fn(async () => ({ success: true, found: true })),
    batch: vi.fn(async () => ({ success: false, results: [] })),
  };
  return fake;
}

async function connect(fake: ReturnType<typeof createFakeClient>) {
  const provider = new ClientProvider(() => fake as unknown as FoxPilotClient);
  const server = createMcpServer(provider, '1.2.3');
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return { client, server, provider };
}

function text(result: Awaited<ReturnType<Client['callTool']>>): string {
  const content = result.content as Array<{ type: string; text?: string }>;
  return content.map((item) => item.text ?? '').join('');
}

describe('MCP server', () => {
  let fake: ReturnType<typeof createFakeClient>;

  beforeEach(() => {
    fake = createFakeClient();
  });

  it('gives its name, version and instructions', async () => {
    const { client } = await connect(fake);
    expect(client.getServerVersion()).toMatchObject({ name: 'fox-pilot', version: '1.2.3' });
    expect(client.getInstructions()).toContain('browser_snapshot');
  });

  it('lists all the tools with an input schema', async () => {
    const { client } = await connect(fake);
    const { tools: listed } = await client.listTools();

    expect(listed.map((tool) => tool.name)).toEqual(tools.map((tool) => tool.name));
    const navigate = listed.find((tool) => tool.name === 'browser_navigate')!;
    expect(navigate.inputSchema.required).toEqual(['url']);
    expect(navigate.annotations?.readOnlyHint).toBe(false);
    const snapshot = listed.find((tool) => tool.name === 'browser_snapshot')!;
    expect(snapshot.annotations?.readOnlyHint).toBe(true);
  });

  it('has unique tool names that MCP clients accept', () => {
    const names = tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) {
      expect(name).toMatch(/^[a-z_]{1,64}$/);
    }
  });

  it('connects to Fox Pilot on the first tool call only', async () => {
    const { client } = await connect(fake);
    expect(fake.connect).not.toHaveBeenCalled();

    await client.callTool({ name: 'browser_click', arguments: { selector: '@e1' } });
    await client.callTool({ name: 'browser_click', arguments: { selector: '@e2' } });

    expect(fake.connect).toHaveBeenCalledTimes(1);
    expect(fake.click).toHaveBeenNthCalledWith(2, '@e2', { tabId: undefined });
  });

  it('adds https:// to URLs without a protocol', async () => {
    const { client } = await connect(fake);

    await client.callTool({ name: 'browser_navigate', arguments: { url: 'example.com' } });
    await client.callTool({
      name: 'browser_navigate',
      arguments: { url: 'localhost:3000', tabId: 3 },
    });
    await client.callTool({
      name: 'browser_navigate',
      arguments: { url: 'http://localhost:3000' },
    });

    expect(fake.navigate.mock.calls.map((call) => call[0])).toEqual([
      'https://example.com',
      'https://localhost:3000',
      'http://localhost:3000',
    ]);
    expect(fake.navigate.mock.calls[1]![1]).toEqual({ tabId: 3 });
  });

  it('returns the snapshot as text', async () => {
    const { client } = await connect(fake);
    const result = await client.callTool({
      name: 'browser_snapshot',
      arguments: { interactive: true },
    });

    expect(text(result)).toBe('- button "Submit" [ref=@e1]');
    expect(fake.snapshot).toHaveBeenCalledWith({ interactive: true });
  });

  it('returns the screenshot as an image', async () => {
    const { client } = await connect(fake);
    const result = await client.callTool({ name: 'browser_screenshot', arguments: {} });

    expect(result.content).toEqual([
      { type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' },
    ]);
  });

  it('returns the URL and title with browser_page_info', async () => {
    const { client } = await connect(fake);
    const result = await client.callTool({ name: 'browser_page_info', arguments: {} });

    expect(JSON.parse(text(result))).toEqual({ url: 'https://example.com/', title: 'Example' });
  });

  it('maps browser_find and browser_set_checked to the client methods', async () => {
    const { client } = await connect(fake);

    const found = await client.callTool({
      name: 'browser_find',
      arguments: { by: 'role', value: 'button', name: 'Submit' },
    });
    await client.callTool({ name: 'browser_set_checked', arguments: { selector: '#a' } });
    await client.callTool({
      name: 'browser_set_checked',
      arguments: { selector: '#b', checked: false },
    });

    expect(JSON.parse(text(found)).ref).toBe('@e4');
    expect(fake.findByRole).toHaveBeenCalledWith('button', {
      name: 'Submit',
      index: undefined,
      tabId: undefined,
    });
    expect(fake.check).toHaveBeenCalledWith('#a', { tabId: undefined });
    expect(fake.uncheck).toHaveBeenCalledWith('#b', { tabId: undefined });
  });

  it('asks for exactly one condition in browser_wait_for', async () => {
    const { client } = await connect(fake);

    const none = await client.callTool({ name: 'browser_wait_for', arguments: {} });
    const both = await client.callTool({
      name: 'browser_wait_for',
      arguments: { text: 'a', ms: 10 },
    });
    const ok = await client.callTool({ name: 'browser_wait_for', arguments: { text: 'Welcome' } });

    expect(none.isError).toBe(true);
    expect(both.isError).toBe(true);
    expect(ok.isError).toBeFalsy();
    expect(fake.waitForText).toHaveBeenCalledWith('Welcome', 25000, { tabId: undefined });
  });

  it('reports the errors that a command returns in its result', async () => {
    fake.click.mockResolvedValueOnce({
      error: { code: 'ELEMENT_NOT_FOUND', message: 'Element not found: @e9' },
    } as never);
    const { client } = await connect(fake);

    const result = await client.callTool({ name: 'browser_click', arguments: { selector: '@e9' } });

    expect(result.isError).toBe(true);
    expect(text(result)).toBe('Element not found: @e9 (ELEMENT_NOT_FOUND)');
  });

  it('reports thrown errors with their code', async () => {
    fake.click.mockRejectedValueOnce(
      Object.assign(new Error('Tab not found: 5'), { code: 'TAB_NOT_FOUND' }),
    );
    const { client } = await connect(fake);

    const result = await client.callTool({
      name: 'browser_click',
      arguments: { selector: '#a', tabId: 5 },
    });

    expect(result.isError).toBe(true);
    expect(text(result)).toBe('Tab not found: 5 (TAB_NOT_FOUND)');
  });

  it('reports connection failures and tries again on the next call', async () => {
    fake.connect.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const { client } = await connect(fake);

    const failed = await client.callTool({ name: 'browser_click', arguments: { selector: '#a' } });
    const retried = await client.callTool({ name: 'browser_click', arguments: { selector: '#a' } });

    expect(failed.isError).toBe(true);
    expect(text(failed)).toContain('Failed to connect to Fox Pilot');
    expect(retried.isError).toBeFalsy();
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });

  it('connects again when the connection is closed', async () => {
    const { client } = await connect(fake);
    await client.callTool({ name: 'browser_click', arguments: { selector: '#a' } });

    fake.isConnected.mockReturnValue(false);
    await client.callTool({ name: 'browser_click', arguments: { selector: '#a' } });

    expect(fake.disconnect).toHaveBeenCalled();
    expect(fake.connect).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid arguments', async () => {
    const { client } = await connect(fake);
    const result = await client.callTool({ name: 'browser_click', arguments: {} });

    expect(result.isError).toBe(true);
    expect(fake.click).not.toHaveBeenCalled();
  });

  it('runs a batch and marks it as an error when a command fails', async () => {
    const { client } = await connect(fake);
    const commands = [
      { method: 'navigate', params: { url: 'https://example.com' } },
      { method: 'getTitle' },
    ];

    const result = await client.callTool({
      name: 'browser_batch',
      arguments: { commands, stopOnError: true },
    });

    expect(fake.batch).toHaveBeenCalledWith(commands, { stopOnError: true, tabId: undefined });
    expect(result.isError).toBe(true);
  });
});

describe('getResultError', () => {
  it('reads the error of a result', () => {
    expect(getResultError({ success: true })).toBeNull();
    expect(getResultError(null)).toBeNull();
    expect(getResultError({ error: 'Upload needs user interaction' })).toBe(
      'Upload needs user interaction',
    );
    expect(getResultError({ error: { message: 'Boom' } })).toBe('Boom');
    expect(getResultError({ error: { code: 'TIMEOUT', message: 'Too slow' } })).toBe(
      'Too slow (TIMEOUT)',
    );
  });
});
