/**
 * MCP Command
 *
 * Start a stdio MCP server that exposes the Fox Pilot commands as tools.
 */

import { VERSION } from './help.ts';

export async function mcp(): Promise<void> {
  // Load the MCP SDK only for this command
  const { startMcpServer } = await import('../mcp/server.ts');
  await startMcpServer(VERSION);
}
