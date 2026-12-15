/**
 * CLI Session Name
 */

/**
 * Session name of the CLI when no name is given. Each CLI invocation is a new
 * connection, so the CLI always uses a named session: the invocations share
 * the same agent tab.
 */
export const DEFAULT_CLI_SESSION = 'cli';

/**
 * Session name of the MCP server (`fox-pilot mcp`) when no name is given, so
 * that the MCP server does not share the agent tab of the CLI commands.
 */
export const DEFAULT_MCP_SESSION = 'mcp';

/**
 * Get the default session name of a CLI command
 */
export function getDefaultSessionName(command: string | undefined): string {
  return command === 'mcp' ? DEFAULT_MCP_SESSION : DEFAULT_CLI_SESSION;
}

/**
 * Resolve the session name: --session flag > FOX_PILOT_SESSION > default
 * ("cli", or "mcp" for the MCP server)
 */
export function resolveSessionName(
  flag?: string | boolean,
  env: string | undefined = process.env.FOX_PILOT_SESSION,
  defaultName: string = DEFAULT_CLI_SESSION
): string {
  if (typeof flag === 'string' && flag !== '') {
    return flag;
  }
  if (env) {
    return env;
  }
  return defaultName;
}
