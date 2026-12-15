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
 * Resolve the session name: --session flag > FOX_PILOT_SESSION > "cli"
 */
export function resolveSessionName(
  flag: string | boolean | undefined,
  env: string | undefined = process.env.FOX_PILOT_SESSION
): string {
  if (typeof flag === 'string' && flag !== '') {
    return flag;
  }
  if (env) {
    return env;
  }
  return DEFAULT_CLI_SESSION;
}
