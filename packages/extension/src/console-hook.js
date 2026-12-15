/**
 * Fox Pilot - Console Hook
 *
 * Runs at document_start in all frames, before page scripts. Wraps the
 * console methods of the page (page world, with exportFunction) and listens
 * for uncaught errors and unhandled promise rejections. Entries go to the
 * background script in small batches, where they are buffered per tab.
 *
 * Messages logged before this script runs are missed.
 */

(() => {
  // Prevent multiple injections
  if (window.__foxPilotConsoleHook) {
    return;
  }
  window.__foxPilotConsoleHook = true;

  const LEVELS = ['log', 'info', 'warn', 'error', 'debug'];
  const MAX_TEXT_LENGTH = 5000;
  const FLUSH_DELAY = 50;

  /** Entries not yet sent to the background script */
  let queue = [];
  let flushTimer = null;

  /**
   * Get the page-world version of an object (waive Xray vision)
   * @param {any} value
   * @returns {any}
   */
  function waive(value) {
    try {
      if (
        value &&
        (typeof value === 'object' || typeof value === 'function') &&
        value.wrappedJSObject
      ) {
        return value.wrappedJSObject;
      }
    } catch {
      // Ignore, use the value as it is
    }
    return value;
  }

  /**
   * Cut a text to the maximum length
   * @param {string} text
   * @returns {string}
   */
  function truncate(text) {
    return text.length > MAX_TEXT_LENGTH ? `${text.slice(0, MAX_TEXT_LENGTH)}…` : text;
  }

  /**
   * Convert a value from the page to a readable string
   * @param {any} input
   * @returns {string}
   */
  function describe(input) {
    const value = waive(input);
    try {
      if (value === null) {
        return 'null';
      }
      if (value === undefined) {
        return 'undefined';
      }
      const type = typeof value;
      if (type === 'string') {
        return value;
      }
      if (type === 'number' || type === 'boolean' || type === 'bigint') {
        return String(value);
      }
      if (type === 'symbol') {
        return value.toString();
      }
      if (type === 'function') {
        return `[Function${value.name ? ` ${value.name}` : ''}]`;
      }

      if (
        typeof value.message === 'string' &&
        (typeof value.name === 'string' || typeof value.stack === 'string')
      ) {
        return `${value.name || 'Error'}: ${value.message}`;
      }

      if (typeof value.nodeName === 'string' && typeof value.nodeType === 'number') {
        const id = value.id ? `#${value.id}` : '';
        return `<${value.nodeName.toLowerCase()}${id}>`;
      }

      const json = JSON.stringify(value);
      return json === undefined ? String(value) : json;
    } catch {
      try {
        return Object.prototype.toString.call(value);
      } catch {
        return '[object]';
      }
    }
  }

  /**
   * Get the stack of an error from the page, if any
   * @param {any} input
   * @returns {string | undefined}
   */
  function getStack(input) {
    try {
      const value = waive(input);
      return value && typeof value.stack === 'string' && value.stack
        ? truncate(value.stack)
        : undefined;
    } catch {
      return;
    }
  }

  /**
   * Send the queued entries to the background script
   */
  function flush() {
    flushTimer = null;
    if (queue.length === 0) {
      return;
    }
    const entries = queue;
    queue = [];
    try {
      browser.runtime.sendMessage({ type: 'foxPilotConsole', entries }).catch(() => null);
    } catch {
      // The extension context is gone (extension reloaded), drop the entries
    }
  }

  /**
   * Queue an entry and plan a flush
   * @param {object} entry
   */
  function record(entry) {
    queue.push({ ...entry, url: location.href, timestamp: Date.now() });
    if (flushTimer === null) {
      flushTimer = setTimeout(flush, FLUSH_DELAY);
    }
  }

  // ==========================================================================
  // Console messages (page world)
  // ==========================================================================

  const pageWindow = waive(window);
  const pageConsole = pageWindow.console;

  /**
   * Call the original console method of the page. `original.apply(console,
   * args)` gives an array of the content script to the page, and the page
   * cannot read it ("Permission denied to access property 'length'"): pass
   * the arguments one by one, or else as an array cloned into the page. Never
   * throw into the page.
   * @param {Function} original
   * @param {any[]} args
   * @returns {any}
   */
  function callOriginal(original, args) {
    try {
      return Reflect.apply(Function.prototype.call, original, [pageConsole, ...args]);
    } catch {
      // Try again with a copy of the arguments in the page
    }
    try {
      if (typeof cloneInto === 'function') {
        const pageArgs = cloneInto(args, pageWindow, {
          cloneFunctions: true,
          wrapReflectors: true,
        });
        return original.apply(pageConsole, pageArgs);
      }
    } catch {
      // Ignore: the message is lost, but the page goes on
    }
    return;
  }

  if (pageConsole && typeof exportFunction === 'function') {
    for (const level of LEVELS) {
      const original = pageConsole[level];
      if (typeof original !== 'function') {
        continue;
      }

      exportFunction(
        function consoleHook(...args) {
          try {
            record({
              kind: 'console',
              level,
              text: truncate(args.map(describe).join(' ')),
            });
          } catch {
            // Never break the page console
          }
          return callOriginal(original, args);
        },
        pageConsole,
        { defineAs: level },
      );
    }
  }

  // ==========================================================================
  // Page errors
  // ==========================================================================

  // Without capture, only script errors reach the window (resource load
  // errors do not bubble).
  window.addEventListener('error', (event) => {
    try {
      const error = waive(event).error;
      record({
        kind: 'error',
        type: 'uncaught',
        message: truncate(String(event.message || describe(error))),
        source: event.filename || undefined,
        line: event.lineno || undefined,
        column: event.colno || undefined,
        stack: getStack(error),
      });
    } catch {
      // Ignore
    }
  });

  window.addEventListener('unhandledrejection', (event) => {
    try {
      const reason = waive(event).reason;
      record({
        kind: 'error',
        type: 'unhandledrejection',
        message: truncate(`Unhandled promise rejection: ${describe(reason)}`),
        stack: getStack(reason),
      });
    } catch {
      // Ignore
    }
  });

  // Send the last entries before the page goes away
  window.addEventListener('pagehide', flush);
})();
