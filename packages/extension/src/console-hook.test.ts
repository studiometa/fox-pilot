import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('./console-hook.js', import.meta.url), 'utf-8');

type Listener = (event: any) => void;

/**
 * Load console-hook.js in an isolated context with a fake page window.
 * exportFunction defines the hook on the page console like Firefox does.
 */
function loadHook() {
  const original = {
    log: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  };
  const pageConsole: Record<string, (...args: unknown[]) => unknown> = { ...original };
  const listeners = new Map<string, Listener[]>();
  const timers: Array<() => void> = [];

  const window: any = {
    wrappedJSObject: { console: pageConsole },
    addEventListener: (type: string, fn: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
  };

  const browser = {
    runtime: {
      sendMessage: vi.fn(async () => null),
    },
  };

  const exportFunction = vi.fn(
    (
      fn: (...args: unknown[]) => unknown,
      target: Record<string, unknown>,
      { defineAs }: { defineAs: string },
    ) => {
      target[defineAs] = fn;
      return fn;
    },
  );

  const context = createContext({
    window,
    browser,
    exportFunction,
    location: { href: 'https://page.example/' },
    setTimeout: (fn: () => void) => {
      timers.push(fn);
      return timers.length;
    },
    Date: { now: () => 42 },
    JSON,
    Object,
    String,
  });
  runInContext(source, context);

  const flush = () => {
    while (timers.length) {
      timers.shift()!();
    }
  };
  const emit = (type: string, event: object) =>
    (listeners.get(type) ?? []).forEach((fn) => fn(event));
  const sentEntries = () =>
    browser.runtime.sendMessage.mock.calls.flatMap((call: any[]) => call[0].entries);

  return {
    window,
    pageConsole,
    original,
    browser,
    exportFunction,
    flush,
    emit,
    sentEntries,
    context,
  };
}

describe('console hook', () => {
  let hook: ReturnType<typeof loadHook>;

  beforeEach(() => {
    hook = loadHook();
  });

  it('wraps the page console methods with exportFunction', () => {
    expect(hook.exportFunction).toHaveBeenCalledTimes(5);
    for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
      expect(hook.pageConsole[level]).not.toBe(hook.original[level as keyof typeof hook.original]);
    }
  });

  it('calls the original console method with the same arguments', () => {
    hook.pageConsole.warn!('careful', 3);
    expect(hook.original.warn).toHaveBeenCalledWith('careful', 3);
  });

  it('calls the original method without giving it an array of the content script', () => {
    // In Firefox, the page cannot read an array of the content script:
    // original.apply(console, args) throws in the page
    hook.original.log.apply = () => {
      throw new Error("Permission denied to access property 'length'");
    };

    expect(() => hook.pageConsole.log!('hello', 42)).not.toThrow();
    expect(hook.original.log).toHaveBeenCalledWith('hello', 42);
    expect(hook.original.log.mock.contexts[0]).toBe(hook.pageConsole);
  });

  it('never throws into the page', () => {
    hook.original.error.mockImplementation(() => {
      throw new Error('broken console');
    });

    expect(() => hook.pageConsole.error!('oops')).not.toThrow();
    hook.flush();
    expect(hook.sentEntries()[0]).toMatchObject({ level: 'error', text: 'oops' });
  });

  it('sends console messages to the background script in one batch', () => {
    hook.pageConsole.log!('hello', 'world');
    hook.pageConsole.error!('failed:', { code: 42 });

    expect(hook.browser.runtime.sendMessage).not.toHaveBeenCalled();
    hook.flush();

    expect(hook.browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(hook.browser.runtime.sendMessage).toHaveBeenCalledWith({
      type: 'foxPilotConsole',
      entries: [
        {
          kind: 'console',
          level: 'log',
          text: 'hello world',
          url: 'https://page.example/',
          timestamp: 42,
        },
        {
          kind: 'console',
          level: 'error',
          text: 'failed: {"code":42}',
          url: 'https://page.example/',
          timestamp: 42,
        },
      ],
    });
  });

  it('describes errors, nodes, functions and special values', () => {
    const err = new TypeError('bad value');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    hook.pageConsole.log!(
      err,
      { nodeName: 'DIV', nodeType: 1, id: 'app' },
      function named() {
        return null;
      },
      null,
      undefined,
      cyclic,
    );
    hook.flush();

    expect(hook.sentEntries()[0].text).toBe(
      'TypeError: bad value <div#app> [Function named] null undefined [object Object]',
    );
  });

  it('cuts long messages', () => {
    hook.pageConsole.log!('x'.repeat(6000));
    hook.flush();

    const { text } = hook.sentEntries()[0];
    expect(text).toHaveLength(5001);
    expect(text.endsWith('…')).toBe(true);
  });

  it('records uncaught errors with their location and stack', () => {
    const error = new Error('boom');
    hook.emit('error', {
      message: 'Uncaught Error: boom',
      filename: 'https://page.example/app.js',
      lineno: 12,
      colno: 5,
      wrappedJSObject: { error },
    });
    hook.flush();

    expect(hook.sentEntries()).toEqual([
      {
        kind: 'error',
        type: 'uncaught',
        message: 'Uncaught Error: boom',
        source: 'https://page.example/app.js',
        line: 12,
        column: 5,
        stack: error.stack,
        url: 'https://page.example/',
        timestamp: 42,
      },
    ]);
  });

  it('records unhandled promise rejections', () => {
    hook.emit('unhandledrejection', { reason: 'nope' });
    hook.emit('unhandledrejection', { wrappedJSObject: { reason: new RangeError('too far') } });
    hook.flush();

    const entries = hook.sentEntries();
    expect(entries.map((e: { message: string }) => e.message)).toEqual([
      'Unhandled promise rejection: nope',
      'Unhandled promise rejection: RangeError: too far',
    ]);
    expect(entries[0].type).toBe('unhandledrejection');
    expect(entries[1].stack).toContain('too far');
  });

  it('sends the queued entries on pagehide', () => {
    hook.pageConsole.info!('leaving');
    hook.emit('pagehide', {});

    expect(hook.browser.runtime.sendMessage).toHaveBeenCalledTimes(1);
    expect(hook.sentEntries()[0].text).toBe('leaving');
  });

  it('does not break the page console when the extension context is gone', () => {
    hook.browser.runtime.sendMessage.mockImplementation(() => {
      throw new Error('Extension context invalidated');
    });

    hook.pageConsole.log!('still works');
    expect(() => hook.flush()).not.toThrow();
    expect(hook.original.log).toHaveBeenCalledWith('still works');
  });

  it('installs the hook only once', () => {
    runInContext(source, hook.context);
    expect(hook.exportFunction).toHaveBeenCalledTimes(5);
  });
});
