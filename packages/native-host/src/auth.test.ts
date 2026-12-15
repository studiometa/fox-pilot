import { describe, it, expect, vi } from 'vitest';
import * as crypto from 'node:crypto';
import { isValidToken } from './auth.ts';

vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

describe('isValidToken', () => {
  it('accepts the expected token', () => {
    expect(isValidToken('secret-token', 'secret-token')).toBe(true);
  });

  it('rejects a different token of the same length', () => {
    expect(isValidToken('secret-tokem', 'secret-token')).toBe(false);
  });

  it('rejects tokens of a different length without an error', () => {
    expect(isValidToken('secret', 'secret-token')).toBe(false);
    expect(isValidToken('secret-token-and-more', 'secret-token')).toBe(false);
    expect(isValidToken('', 'secret-token')).toBe(false);
  });

  it('rejects values that are not strings', () => {
    expect(isValidToken(undefined, 'secret-token')).toBe(false);
    expect(isValidToken(null, 'secret-token')).toBe(false);
    expect(isValidToken(123, '123')).toBe(false);
    expect(isValidToken({ toString: () => 'secret-token' }, 'secret-token')).toBe(false);
  });

  it('rejects all tokens when the expected token is empty', () => {
    expect(isValidToken('', '')).toBe(false);
  });

  it('compares with crypto.timingSafeEqual', () => {
    vi.mocked(crypto.timingSafeEqual).mockClear();
    isValidToken('a', 'b');
    expect(crypto.timingSafeEqual).toHaveBeenCalledTimes(1);
  });
});
