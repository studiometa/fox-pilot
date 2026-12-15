/**
 * Fox Pilot - Native Host Authentication
 */

import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * Check a token sent by a client against the expected token.
 *
 * The comparison takes the same time for all tokens of a given length:
 * both tokens are hashed to digests of equal length, then compared with
 * `crypto.timingSafeEqual`. This prevents timing attacks on the token, and
 * does not reveal the length of the expected token.
 */
export function isValidToken(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || expected.length === 0) {
    return false;
  }

  const providedDigest = createHash('sha256').update(provided).digest();
  const expectedDigest = createHash('sha256').update(expected).digest();

  return timingSafeEqual(providedDigest, expectedDigest);
}
