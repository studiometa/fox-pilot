/**
 * Fox Pilot - Client sessions
 *
 * Each WebSocket client works in a session. The native host sends the session
 * ID with each message to the extension, and the extension gives each session
 * its own agent tab.
 *
 * - A client can give a session name when it authenticates. Several
 *   connections (for example CLI invocations in different processes) can use
 *   the same name and share the same agent tab.
 * - A client without a session name gets an anonymous session that only
 *   exists for its connection.
 */

import { randomBytes } from 'node:crypto';

/** Prefix of anonymous session IDs. Session names cannot contain ":". */
export const ANONYMOUS_SESSION_PREFIX = 'anonymous:';

/** Allowed characters and length of a session name */
export const SESSION_NAME_PATTERN = /^[\w.-]{1,64}$/;

/**
 * Check a session name sent by a client.
 * @returns the session name, or null when no name is given
 * @throws when the name is not valid
 */
export function parseSessionName(value?: unknown): string | null {
  if (value === undefined || value === null || value === '') {
    return null;
  }
  if (typeof value !== 'string' || !SESSION_NAME_PATTERN.test(value)) {
    throw new Error(
      'Invalid session name. Use 1 to 64 letters, digits, "_", "-" or "."'
    );
  }
  return value;
}

/**
 * Create the ID of an anonymous session
 */
export function createAnonymousSessionId(): string {
  return `${ANONYMOUS_SESSION_PREFIX}${randomBytes(8).toString('hex')}`;
}

/**
 * Check if a session ID is anonymous (not named by the client)
 */
export function isAnonymousSession(sessionId: string): boolean {
  return sessionId.startsWith(ANONYMOUS_SESSION_PREFIX);
}

/**
 * Count the open connections of each session, so that the native host
 * releases a session only when its last connection closes.
 */
export class SessionRegistry {
  private connections = new Map<string, number>();

  /**
   * Record a new connection for a session
   */
  open(sessionId: string): void {
    this.connections.set(sessionId, (this.connections.get(sessionId) ?? 0) + 1);
  }

  /**
   * Record a closed connection for a session
   * @returns true when it was the last connection of the session
   */
  close(sessionId: string): boolean {
    const count = this.connections.get(sessionId) ?? 0;
    if (count <= 1) {
      this.connections.delete(sessionId);
      return count === 1;
    }
    this.connections.set(sessionId, count - 1);
    return false;
  }

  /**
   * Number of open connections of a session
   */
  count(sessionId: string): number {
    return this.connections.get(sessionId) ?? 0;
  }
}
