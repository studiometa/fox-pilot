/**
 * MCP Command
 *
 * Start a stdio MCP server that exposes the Fox Pilot commands as tools. The
 * server uses the global options of the CLI (--session, default "mcp",
 * --tab-mode, --tab-id, --container, --frame).
 */

import { getClientOptions } from '../client.ts';
import { VERSION } from './help.ts';

export async function mcp(): Promise<void> {
  // Load the MCP SDK only for this command
  const { startMcpServer } = await import('../mcp/server.ts');
  await startMcpServer(VERSION, getClientOptions());
}
