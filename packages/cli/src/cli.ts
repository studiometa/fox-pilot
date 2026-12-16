/**
 * Fox Pilot CLI
 *
 * Command-line interface for browser automation via Firefox.
 * Inspired by agent-browser for a simple, AI-friendly CLI experience.
 *
 * @example
 * fox-pilot open https://example.com
 * fox-pilot snapshot -i
 * fox-pilot click @e2
 * fox-pilot fill @e3 "hello@test.com"
 * fox-pilot screenshot /tmp/page.png
 */

// =============================================================================
// Node Version Check
// =============================================================================

const MIN_NODE_VERSION = 24;
const nodeVersion = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);

if (nodeVersion < MIN_NODE_VERSION) {
  console.error(`✗ Node.js ${MIN_NODE_VERSION}+ is required (current: ${process.versions.node})\n`);
  console.error(
    `Fox Pilot uses modern JavaScript features that require Node.js ${MIN_NODE_VERSION}+:`,
  );
  console.error(`  - Native WebSocket client (no external dependencies)`);
  console.error(`  - Import attributes for JSON modules`);
  console.error(`\nUpgrade Node.js: https://nodejs.org/`);
  process.exit(1);
}

// =============================================================================
// Imports
// =============================================================================

import { parseArgs, parseGlobalOptions, applySecurityFlags, getBuiltinCommand } from './args.ts';
import { commands } from './commands/index.ts';
import { configureClient, disconnect } from './client.ts';
import { getDefaultSessionName, resolveSessionName } from './session.ts';
import { setOutputJson, error, formatError } from './output.ts';

// =============================================================================
// Main
// =============================================================================

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const { args, flags } = parseArgs(argv);

  setOutputJson(Boolean(flags.json));
  applySecurityFlags(flags);

  const command = args[0];
  const commandArgs = args.slice(1);

  // The global options apply to all commands, the MCP server included
  try {
    configureClient({
      ...parseGlobalOptions(flags),
      session: resolveSessionName(flags.session, undefined, getDefaultSessionName(command)),
    });
  } catch (err) {
    error(err instanceof Error ? err.message : 'Invalid options');
  }

  const builtin = getBuiltinCommand(command, flags);
  if (builtin) {
    await commands[builtin]?.([], {});
    process.exit(0);
  }

  // getBuiltinCommand() runs help when there is no command
  const handler = command ? commands[command] : undefined;
  if (!handler) {
    error(`Unknown command: ${command}. Run 'fox-pilot help' for usage.`);
  }

  try {
    await handler(commandArgs, flags);
  } catch (err) {
    error(formatError(err));
  } finally {
    disconnect();
    // Commands can set process.exitCode (for example batch with failures)
    process.exit();
  }
}

main();
