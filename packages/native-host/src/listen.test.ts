import { describe, it, expect } from 'vitest';
import {
  DEFAULT_BIND,
  DEFAULT_PORT,
  formatServerUrl,
  getExposureWarning,
  getListenOptions,
  isLoopbackAddress,
} from './listen.ts';

describe('getListenOptions', () => {
  it('listens on 127.0.0.1:9222 by default', () => {
    expect(getListenOptions({})).toEqual({ hostname: DEFAULT_BIND, port: DEFAULT_PORT });
    expect(getListenOptions({})).toEqual({ hostname: '127.0.0.1', port: 9222 });
  });

  it('reads FOX_PILOT_BIND and FOX_PILOT_PORT', () => {
    expect(getListenOptions({ FOX_PILOT_BIND: '100.64.0.1', FOX_PILOT_PORT: '9333' })).toEqual({
      hostname: '100.64.0.1',
      port: 9333,
    });
  });

  it('ignores empty values', () => {
    expect(getListenOptions({ FOX_PILOT_BIND: ' ', FOX_PILOT_PORT: '' })).toEqual({
      hostname: '127.0.0.1',
      port: 9222,
    });
  });

  it('rejects a port that is not a port number', () => {
    expect(() => getListenOptions({ FOX_PILOT_PORT: 'abc' })).toThrow(
      'Invalid FOX_PILOT_PORT: abc',
    );
    expect(() => getListenOptions({ FOX_PILOT_PORT: '0' })).toThrow('Invalid FOX_PILOT_PORT: 0');
    expect(() => getListenOptions({ FOX_PILOT_PORT: '70000' })).toThrow(
      'Invalid FOX_PILOT_PORT: 70000',
    );
  });
});

describe('isLoopbackAddress', () => {
  it('accepts loopback addresses', () => {
    for (const host of ['127.0.0.1', '127.1.2.3', 'localhost', 'LOCALHOST', '::1', '[::1]']) {
      expect(isLoopbackAddress(host)).toBe(true);
    }
  });

  it('rejects other addresses', () => {
    for (const host of [
      '0.0.0.0',
      '100.64.0.1',
      '192.168.1.10',
      '::',
      'fd7a:115c:a1e0::1',
      'my-laptop',
    ]) {
      expect(isLoopbackAddress(host)).toBe(false);
    }
  });
});

describe('formatServerUrl', () => {
  it('formats IPv4 and IPv6 addresses', () => {
    expect(formatServerUrl({ hostname: '127.0.0.1', port: 9222 })).toBe('ws://127.0.0.1:9222');
    expect(formatServerUrl({ hostname: 'fd7a:115c:a1e0::1', port: 9222 })).toBe(
      'ws://[fd7a:115c:a1e0::1]:9222',
    );
  });
});

describe('getExposureWarning', () => {
  it('does not warn on a loopback address', () => {
    expect(getExposureWarning({ hostname: '127.0.0.1', port: 9222 })).toBeNull();
  });

  it('warns on another address', () => {
    expect(getExposureWarning({ hostname: '100.64.0.1', port: 9222 })).toContain(
      'listens on 100.64.0.1, not on a loopback address',
    );
  });
});
