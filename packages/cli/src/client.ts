/**
 * CLI Client Connection
 */

import { FoxPilotClient } from '@fox-pilot/client';
import type { ClientOptions, FoxPilotError } from '@fox-pilot/client';
import { error } from './output.ts';

let client: FoxPilotClient | null = null;
let clientOptions: ClientOptions = {};

/**
 * Set the options of the client (for example from --tab-mode and --tab-id)
 */
export function configureClient(options: ClientOptions): void {
  clientOptions = { ...options };
}

/**
 * Get the options of the client (global options and session name)
 */
export function getClientOptions(): ClientOptions {
  return { ...clientOptions };
}

export async function getClient(): Promise<FoxPilotClient> {
  if (client) {
    return client;
  }

  client = new FoxPilotClient(clientOptions);

  try {
    await client.connect();
    return client;
  } catch (err) {
    error(formatConnectionError(err));
  }
}

/**
 * Describe a connection error, with the steps to fix it
 */
export function formatConnectionError(err: unknown): string {
  const message = err instanceof Error ? err.message : 'Unknown error';

  if ((err as FoxPilotError | undefined)?.code === 'AUTH_FAILED') {
    return (
      `Failed to connect to Fox Pilot: the token is invalid (${message})\n\n` +
      `Set FOX_PILOT_TOKEN (or --token) to the token of the native host. On the machine\n` +
      `where Firefox runs, the token is in ~/.config/fox-pilot/config.json\n` +
      `(%APPDATA%\\fox-pilot\\config.json on Windows).`
    );
  }

  return (
    `Failed to connect to Fox Pilot: ${message}\n\n` +
    `Troubleshooting:\n` +
    `  1. Run 'fox-pilot install' to install the native messaging host\n` +
    `  2. Install the Firefox extension: https://addons.mozilla.org/firefox/addon/fox-pilot/\n` +
    `  3. Make sure Firefox is running with the extension enabled`
  );
}

export function disconnect(): void {
  if (client) {
    client.disconnect();
    client = null;
  }
}
