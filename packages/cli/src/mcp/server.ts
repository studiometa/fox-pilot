/**
 * Fox Pilot MCP Server
 *
 * Expose the Fox Pilot commands as MCP tools over stdio. The server connects
 * to the native host when a tool is called for the first time, and connects
 * again after the connection is lost.
 *
 * stdout carries the MCP protocol: write logs to stderr only.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { FoxPilotClient } from '@fox-pilot/client';
import type { ClientOptions } from '@fox-pilot/client';
import { tools, errorResult } from './tools.ts';

export const MCP_INSTRUCTIONS = [
  'Fox Pilot controls the Firefox browser of the user.',
  'The agent works in its own tab (the agent tab), which Fox Pilot opens when necessary: it does not change the tabs of the user.',
  'Workflow: browser_navigate, then browser_snapshot (interactive: true) to get element refs (@e1, @e2, ...),',
  'then act with the refs (browser_click, browser_fill, ...). Take a new snapshot after the page changes.',
  'Use browser_batch to run several known steps in one call.',
].join(' ');

const CONNECTION_HELP =
  'Check that Firefox is running with the Fox Pilot extension enabled, and that the native host is installed (run "fox-pilot install").';

/**
 * Give a connected client, and create a new one after a connection error
 */
export class ClientProvider {
  private client: FoxPilotClient | null = null;
  private connecting: Promise<FoxPilotClient> | null = null;

  constructor(private readonly createClient: () => FoxPilotClient = () => new FoxPilotClient()) {}

  async get(): Promise<FoxPilotClient> {
    if (this.client && !this.client.isConnected()) {
      this.reset();
    }
    if (this.client) {
      return this.client;
    }
    if (!this.connecting) {
      this.connecting = (async () => {
        const client = this.createClient();
        await client.connect();
        this.client = client;
        return client;
      })().finally(() => {
        this.connecting = null;
      });
    }
    return this.connecting;
  }

  /**
   * Forget the client, so that the next call connects again
   */
  reset(): void {
    this.client?.disconnect();
    this.client = null;
  }
}

function isConnectionError(message: string): boolean {
  return /connection closed|not connected|authentication failed|websocket|ECONNREFUSED/i.test(
    message,
  );
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  // A WebSocket error event can have an empty message
  if (err && typeof err === 'object' && 'message' in err && err.message) {
    return String(err.message);
  }
  return 'Unknown error';
}

/**
 * Create an MCP server with all the Fox Pilot tools
 */
export function createMcpServer(provider: ClientProvider, version: string): McpServer {
  const server = new McpServer(
    { name: 'fox-pilot', title: 'Fox Pilot', version },
    { instructions: MCP_INSTRUCTIONS },
  );

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      },
      async (args: Record<string, unknown>): Promise<CallToolResult> => {
        let client: FoxPilotClient;
        try {
          client = await provider.get();
        } catch (err) {
          return errorResult(
            `Failed to connect to Fox Pilot: ${getErrorMessage(err)}. ${CONNECTION_HELP}`,
          );
        }

        try {
          return await tool.run(client, args as never);
        } catch (err) {
          const message = getErrorMessage(err);
          const code =
            err && typeof err === 'object' && 'code' in err && err.code
              ? ` (${String(err.code)})`
              : '';
          if (isConnectionError(message)) {
            provider.reset();
          }
          return errorResult(`${message}${code}`);
        }
      },
    );
  }

  return server;
}

/**
 * Start the MCP server on stdio. Resolve when the client closes the stream.
 * @param options - Options of the Fox Pilot client: session name, tab mode,
 *   container...
 */
export async function startMcpServer(version: string, options: ClientOptions = {}): Promise<void> {
  const provider = new ClientProvider(() => new FoxPilotClient(options));
  const server = createMcpServer(provider, version);
  const transport = new StdioServerTransport();

  const closed = new Promise<void>((resolve) => {
    // The MCP SDK transport has no addEventListener().
    // oxlint-disable-next-line unicorn/prefer-add-event-listener
    transport.onclose = () => resolve();
    process.stdin.on('end', () => resolve());
    process.stdin.on('close', () => resolve());
  });

  await server.connect(transport);
  const session = options.session ? ` (session: ${options.session})` : '';
  console.error(`[Fox Pilot] MCP server ${version} running on stdio${session}`);

  await closed;
  provider.reset();
  await server.close();
}
