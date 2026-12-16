import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { HOST_VERSION, createHostInfoMessage } from './host-info.ts';

const packageJson = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
) as { version: string };

describe('createHostInfoMessage', () => {
  it('gives the version of the native host package', () => {
    expect(HOST_VERSION).toBe(packageJson.version);
    expect(createHostInfoMessage({ hostname: '127.0.0.1', port: 9222 }).version).toBe(
      packageJson.version,
    );
  });

  it('gives the WebSocket address of the server', () => {
    expect(createHostInfoMessage({ hostname: '127.0.0.1', port: 9333 }, '1.2.3')).toEqual({
      type: 'hostInfo',
      version: '1.2.3',
      endpoint: 'ws://127.0.0.1:9333',
    });
  });

  it('puts an IPv6 address in brackets', () => {
    expect(createHostInfoMessage({ hostname: '::1', port: 9222 }).endpoint).toBe('ws://[::1]:9222');
  });
});
