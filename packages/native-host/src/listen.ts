/**
 * Address of the WebSocket server
 *
 * - `FOX_PILOT_BIND`: address to listen on (default: 127.0.0.1). Set a
 *   Tailscale IP to let agents on other machines of the tailnet connect.
 * - `FOX_PILOT_PORT`: port to listen on (default: 9222).
 */

export const DEFAULT_BIND = '127.0.0.1';
export const DEFAULT_PORT = 9222;

export interface ListenOptions {
  hostname: string;
  port: number;
}

/**
 * Read the address of the WebSocket server from the environment
 * @throws Error when FOX_PILOT_PORT is not a port number
 */
export function getListenOptions(
  env: Record<string, string | undefined> = process.env,
): ListenOptions {
  const hostname = env.FOX_PILOT_BIND?.trim() || DEFAULT_BIND;

  const rawPort = env.FOX_PILOT_PORT?.trim();
  let port = DEFAULT_PORT;
  if (rawPort) {
    port = /^\d+$/.test(rawPort) ? Number(rawPort) : Number.NaN;
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new Error(`Invalid FOX_PILOT_PORT: ${rawPort}. Use a port number from 1 to 65535`);
    }
  }

  return { hostname, port };
}

/**
 * Check if an address only accepts connections from the same machine
 */
export function isLoopbackAddress(hostname: string): boolean {
  const host = hostname.toLowerCase().replaceAll(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Format the WebSocket URL of the server, for the logs
 */
export function formatServerUrl({ hostname, port }: ListenOptions): string {
  const host = hostname.includes(':') && !hostname.startsWith('[') ? `[${hostname}]` : hostname;
  return `ws://${host}:${port}`;
}

/**
 * Warning to log when the server listens on an address that other machines
 * can reach, null for a loopback address
 */
export function getExposureWarning(options: ListenOptions): string | null {
  if (isLoopbackAddress(options.hostname)) {
    return null;
  }
  return (
    `Warning: the WebSocket server listens on ${options.hostname}, not on a loopback address. ` +
    'Other machines that reach this address can connect with the token and control Firefox. ' +
    'Limit who can reach the port (for example with a Tailscale ACL).'
  );
}
