import { describe, it, expect } from 'vitest';
import {
  ANONYMOUS_SESSION_PREFIX,
  SessionRegistry,
  createAnonymousSessionId,
  isAnonymousSession,
  parseSessionName,
} from './sessions.ts';

describe('parseSessionName', () => {
  it('returns null when no name is given', () => {
    expect(parseSessionName()).toBeNull();
    expect(parseSessionName(null)).toBeNull();
    expect(parseSessionName('')).toBeNull();
  });

  it('accepts letters, digits, "_", "-" and "."', () => {
    expect(parseSessionName('agent-1')).toBe('agent-1');
    expect(parseSessionName('my_agent.v2')).toBe('my_agent.v2');
  });

  it('rejects invalid names', () => {
    expect(() => parseSessionName('with space')).toThrow('Invalid session name');
    expect(() => parseSessionName('anonymous:1234')).toThrow('Invalid session name');
    expect(() => parseSessionName('a'.repeat(65))).toThrow('Invalid session name');
    expect(() => parseSessionName(42)).toThrow('Invalid session name');
  });
});

describe('anonymous sessions', () => {
  it('creates unique anonymous session IDs', () => {
    const first = createAnonymousSessionId();
    const second = createAnonymousSessionId();

    expect(first.startsWith(ANONYMOUS_SESSION_PREFIX)).toBe(true);
    expect(first).not.toBe(second);
  });

  it('tells anonymous sessions from named sessions', () => {
    expect(isAnonymousSession(createAnonymousSessionId())).toBe(true);
    expect(isAnonymousSession('agent-1')).toBe(false);
  });

  it('cannot collide with a session name', () => {
    expect(() => parseSessionName(createAnonymousSessionId())).toThrow();
  });
});

describe('SessionRegistry', () => {
  it('reports the last connection of a session', () => {
    const registry = new SessionRegistry();
    registry.open('agent');

    expect(registry.count('agent')).toBe(1);
    expect(registry.close('agent')).toBe(true);
    expect(registry.count('agent')).toBe(0);
  });

  it('keeps a session while other connections use it', () => {
    const registry = new SessionRegistry();
    registry.open('agent');
    registry.open('agent');

    expect(registry.close('agent')).toBe(false);
    expect(registry.count('agent')).toBe(1);
    expect(registry.close('agent')).toBe(true);
  });

  it('counts each session apart', () => {
    const registry = new SessionRegistry();
    registry.open('a');
    registry.open('b');

    expect(registry.close('a')).toBe(true);
    expect(registry.count('b')).toBe(1);
  });

  it('ignores a session without connections', () => {
    const registry = new SessionRegistry();
    expect(registry.close('unknown')).toBe(false);
  });
});
