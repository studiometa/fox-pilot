/**
 * Information that the native host sends to the extension when it starts, for
 * the extension popup: the version of the host and the address of its
 * WebSocket server.
 */

import packageJson from '../package.json';
import { formatServerUrl, type ListenOptions } from './listen.ts';

/** Version of the native host package */
export const HOST_VERSION: string = packageJson.version;

export type HostInfoMessage = {
  type: 'hostInfo';
  version: string;
  endpoint: string;
};

/**
 * Create the hostInfo message for the extension
 * @param {ListenOptions} listen - Address of the WebSocket server
 * @param {string} [version] - Version of the native host
 * @returns {HostInfoMessage}
 */
export function createHostInfoMessage(
  listen: ListenOptions,
  version: string = HOST_VERSION,
): HostInfoMessage {
  return { type: 'hostInfo', version, endpoint: formatServerUrl(listen) };
}
