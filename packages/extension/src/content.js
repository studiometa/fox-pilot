/**
 * Fox Pilot - Content Script
 *
 * Runs in the context of web pages and handles DOM interactions.
 */

(() => {
  // Prevent multiple injections
  if (window.__firefoxCommandLoaded) {
    return;
  }
  window.__firefoxCommandLoaded = true;

  // ==========================================================================
  // Ref System for Element Selection
  // ==========================================================================

  // Refs are stable: an element keeps its ref for the life of the page.
  // Ref numbers continue from one page load to the next in a tab (the
  // background script sends the first number of the page as `refBase`), so
  // a ref of a previous page load is never valid in the current page.

  /** Ref of each element */
  const elementToRef = new WeakMap();
  /** Element of each ref (weak, so that removed elements can be freed) */
  const refToElement = new Map();
  /** First ref number of this page load (null until the first message) */
  let pageRefStart = null;
  /** Last ref number given in this page */
  let refCounter = 0;

  /**
   * Set the first ref number of this page load, once
   * @param {unknown} refBase
   */
  function initRefs(refBase) {
    if (pageRefStart !== null) {
      return;
    }
    pageRefStart = Number.isInteger(refBase) && refBase > 0 ? refBase : 1;
    refCounter = pageRefStart - 1;
  }

  /**
   * Get the ref of an element, or give it a new one
   * @param {Element} element
   * @returns {string}
   */
  function getOrCreateRef(element) {
    const existing = elementToRef.get(element);
    if (existing) {
      return existing;
    }

    initRefs(null);
    const ref = `@e${++refCounter}`;
    elementToRef.set(element, ref);
    refToElement.set(ref, typeof WeakRef === 'function' ? new WeakRef(element) : element);
    return ref;
  }

  /**
   * Get the element of a ref. Fail with STALE_REF for a ref that this page
   * did not give (a ref of a previous page load).
   * @param {string} ref
   * @returns {Element|null} null when the element was freed
   */
  function getElementByRef(ref) {
    const match = /^@e(\d+)$/.exec(ref);
    if (!match) {
      return null;
    }

    const number = Number(match[1]);
    if (pageRefStart === null || number < pageRefStart || number > refCounter) {
      const error = new Error(
        `Ref ${ref} is not from the current page (the page changed since the snapshot). Take a new snapshot.`,
      );
      error.code = 'STALE_REF';
      throw error;
    }

    const stored = refToElement.get(ref);
    if (!stored) {
      return null;
    }
    return typeof WeakRef === 'function' && stored instanceof WeakRef
      ? stored.deref() || null
      : stored;
  }

  /**
   * Get element by ref or CSS selector
   * @param {string} selector - Ref (@e1) or CSS selector
   * @returns {Element|null}
   */
  function getElement(selector) {
    if (selector.startsWith('@')) {
      return getElementByRef(selector);
    }
    return document.querySelector(selector);
  }

  /**
   * Handle messages from background script. Responses are wrapped with the
   * last ref number, so that the next page load continues the numbers.
   */
  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const { action, params, refBase } = message;
    initRefs(refBase);

    runAction(action, params || {})
      .then((result) => {
        sendResponse({ __foxPilotResult: result, __foxPilotRefCounter: refCounter });
      })
      .catch((error) => {
        // The background script turns this marker into a rejected command
        sendResponse({
          __foxPilotError: {
            code: error.code || 'CONTENT_SCRIPT_ERROR',
            message: error.message,
          },
          __foxPilotRefCounter: refCounter,
        });
      });

    // Return true to indicate async response
    return true;
  });

  /** Actions that accept the `observe` option */
  const OBSERVABLE_ACTIONS = new Set([
    'click',
    'type',
    'fill',
    'press',
    'select',
    'check',
    'uncheck',
    'hover',
    'scroll',
  ]);

  /**
   * Run an action. With `observe`, add the snapshot delta that the action
   * caused (`observed`) to the result.
   * @param {string} action
   * @param {object} params
   * @returns {Promise<any>}
   */
  async function runAction(action, params) {
    const { observe, ...actionParams } = params;
    if (!observe || !OBSERVABLE_ACTIONS.has(action)) {
      return handleAction(action, actionParams);
    }

    const snapshotOptions = normalizeSnapshotOptions(typeof observe === 'object' ? observe : {});
    const before = buildSnapshot(snapshotOptions);

    const result = await handleAction(action, actionParams);
    const { navigated } = await waitForSettle();

    if (navigated) {
      return {
        ...result,
        observed: {
          navigated: true,
          added: [],
          removed: [],
          changed: [],
          text: '(the page navigates: take a new snapshot)',
        },
      };
    }

    const after = buildSnapshot(snapshotOptions);
    lastSnapshots.set(snapshotKey(snapshotOptions), after.lines);
    const delta = diffSnapshots(before.lines, after.lines);

    return { ...result, observed: { ...delta, text: formatDelta(delta) } };
  }

  /** Time (ms) without DOM change after which the page is settled */
  const SETTLE_QUIET_TIME = 150;
  /** Maximum time (ms) to wait for the page to settle */
  const SETTLE_MAX_TIME = 1500;

  /**
   * Wait until the DOM does not change for a short time, or the page starts
   * to unload
   * @returns {Promise<{ navigated: boolean }>}
   */
  function waitForSettle() {
    return new Promise((resolve) => {
      let quietTimer = null;
      let observer = null;

      const done = (navigated) => {
        clearTimeout(quietTimer);
        clearTimeout(maxTimer);
        if (observer) {
          observer.disconnect();
        }
        if (typeof window.removeEventListener === 'function') {
          window.removeEventListener('pagehide', onPageHide);
        }
        resolve({ navigated });
      };
      const onPageHide = () => done(true);
      const restartQuietTimer = () => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(() => done(false), SETTLE_QUIET_TIME);
      };
      const maxTimer = setTimeout(() => done(false), SETTLE_MAX_TIME);

      if (typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', onPageHide);
      }
      if (typeof MutationObserver === 'function') {
        observer = new MutationObserver(restartQuietTimer);
        observer.observe(document.documentElement, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
      restartQuietTimer();
    });
  }

  /**
   * Route action to appropriate handler
   * @param {string} action
   * @param {object} params
   * @returns {Promise<any>}
   */
  async function handleAction(action, params) {
    const handlers = {
      // Snapshot
      snapshot,
      // Query
      query,
      // DOM Interaction
      click,
      type,
      fill,
      press,
      select,
      check,
      uncheck,
      scroll,
      hover,
      upload,
      // Attributes & Properties
      getAttribute,
      getProperty,
      // Data Extraction
      getHTML,
      getText,
      getValue,
      screenshot,
      // State Checks
      isVisible,
      isEnabled,
      isChecked,
      // JavaScript
      evaluate,
      // Waiting
      waitForSelector,
      waitForText,
      waitForFunction,
      waitForNetworkIdle,
      // Semantic Locators
      findByRole,
      findByLabel,
      findByText,
      findByPlaceholder,
    };

    const handler = handlers[action];
    if (!handler) {
      const error = new Error(`Unknown action: ${action}`);
      error.code = 'UNKNOWN_ACTION';
      throw error;
    }

    return handler(params);
  }

  // ==========================================================================
  // Accessibility Snapshot
  // ==========================================================================

  /**
   * ARIA role mapping for HTML elements
   */
  const IMPLICIT_ROLES = {
    a: (el) => (el.hasAttribute('href') ? 'link' : null),
    article: () => 'article',
    aside: () => 'complementary',
    button: () => 'button',
    datalist: () => 'listbox',
    details: () => 'group',
    dialog: () => 'dialog',
    footer: () => 'contentinfo',
    form: () => 'form',
    h1: () => 'heading',
    h2: () => 'heading',
    h3: () => 'heading',
    h4: () => 'heading',
    h5: () => 'heading',
    h6: () => 'heading',
    header: () => 'banner',
    hr: () => 'separator',
    iframe: () => 'iframe',
    frame: () => 'iframe',
    img: (el) => (el.getAttribute('alt') ? 'img' : 'presentation'),
    input: (el) => {
      const type = el.getAttribute('type') || 'text';
      const typeRoles = {
        button: 'button',
        checkbox: 'checkbox',
        email: 'textbox',
        image: 'button',
        number: 'spinbutton',
        radio: 'radio',
        range: 'slider',
        reset: 'button',
        search: 'searchbox',
        submit: 'button',
        tel: 'textbox',
        text: 'textbox',
        url: 'textbox',
      };
      return typeRoles[type] || 'textbox';
    },
    li: () => 'listitem',
    main: () => 'main',
    menu: () => 'menu',
    nav: () => 'navigation',
    ol: () => 'list',
    option: () => 'option',
    progress: () => 'progressbar',
    section: (el) =>
      el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : null,
    select: (el) => (el.multiple ? 'listbox' : 'combobox'),
    summary: () => 'button',
    table: () => 'table',
    tbody: () => 'rowgroup',
    td: () => 'cell',
    textarea: () => 'textbox',
    tfoot: () => 'rowgroup',
    th: () => 'columnheader',
    thead: () => 'rowgroup',
    tr: () => 'row',
    ul: () => 'list',
  };

  /**
   * Interactive roles for filtering
   */
  const INTERACTIVE_ROLES = new Set([
    'button',
    'checkbox',
    'combobox',
    'link',
    'listbox',
    'menu',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'option',
    'radio',
    'searchbox',
    'slider',
    'spinbutton',
    'switch',
    'tab',
    'textbox',
    'treeitem',
  ]);

  /**
   * Get the accessible role of an element
   * @param {Element} element
   * @returns {string|null}
   */
  function getRole(element) {
    // Explicit role takes precedence
    const explicitRole = element.getAttribute('role');
    if (explicitRole) {
      return explicitRole;
    }

    // Check implicit role
    const tagName = element.tagName.toLowerCase();
    const roleGetter = IMPLICIT_ROLES[tagName];
    if (roleGetter) {
      return roleGetter(element);
    }

    return null;
  }

  /**
   * Get the accessible name of an element
   * @param {Element} element
   * @returns {string}
   */
  function getAccessibleName(element) {
    // aria-label
    const ariaLabel = element.getAttribute('aria-label');
    if (ariaLabel) {
      return ariaLabel.trim();
    }

    // aria-labelledby
    const labelledBy = element.getAttribute('aria-labelledby');
    if (labelledBy) {
      const labels = labelledBy
        .split(' ')
        // An id can hold characters that a CSS selector does not accept.
        // oxlint-disable-next-line unicorn/prefer-query-selector
        .map((id) => document.getElementById(id)?.textContent?.trim())
        .filter(Boolean);
      if (labels.length) {
        return labels.join(' ');
      }
    }

    // Label element (for form controls)
    if (element.id) {
      const label = document.querySelector(`label[for="${element.id}"]`);
      if (label) {
        return label.textContent.trim();
      }
    }

    // Wrapped in label
    const parentLabel = element.closest('label');
    if (parentLabel) {
      const labelText = parentLabel.textContent.trim();
      const elementText = element.textContent?.trim() || '';
      return labelText.replace(elementText, '').trim() || labelText;
    }

    // Title attribute
    const title = element.getAttribute('title');
    if (title) {
      return title.trim();
    }

    // Placeholder (for inputs)
    const placeholder = element.getAttribute('placeholder');
    if (placeholder) {
      return placeholder.trim();
    }

    // Alt text (for images)
    const alt = element.getAttribute('alt');
    if (alt) {
      return alt.trim();
    }

    // Text content (for buttons, links, etc.)
    const textContent = element.textContent?.trim();
    if (textContent && textContent.length <= 100) {
      return textContent;
    }

    // Value (for inputs)
    if ('value' in element && element.value) {
      return element.value.slice(0, 50);
    }

    return '';
  }

  /**
   * Check if element is interactive
   * @param {Element} element
   * @returns {boolean}
   */
  function isInteractive(element) {
    const role = getRole(element);
    if (role && INTERACTIVE_ROLES.has(role)) {
      return true;
    }

    // Check for click handlers or tabindex
    if (element.onclick || element.getAttribute('tabindex') === '0') {
      return true;
    }

    // Contenteditable
    if (element.isContentEditable) {
      return true;
    }

    return false;
  }

  /**
   * Build accessibility tree for an element
   * @param {Element} element
   * @param {object} options
   * @param {number} currentDepth
   * @returns {object|null}
   */
  function buildAccessibilityNode(element, options, currentDepth = 0) {
    const { interactive, compact, depth, scope } = options;

    // Skip hidden elements
    if (!isElementVisible(element)) {
      return null;
    }

    // Check depth limit
    if (depth !== null && currentDepth > depth) {
      return null;
    }

    const role = getRole(element);
    const name = getAccessibleName(element);
    const isElementInteractive = isInteractive(element);

    // Build children first
    const children = [];
    for (const child of element.children) {
      const childNode = buildAccessibilityNode(child, options, currentDepth + 1);
      if (childNode) {
        if (Array.isArray(childNode)) {
          children.push(...childNode);
        } else {
          children.push(childNode);
        }
      }
    }

    // Skip non-interactive elements in interactive mode (but keep their children)
    if (interactive && !isElementInteractive && !role) {
      return children.length ? children : null;
    }

    // Skip empty structural elements in compact mode
    if (compact && !role && !name && !isElementInteractive) {
      return children.length ? children : null;
    }

    // Create node if it has semantic meaning
    if (role || name || isElementInteractive || children.length) {
      const ref = getOrCreateRef(element);

      const node = { ref };

      if (role) {
        node.role = role;
      }
      if (name) {
        node.name = name;
      }

      if (role === 'link') {
        const href = getLinkHref(element);
        if (href) {
          node.href = href;
        }
      }

      if (isElementInteractive && !name) {
        node.hint = getUnnamedHint(element);
      }

      // Kept out of the result, used to find duplicate names
      snapshotNodeInfo.set(node, { element, interactive: isElementInteractive });

      // Add extra attributes based on role
      if (role === 'heading') {
        const level = element.getAttribute('aria-level') || element.tagName.match(/h(\d)/i)?.[1];
        if (level) {
          node.level = Number.parseInt(level);
        }
      }

      if (role === 'checkbox' || role === 'radio' || role === 'switch') {
        node.checked = element.checked || element.getAttribute('aria-checked') === 'true';
      }

      if (role === 'textbox' || role === 'searchbox' || role === 'combobox') {
        if (element.value) {
          node.value = element.value.slice(0, 50);
        }
        if (element.placeholder) {
          node.placeholder = element.placeholder;
        }
      }

      if (element.disabled || element.getAttribute('aria-disabled') === 'true') {
        node.disabled = true;
      }

      if (element.required || element.getAttribute('aria-required') === 'true') {
        node.required = true;
      }

      // Frame marker: the frame ID to give with `frameId` (or to select with
      // the frame command) to run commands inside this iframe.
      if (role === 'iframe') {
        const frameId = getFrameIdOf(element);
        if (frameId !== null) {
          node.frameId = frameId;
        }
        if (!node.name && element.getAttribute('name')) {
          node.name = element.getAttribute('name');
        }
      }

      if (children.length) {
        node.children = children;
      }

      return node;
    }

    return children.length ? children : null;
  }

  /**
   * Same-origin link URLs are shortened to their path
   * @param {Element} element
   * @returns {string|null}
   */
  function getLinkHref(element) {
    const raw = element.getAttribute('href');
    if (!raw) {
      return null;
    }
    try {
      const url = new URL(raw, document.baseURI || window.location?.href);
      if (window.location && url.origin === window.location.origin) {
        return `${url.pathname}${url.search}${url.hash}`;
      }
      return url.href;
    } catch {
      return raw;
    }
  }

  /**
   * Hint for an interactive element without accessible name: the attributes
   * that can identify it
   * @param {Element} element
   * @returns {string}
   */
  function getUnnamedHint(element) {
    const parts = ['no name'];
    for (const attribute of ['data-testid', 'name', 'id', 'type']) {
      const value = element.getAttribute(attribute);
      if (value) {
        parts.push(`${attribute}="${value.slice(0, 40)}"`);
      }
    }
    if (parts.length === 1) {
      const className = typeof element.className === 'string' ? element.className.trim() : '';
      if (className) {
        parts.push(`class="${className.split(/\s+/).slice(0, 2).join(' ')}"`);
      }
    }
    return parts.join('; ');
  }

  /** Element and interactivity of each snapshot node (not in the result) */
  const snapshotNodeInfo = new WeakMap();

  /** Ancestors that give a context to duplicate names */
  const CONTEXT_TAGS = new Set([
    'article',
    'li',
    'tr',
    'form',
    'section',
    'fieldset',
    'dialog',
    'aside',
    'nav',
  ]);
  const CONTEXT_ROLES = new Set([
    'article',
    'listitem',
    'row',
    'form',
    'region',
    'group',
    'dialog',
    'navigation',
  ]);

  /**
   * Text of the first heading or legend in an element (depth-first)
   * @param {Element} element
   * @param {number} depth
   * @returns {string}
   */
  function findHeadingText(element, depth = 0) {
    if (depth > 6) {
      return '';
    }
    for (const child of element.children) {
      const tagName = child.tagName.toLowerCase();
      if (
        /^h[1-6]$/.test(tagName) ||
        tagName === 'legend' ||
        child.getAttribute('role') === 'heading'
      ) {
        const text = (child.textContent || '').trim();
        if (text) {
          return text;
        }
      }
      const nested = findHeadingText(child, depth + 1);
      if (nested) {
        return nested;
      }
    }
    return '';
  }

  /**
   * Context of an element: the label or the heading of its closest
   * container (list item, row, card, form, dialog...)
   * @param {Element} element
   * @param {string} name - Name of the element, not a context
   * @returns {string}
   */
  function getElementContext(element, name) {
    let current = element.parentElement || element.parentNode;
    while (current && current.tagName && current !== document.body) {
      const tagName = current.tagName.toLowerCase();
      if (CONTEXT_TAGS.has(tagName) || CONTEXT_ROLES.has(current.getAttribute('role'))) {
        const label =
          current.getAttribute('aria-label') ||
          (current.getAttribute('aria-labelledby') &&
            // An id can hold characters that a CSS selector does not accept.
            // oxlint-disable-next-line unicorn/prefer-query-selector
            document.getElementById(current.getAttribute('aria-labelledby'))?.textContent) ||
          findHeadingText(current);
        const text = (label || '').trim();
        if (text && text !== name) {
          return text.slice(0, 40);
        }
      }
      current = current.parentElement || current.parentNode;
    }
    return '';
  }

  /**
   * Flatten a snapshot tree in document order
   * @param {object|object[]|null} tree
   * @returns {object[]}
   */
  function flattenTree(tree) {
    const nodes = [];
    const visit = (node) => {
      if (Array.isArray(node)) {
        node.forEach(visit);
        return;
      }
      nodes.push(node);
      if (node.children) {
        node.children.forEach(visit);
      }
    };
    if (tree) {
      visit(tree);
    }
    return nodes;
  }

  /**
   * Mark interactive elements that share a role and a name: position in the
   * group and context
   * @param {object[]} nodes
   */
  function markDuplicateNames(nodes) {
    const groups = new Map();
    for (const node of nodes) {
      const info = snapshotNodeInfo.get(node);
      if (!info || !info.interactive || !node.name) {
        continue;
      }
      const key = `${node.role || ''}|${node.name}`;
      if (!groups.has(key)) {
        groups.set(key, []);
      }
      groups.get(key).push(node);
    }

    for (const group of groups.values()) {
      if (group.length < 2) {
        continue;
      }
      group.forEach((node, index) => {
        node.nth = index + 1;
        node.of = group.length;
        const context = getElementContext(snapshotNodeInfo.get(node).element, node.name);
        if (context) {
          node.context = context;
        }
      });
    }
  }

  /**
   * Format the line of a node (without indentation and children)
   * @param {object} node
   * @returns {string}
   */
  function formatNodeLine(node) {
    const parts = [];

    if (node.role) {
      parts.push(node.role);
    }
    if (node.name) {
      parts.push(`"${node.name}"`);
    }

    const attrs = [];
    attrs.push(`ref=${node.ref}`);
    if (node.level) {
      attrs.push(`level=${node.level}`);
    }
    if (node.checked !== undefined) {
      attrs.push(node.checked ? 'checked' : 'unchecked');
    }
    if (node.disabled) {
      attrs.push('disabled');
    }
    if (node.required) {
      attrs.push('required');
    }
    if (node.value) {
      attrs.push(`value="${node.value}"`);
    }
    if (node.placeholder) {
      attrs.push(`placeholder="${node.placeholder}"`);
    }
    if (node.frameId !== undefined) {
      attrs.push(`frameId=${node.frameId}`);
    }
    if (node.href) {
      attrs.push(`href="${node.href}"`);
    }
    if (node.nth) {
      attrs.push(`${node.nth} of ${node.of}`);
    }
    if (node.context) {
      attrs.push(`in "${node.context}"`);
    }
    if (node.hint) {
      attrs.push(`hint: ${node.hint}`);
    }

    return `${parts.join(' ')} [${attrs.join('] [')}]`;
  }

  /**
   * Snapshot options with defaults
   * @param {object} options
   * @returns {{ interactive: boolean, compact: boolean, depth: number|null, scope: string|null }}
   */
  function normalizeSnapshotOptions({
    interactive = false,
    compact = false,
    depth = null,
    scope = null,
  } = {}) {
    return { interactive: Boolean(interactive), compact: Boolean(compact), depth, scope };
  }

  /**
   * Key of the snapshot options: deltas compare snapshots with the same options
   * @param {object} options
   * @returns {string}
   */
  function snapshotKey(options) {
    return JSON.stringify(options);
  }

  /** Lines (ref -> line) of the last snapshot for each snapshot key */
  const lastSnapshots = new Map();

  /**
   * Build the snapshot tree, its text and its lines (ref -> line)
   * @param {{ interactive: boolean, compact: boolean, depth: number|null, scope: string|null }} options
   * @returns {{ tree: object|object[]|null, text: string, lines: Map<string, string>, refCount: number }}
   */
  function buildSnapshot(options) {
    // Determine root element
    let root = document.body;
    if (options.scope) {
      root = document.querySelector(options.scope);
      if (!root) {
        const error = new Error(`Scope selector not found: ${options.scope}`);
        error.code = 'ELEMENT_NOT_FOUND';
        throw error;
      }
    }

    // Build tree
    const tree = buildAccessibilityNode(root, options);
    const nodes = flattenTree(tree);
    markDuplicateNames(nodes);

    // Format as text for easy reading
    const textLines = [];
    const lines = new Map();
    function formatNode(node, indent = 0) {
      if (Array.isArray(node)) {
        node.forEach((n) => formatNode(n, indent));
        return;
      }

      const line = formatNodeLine(node);
      lines.set(node.ref, line);
      textLines.push(`${'  '.repeat(indent)}- ${line}`);

      if (node.children) {
        node.children.forEach((child) => formatNode(child, indent + 1));
      }
    }

    if (tree) {
      formatNode(tree);
    }

    return { tree, text: textLines.join('\n'), lines, refCount: nodes.length };
  }

  /**
   * Compare the lines of two snapshots
   * @param {Map<string, string>} before
   * @param {Map<string, string>} after
   * @returns {{ added: string[], removed: string[], changed: string[] }}
   */
  function diffSnapshots(before, after) {
    const added = [];
    const removed = [];
    const changed = [];

    for (const [ref, line] of after) {
      if (!before.has(ref)) {
        added.push(line);
      } else if (before.get(ref) !== line) {
        changed.push(line);
      }
    }
    for (const [ref, line] of before) {
      if (!after.has(ref)) {
        removed.push(line);
      }
    }

    return { added, removed, changed };
  }

  /**
   * Format a snapshot delta: "+" added, "-" removed, "~" changed
   * @param {{ added: string[], removed: string[], changed: string[] }} delta
   * @returns {string}
   */
  function formatDelta({ added, removed, changed }) {
    const lines = [
      ...added.map((line) => `+ ${line}`),
      ...removed.map((line) => `- ${line}`),
      ...changed.map((line) => `~ ${line}`),
    ];
    return lines.length ? lines.join('\n') : '(no changes)';
  }

  /**
   * Generate accessibility snapshot. Refs are stable: the same element keeps
   * its ref in all snapshots of the page.
   *
   * With `delta`, the text has only the changes since the last snapshot
   * with the same options ("+" added, "-" removed, "~" changed). Without a
   * previous snapshot, the result is a full snapshot with `delta: null`.
   *
   * @param {object} params
   * @returns {object}
   */
  async function snapshot({ delta = false, ...params } = {}) {
    const options = normalizeSnapshotOptions(params);
    const key = snapshotKey(options);
    const current = buildSnapshot(options);
    const previous = lastSnapshots.get(key);
    lastSnapshots.set(key, current.lines);

    const result = {
      tree: current.tree,
      text: current.text,
      refCount: current.refCount,
    };

    if (delta) {
      if (previous) {
        const changes = diffSnapshots(previous, current.lines);
        result.delta = changes;
        result.text = formatDelta(changes);
      } else {
        result.delta = null;
      }
    }

    const frameId = getFrameIdOf(window);
    if (frameId !== null) {
      result.frameId = frameId;
    }

    return result;
  }

  // ==========================================================================
  // DOM Query
  // ==========================================================================

  /**
   * Query elements and return their info
   */
  async function query({ selector }) {
    const elements = document.querySelectorAll(selector);

    return {
      count: elements.length,
      elements: Array.from(elements).map((el, index) => ({
        index,
        tagName: el.tagName.toLowerCase(),
        id: el.id || null,
        className: el.className || null,
        textContent: el.textContent?.slice(0, 100) || null,
        isVisible: isElementVisible(el),
        rect: el.getBoundingClientRect().toJSON(),
      })),
    };
  }

  // ==========================================================================
  // DOM Interaction
  // ==========================================================================

  /**
   * Click an element: scroll it into view, check that it can receive the
   * click, then dispatch the full pointer and mouse event sequence.
   */
  async function click({ selector, force, timeout }) {
    const { target, point } = await waitForActionable(selector, { force, timeout });
    dispatchClick(target, point);
    return { success: true };
  }

  /**
   * Type text into an input element (appends to existing value)
   */
  async function type({ selector, text, force, timeout }) {
    const { element } = await waitForActionable(selector, {
      force,
      timeout,
      prepare: getEditableElement,
    });

    focusElement(element);

    if (element.isContentEditable) {
      placeCaretAtEnd(element);
    }

    for (const char of text) {
      typeCharacter(element, char);
      // Small delay between keystrokes
      await sleep(10);
    }

    if (!element.isContentEditable) {
      element.dispatchEvent(new Event('change', { bubbles: true }));
    }

    return { success: true };
  }

  /**
   * Fill an input element (replaces the existing value)
   */
  async function fill({ selector, text, force, timeout }) {
    const { element } = await waitForActionable(selector, {
      force,
      timeout,
      prepare: getEditableElement,
    });

    focusElement(element);

    if (element.isContentEditable) {
      selectContents(element);
      const inserted = text
        ? document.execCommand('insertText', false, text)
        : document.execCommand('delete', false);
      if (!inserted) {
        element.textContent = text;
        element.dispatchEvent(
          new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
        );
      }
      return { success: true };
    }

    setNativeValue(element, text);

    if (VALIDATED_INPUT_TYPES.has(getInputType(element)) && element.value !== text) {
      throw createError(
        'INVALID_VALUE',
        `Cannot fill input[type=${getInputType(element)}] with "${text}"`,
      );
    }

    element.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: text ? 'insertText' : 'deleteContentBackward',
        data: text || null,
      }),
    );
    element.dispatchEvent(new Event('change', { bubbles: true }));

    return { success: true };
  }

  /**
   * Press a key or key combination
   */
  async function press({ selector, key }) {
    const element = selector
      ? await findElement(selector)
      : document.activeElement || document.body;

    // Parse key combination (e.g., "Control+a", "Shift+Enter")
    const parts = key.split('+');
    const mainKey = parts.pop();
    const modifiers = {
      ctrlKey: parts.includes('Control') || parts.includes('Ctrl'),
      shiftKey: parts.includes('Shift'),
      altKey: parts.includes('Alt'),
      metaKey: parts.includes('Meta') || parts.includes('Cmd'),
    };

    const keyboardEventInit = {
      key: mainKey,
      code: getKeyCode(mainKey),
      bubbles: true,
      cancelable: true,
      ...modifiers,
    };

    element.dispatchEvent(new KeyboardEvent('keydown', keyboardEventInit));
    element.dispatchEvent(new KeyboardEvent('keypress', keyboardEventInit));

    // Handle special keys
    if (mainKey === 'Enter' && element.form) {
      element.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    }

    element.dispatchEvent(new KeyboardEvent('keyup', keyboardEventInit));

    return { success: true };
  }

  /**
   * Select an option in a dropdown, by value or by visible text
   */
  async function select({ selector, value, label, force, timeout }) {
    const { element } = await waitForActionable(selector, {
      force,
      timeout,
      prepare: (el) => {
        const control = getLabelControl(el);
        if (control.tagName.toLowerCase() !== 'select') {
          throw createError(
            'INVALID_ELEMENT',
            `Element is not a select: ${describeElement(control)}`,
          );
        }
        return control;
      },
    });

    const options = Array.from(element.options);
    const byText = (text) => options.find((opt) => opt.textContent.trim() === text);
    let option;
    if (value !== undefined && value !== null) {
      option = options.find((opt) => opt.value === value);
    }
    if (!option && label !== undefined && label !== null) {
      option = byText(label);
    }
    if (!option && value !== undefined && value !== null) {
      // The value can also be the visible text of the option
      option = byText(value);
    }

    if (!option) {
      throw createError('ELEMENT_NOT_FOUND', `Option not found: ${value ?? label}`);
    }

    if (option.disabled) {
      throw createError('ELEMENT_DISABLED', `Option is disabled: ${value ?? label}`);
    }

    focusElement(element);
    setNativeValue(element, option.value);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));

    return { success: true, selectedValue: option.value, selectedText: option.textContent };
  }

  /**
   * Check a checkbox or radio button
   */
  async function check({ selector, force, timeout }) {
    return setCheckedState(selector, true, { force, timeout });
  }

  /**
   * Uncheck a checkbox
   */
  async function uncheck({ selector, force, timeout }) {
    return setCheckedState(selector, false, { force, timeout });
  }

  /**
   * Click a checkbox, radio or switch when its state is not the wanted one,
   * then verify the new state.
   * @param {string} selector
   * @param {boolean} checked
   * @param {{ force?: boolean, timeout?: number }} options
   */
  async function setCheckedState(selector, checked, { force, timeout }) {
    const prepare = (el) => {
      const control = getLabelControl(el);
      const kind = getCheckableKind(control);
      if (!kind) {
        throw createError(
          'INVALID_ELEMENT',
          `Element is not a checkbox or radio: ${describeElement(control)}`,
        );
      }
      if (!checked && (kind === 'radio' || kind === 'menuitemradio')) {
        throw createError('INVALID_ELEMENT', 'Cannot uncheck a radio button');
      }
      return control;
    };

    const current = prepare(await findElement(selector));
    if (getCheckedState(current) === checked) {
      return { success: true, checked };
    }

    const { element, target, point } = await waitForActionable(selector, {
      force,
      timeout,
      prepare,
      // Custom checkboxes often hide the input and show a styled label
      alternatives: (el) => (el.labels ? Array.from(el.labels) : []),
    });

    dispatchClick(target, point);

    const deadline = Date.now() + STATE_CHANGE_TIMEOUT;
    while (getCheckedState(element) !== checked) {
      if (Date.now() >= deadline) {
        throw createError(
          'STATE_NOT_CHANGED',
          `Clicking ${describeElement(element)} did not ${checked ? 'check' : 'uncheck'} it`,
        );
      }
      await sleep(ACTION_RETRY_INTERVAL);
    }

    return { success: true, checked };
  }

  /**
   * Scroll the page or to an element
   */
  async function scroll({ x, y, selector, direction, amount = 100 }) {
    if (selector) {
      const element = await findElement(selector);
      element.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else if (direction) {
      const scrollOptions = { behavior: 'smooth' };
      switch (direction) {
        case 'up':
          window.scrollBy({ top: -amount, ...scrollOptions });
          break;
        case 'down':
          window.scrollBy({ top: amount, ...scrollOptions });
          break;
        case 'left':
          window.scrollBy({ left: -amount, ...scrollOptions });
          break;
        case 'right':
          window.scrollBy({ left: amount, ...scrollOptions });
          break;
      }
    } else {
      window.scrollTo({
        left: x ?? window.scrollX,
        top: y ?? window.scrollY,
        behavior: 'smooth',
      });
    }

    return { success: true };
  }

  /**
   * Hover over an element
   */
  async function hover({ selector, force, timeout }) {
    const { target, point } = await waitForActionable(selector, {
      force,
      timeout,
      enabled: false,
    });

    dispatchHover(target, point);

    return { success: true };
  }

  /**
   * Upload files to a file input
   */
  async function upload({ selector, files }) {
    const element = await findElement(selector);

    if (element.type !== 'file') {
      const error = new Error('Element is not a file input');
      error.code = 'INVALID_ELEMENT';
      throw error;
    }

    // Note: For security reasons, we can't actually set files from content script
    // This would need to be handled via extension API or user interaction
    return {
      success: false,
      error: 'File upload requires user interaction for security reasons',
    };
  }

  /**
   * Get an attribute value
   */
  async function getAttribute({ selector, attribute }) {
    const element = await findElement(selector);
    return { value: element.getAttribute(attribute) };
  }

  /**
   * Get a JavaScript property value
   */
  async function getProperty({ selector, property }) {
    const element = await findElement(selector);
    const value = element[property];

    // Handle non-serializable values
    if (typeof value === 'function') {
      return { value: '[Function]' };
    }

    try {
      JSON.stringify(value);
      return { value };
    } catch {
      return { value: String(value) };
    }
  }

  /**
   * Get the value of an input element
   */
  async function getValue({ selector }) {
    const element = await findElement(selector);
    return { value: element.value ?? element.textContent };
  }

  // ==========================================================================
  // State Checks
  // ==========================================================================

  /**
   * Check if element is visible
   */
  async function isVisible({ selector }) {
    const element = getElement(selector);
    return { visible: element ? isElementVisible(element) : false };
  }

  /**
   * Check if element is enabled
   */
  async function isEnabled({ selector }) {
    const element = await findElement(selector);
    return { enabled: !isElementDisabled(element) };
  }

  /**
   * Check if checkbox/radio is checked
   */
  async function isChecked({ selector }) {
    const element = await findElement(selector);
    return { checked: element.checked ?? false };
  }

  // ==========================================================================
  // Semantic Locators
  // ==========================================================================

  /**
   * Find element by ARIA role and optional name
   */
  async function findByRole({ role, name, index = 0 }) {
    const elements = [];

    // Find by explicit role
    document.querySelectorAll(`[role="${role}"]`).forEach((el) => {
      if (isElementVisible(el)) {
        elements.push(el);
      }
    });

    // Find by implicit role
    document.querySelectorAll('*').forEach((el) => {
      if (getRole(el) === role && !el.hasAttribute('role') && isElementVisible(el)) {
        elements.push(el);
      }
    });

    // Filter by name if provided
    let matches = elements;
    if (name) {
      matches = elements.filter((el) => {
        const accessibleName = getAccessibleName(el);
        return accessibleName.toLowerCase().includes(name.toLowerCase());
      });
    }

    if (matches.length === 0) {
      const error = new Error(
        `No element found with role "${role}"${name ? ` and name "${name}"` : ''}`,
      );
      error.code = 'ELEMENT_NOT_FOUND';
      throw error;
    }

    const element = matches[index];
    if (!element) {
      const error = new Error(`Index ${index} out of range, found ${matches.length} elements`);
      error.code = 'INDEX_OUT_OF_RANGE';
      throw error;
    }

    // Store in refs
    const ref = getOrCreateRef(element);

    return {
      ref,
      role: getRole(element),
      name: getAccessibleName(element),
      count: matches.length,
    };
  }

  /**
   * Find element by associated label
   */
  async function findByLabel({ label, index = 0 }) {
    const matches = [];

    // Find by label[for]
    document.querySelectorAll('label').forEach((labelEl) => {
      if (labelEl.textContent.toLowerCase().includes(label.toLowerCase())) {
        let target;
        if (labelEl.htmlFor) {
          // An id can hold characters that a CSS selector does not accept.
          // oxlint-disable-next-line unicorn/prefer-query-selector
          target = document.getElementById(labelEl.htmlFor);
        } else {
          target = labelEl.querySelector('input, select, textarea');
        }
        if (target && isElementVisible(target)) {
          matches.push(target);
        }
      }
    });

    // Find by aria-label
    document.querySelectorAll(`[aria-label*="${label}" i]`).forEach((el) => {
      if (isElementVisible(el) && !matches.includes(el)) {
        matches.push(el);
      }
    });

    // Find by placeholder
    document.querySelectorAll(`[placeholder*="${label}" i]`).forEach((el) => {
      if (isElementVisible(el) && !matches.includes(el)) {
        matches.push(el);
      }
    });

    if (matches.length === 0) {
      const error = new Error(`No element found with label "${label}"`);
      error.code = 'ELEMENT_NOT_FOUND';
      throw error;
    }

    const element = matches[index];
    if (!element) {
      const error = new Error(`Index ${index} out of range, found ${matches.length} elements`);
      error.code = 'INDEX_OUT_OF_RANGE';
      throw error;
    }

    const ref = getOrCreateRef(element);

    return {
      ref,
      tagName: element.tagName.toLowerCase(),
      type: element.type || null,
      count: matches.length,
    };
  }

  /**
   * Find element by text content
   */
  async function findByText({ text, exact = false, index = 0 }) {
    const matches = [];
    const searchText = text.toLowerCase();

    // Walk through all elements
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT, {
      acceptNode: (node) => {
        if (!isElementVisible(node)) {
          return NodeFilter.FILTER_REJECT;
        }
        const nodeText = node.textContent?.toLowerCase() || '';
        if (exact ? nodeText === searchText : nodeText.includes(searchText)) {
          return NodeFilter.FILTER_ACCEPT;
        }
        return NodeFilter.FILTER_SKIP;
      },
    });

    let node;
    while ((node = walker.nextNode())) {
      // Prefer leaf nodes (most specific match)
      const hasMatchingChild = Array.from(node.children).some((child) => {
        const childText = child.textContent?.toLowerCase() || '';
        return exact ? childText === searchText : childText.includes(searchText);
      });

      if (!hasMatchingChild) {
        matches.push(node);
      }
    }

    if (matches.length === 0) {
      const error = new Error(`No element found with text "${text}"`);
      error.code = 'ELEMENT_NOT_FOUND';
      throw error;
    }

    const element = matches[index];
    if (!element) {
      const error = new Error(`Index ${index} out of range, found ${matches.length} elements`);
      error.code = 'INDEX_OUT_OF_RANGE';
      throw error;
    }

    const ref = getOrCreateRef(element);

    return {
      ref,
      tagName: element.tagName.toLowerCase(),
      text: element.textContent.slice(0, 100),
      count: matches.length,
    };
  }

  /**
   * Find element by placeholder text
   */
  async function findByPlaceholder({ placeholder, index = 0 }) {
    const matches = Array.from(
      document.querySelectorAll(`[placeholder*="${placeholder}" i]`),
    ).filter(isElementVisible);

    if (matches.length === 0) {
      const error = new Error(`No element found with placeholder "${placeholder}"`);
      error.code = 'ELEMENT_NOT_FOUND';
      throw error;
    }

    const element = matches[index];
    if (!element) {
      const error = new Error(`Index ${index} out of range, found ${matches.length} elements`);
      error.code = 'INDEX_OUT_OF_RANGE';
      throw error;
    }

    const ref = getOrCreateRef(element);

    return {
      ref,
      tagName: element.tagName.toLowerCase(),
      type: element.type || null,
      placeholder: element.placeholder,
      count: matches.length,
    };
  }

  // ==========================================================================
  // Data Extraction
  // ==========================================================================

  /**
   * Get HTML content
   */
  async function getHTML({ selector }) {
    if (selector) {
      const element = await findElement(selector);
      return { html: element.outerHTML };
    }
    return { html: document.documentElement.outerHTML };
  }

  /**
   * Get text content
   */
  async function getText({ selector }) {
    if (selector) {
      const element = await findElement(selector);
      return { text: element.textContent };
    }
    // The rendered text: innerText leaves out hidden elements, scripts and styles.
    // oxlint-disable-next-line unicorn/prefer-dom-node-text-content
    return { text: document.body.innerText };
  }

  /**
   * Take a full-page screenshot using canvas
   */
  async function screenshot({ fullPage }) {
    if (!fullPage) {
      // Visible area screenshot is handled by background script
      return { error: 'Use background script for visible screenshot' };
    }

    // Full page screenshot implementation
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    const width = document.documentElement.scrollWidth;
    const height = document.documentElement.scrollHeight;

    canvas.width = width;
    canvas.height = height;

    // This is a simplified version - full implementation would need
    // to scroll and stitch multiple captures
    return {
      error: 'Full page screenshot not yet implemented in content script',
      dimensions: { width, height },
    };
  }

  // ==========================================================================
  // JavaScript Execution
  // ==========================================================================

  /**
   * Evaluate JavaScript code
   */
  async function evaluate({ code }) {
    try {
      // Use Function constructor to evaluate in page context
      // eslint-disable-next-line no-new-func
      const fn = new Function(`return (async () => { ${code} })()`);
      const result = await fn();

      // Handle non-serializable results
      try {
        JSON.stringify(result);
        return { result };
      } catch {
        return { result: String(result) };
      }
    } catch (error) {
      return {
        error: {
          code: 'EVAL_ERROR',
          message: error.message,
        },
      };
    }
  }

  // ==========================================================================
  // Waiting
  // ==========================================================================

  const SELECTOR_STATES = ['visible', 'hidden', 'attached', 'detached'];

  /**
   * Wait for an element to reach a state:
   * - visible: in the page and visible (default)
   * - hidden: not in the page, or not visible
   * - attached: in the page
   * - detached: not in the page
   * For "visible" and "attached", the result has a ref to the element.
   */
  async function waitForSelector({ selector, timeout = 30000, state = 'visible' }) {
    if (!SELECTOR_STATES.includes(state)) {
      throw createError(
        'INVALID_STATE',
        `Invalid state: ${state}. Use one of: ${SELECTOR_STATES.join(', ')}`,
      );
    }

    const startTime = Date.now();

    for (;;) {
      const element = getElement(selector);
      const attached = Boolean(element && element.isConnected);
      const visible = attached && isElementVisible(element);
      const reached = {
        visible,
        hidden: !visible,
        attached,
        detached: !attached,
      }[state];

      if (reached) {
        if (!attached || state === 'hidden' || state === 'detached') {
          return { success: true, state };
        }

        const ref = getOrCreateRef(element);

        return {
          success: true,
          state,
          ref,
          element: {
            tagName: element.tagName.toLowerCase(),
            id: element.id || null,
            className: element.className || null,
          },
        };
      }

      if (Date.now() - startTime >= timeout) {
        throw createError(
          'TIMEOUT',
          `Timeout ${timeout}ms waiting for selector "${selector}" to be ${state}`,
        );
      }
      await sleep(100);
    }
  }

  /**
   * Compile JavaScript code to an async function: an expression ("a > 1"),
   * or a function body with `return`
   * @param {string} code
   * @returns {() => Promise<unknown>}
   */
  function compileCondition(code) {
    // The content script does not see the globals of the page scripts (Xray
    // vision): resolve the names of the code in the page window, so that
    // "window.appReady" and "appReady" read the value of the page. This does
    // not use eval in the page, so the Content Security Policy of the page
    // does not block it.
    let fn;
    try {
      // eslint-disable-next-line no-new-func
      fn = new Function('pageWindow', `with (pageWindow) { return (async () => (${code}))(); }`);
    } catch {
      // eslint-disable-next-line no-new-func
      fn = new Function('pageWindow', `with (pageWindow) { return (async () => { ${code} })(); }`);
    }
    return () => fn(getPageWindow());
  }

  /**
   * Get the window of the page scripts (without the Xray vision of the
   * content script), or the window of the content script
   * @returns {Window}
   */
  function getPageWindow() {
    try {
      return window.wrappedJSObject || window;
    } catch {
      return window;
    }
  }

  /**
   * Convert a value of the page to a value that the extension can send: a DOM
   * node becomes a short description ("<button#submit>"), a value that JSON
   * cannot represent becomes a string.
   * @param {unknown} value
   * @returns {unknown}
   */
  function toSendableValue(value) {
    try {
      if (
        value &&
        typeof value === 'object' &&
        typeof value.nodeType === 'number' &&
        typeof value.nodeName === 'string'
      ) {
        const id = value.id ? `#${value.id}` : '';
        return `<${value.nodeName.toLowerCase()}${id}>`;
      }
      const json = JSON.stringify(value);
      return json === undefined ? String(value) : JSON.parse(json);
    } catch {
      try {
        return String(value);
      } catch {
        return true;
      }
    }
  }

  /**
   * Wait until a JavaScript condition is truthy. A function value is called.
   * The result has the value of the condition.
   */
  async function waitForFunction({ code, timeout = 30000, polling = 100 }) {
    let condition;
    try {
      condition = compileCondition(code);
    } catch (error) {
      throw createError('EVAL_ERROR', error.message);
    }

    const startTime = Date.now();
    const interval = Math.max(Number(polling) || 100, 10);

    for (;;) {
      let value;
      try {
        value = await condition();
        if (typeof value === 'function') {
          value = await value();
        }
      } catch (error) {
        throw createError('EVAL_ERROR', error.message);
      }

      if (value) {
        return { success: true, value: toSendableValue(value) };
      }

      if (Date.now() - startTime >= timeout) {
        throw createError('TIMEOUT', `Timeout ${timeout}ms waiting for function: ${code}`);
      }
      await sleep(interval);
    }
  }

  /**
   * Wait until the page is loaded and loads no new resource for `idleTime`
   * ms. This approximation uses the resource timing entries: a request that
   * is still pending is not seen.
   */
  async function waitForNetworkIdle({ timeout = 30000, idleTime = 500 }) {
    const startTime = Date.now();
    const countResources = () =>
      typeof performance !== 'undefined' && performance.getEntriesByType
        ? performance.getEntriesByType('resource').length
        : 0;

    let lastCount = countResources();
    let lastChange = Date.now();

    for (;;) {
      const count = countResources();
      if (count !== lastCount) {
        lastCount = count;
        lastChange = Date.now();
      }

      if (document.readyState === 'complete' && Date.now() - lastChange >= idleTime) {
        return { success: true };
      }

      if (Date.now() - startTime >= timeout) {
        throw createError('TIMEOUT', `Timeout ${timeout}ms waiting for network idle`);
      }
      await sleep(50);
    }
  }

  /**
   * Wait for text to appear on the page
   */
  async function waitForText({ text, timeout = 30000 }) {
    const startTime = Date.now();
    const searchText = text.toLowerCase();

    while (Date.now() - startTime < timeout) {
      if (document.body.textContent.toLowerCase().includes(searchText)) {
        return { success: true, found: true };
      }
      await sleep(100);
    }

    const error = new Error(`Timeout waiting for text: ${text}`);
    error.code = 'TIMEOUT';
    throw error;
  }

  // ==========================================================================
  // Actionability
  // ==========================================================================

  /** Default time (ms) to wait for an element to become actionable */
  const DEFAULT_ACTION_TIMEOUT = 2000;
  /** Time (ms) between two actionability checks */
  const ACTION_RETRY_INTERVAL = 50;
  /** Time (ms) to wait for a checkbox to change its state after a click */
  const STATE_CHANGE_TIMEOUT = 500;

  /** Errors that do not go away when we wait */
  const FINAL_ERROR_CODES = new Set([
    'ELEMENT_DETACHED',
    'INVALID_ELEMENT',
    'INVALID_VALUE',
    'NOT_EDITABLE',
    'STALE_REF',
  ]);

  /** Errors for which a fallback click target (a label) can be used */
  const FALLBACK_ERROR_CODES = new Set(['ELEMENT_NOT_VISIBLE', 'ELEMENT_COVERED']);

  /** Input types that do not accept typed text */
  const NON_EDITABLE_INPUT_TYPES = new Set([
    'button',
    'checkbox',
    'file',
    'hidden',
    'image',
    'radio',
    'reset',
    'submit',
  ]);

  /** Input types where the browser rejects a malformed value */
  const VALIDATED_INPUT_TYPES = new Set([
    'date',
    'datetime-local',
    'month',
    'number',
    'time',
    'week',
  ]);

  const FOCUSABLE_SELECTOR = [
    'a[href]',
    'area[href]',
    'button',
    'input',
    'select',
    'textarea',
    'iframe',
    'summary',
    '[tabindex]',
    '[contenteditable]:not([contenteditable="false"])',
  ].join(', ');

  /**
   * Create an error with a stable code
   * @param {string} code
   * @param {string} message
   * @returns {Error}
   */
  function createError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  /**
   * Short description of an element for error messages (tag#id.class)
   * @param {Element} element
   * @returns {string}
   */
  function describeElement(element) {
    let description = element.tagName.toLowerCase();
    if (element.id) {
      description += `#${element.id}`;
    }
    const classes =
      typeof element.className === 'string'
        ? element.className.trim().split(/\s+/).filter(Boolean).slice(0, 2)
        : [];
    if (classes.length) {
      description += `.${classes.join('.')}`;
    }
    return description;
  }

  /**
   * Wait until the element of a selector can receive a user action, then
   * return it with the target and the viewport point for pointer events.
   *
   * Checks: attached, visible, enabled (unless `enabled: false`), and not
   * covered by another element at its center (elementFromPoint). The element
   * is scrolled into view when necessary. With `force`, only the element
   * lookup and `prepare` run.
   *
   * @param {string} selector
   * @param {object} [options]
   * @param {number} [options.timeout] - Time to wait for the checks to pass
   * @param {boolean} [options.force] - Skip the actionability checks
   * @param {boolean} [options.enabled] - Check that the element is enabled
   * @param {(element: Element) => Element} [options.prepare] - Validate or
   *   retarget the element (errors with a final code fail at once)
   * @param {(element: Element) => Element[]} [options.alternatives] - Other
   *   click targets when the element is hidden or covered
   * @returns {Promise<{ element: Element, target: Element, point: { x: number, y: number } }>}
   */
  async function waitForActionable(
    selector,
    {
      timeout = DEFAULT_ACTION_TIMEOUT,
      force = false,
      enabled = true,
      prepare = (element) => element,
      alternatives = () => [],
    } = {},
  ) {
    const deadline = Date.now() + (Number(timeout) || 0);

    for (;;) {
      try {
        const element = prepare(await findElement(selector));

        if (force) {
          scrollIntoViewIfNeeded(element);
          return { element, target: element, point: getCenter(element) };
        }

        try {
          return { element, ...assertActionable(element, { enabled }) };
        } catch (error) {
          if (!FALLBACK_ERROR_CODES.has(error.code)) {
            throw error;
          }
          for (const alternative of alternatives(element)) {
            try {
              return { element, ...assertActionable(alternative, { enabled: false }) };
            } catch {
              // Try the next alternative
            }
          }
          throw error;
        }
      } catch (error) {
        const isMissingRef = error.code === 'ELEMENT_NOT_FOUND' && selector.startsWith('@');
        if (FINAL_ERROR_CODES.has(error.code) || isMissingRef || Date.now() >= deadline) {
          throw error;
        }
      }

      await sleep(ACTION_RETRY_INTERVAL);
    }
  }

  /**
   * Check that an element can receive a pointer action, after scrolling it
   * into view when necessary.
   * @param {Element} element
   * @param {{ enabled: boolean }} checks
   * @returns {{ target: Element, point: { x: number, y: number } }}
   */
  function assertActionable(element, { enabled }) {
    assertVisible(element);

    if (enabled && isElementDisabled(element)) {
      throw createError('ELEMENT_DISABLED', `Element is disabled: ${describeElement(element)}`);
    }

    scrollIntoViewIfNeeded(element);
    const point = getVisibleCenter(element);
    const target = getHitTarget(element, point);

    return { target, point };
  }

  /**
   * Fail when the element is detached or not rendered. Like Playwright, an
   * element with `opacity: 0` counts as visible.
   * @param {Element} element
   */
  function assertVisible(element) {
    if (!element.isConnected) {
      throw createError(
        'ELEMENT_DETACHED',
        `Element is no longer in the page: ${describeElement(element)}`,
      );
    }

    const rect = element.getBoundingClientRect();
    const style = window.getComputedStyle(element);
    const hidden =
      rect.width <= 0 ||
      rect.height <= 0 ||
      style.display === 'none' ||
      style.visibility === 'hidden' ||
      style.visibility === 'collapse' ||
      (typeof element.checkVisibility === 'function' &&
        !element.checkVisibility({ visibilityProperty: true }));

    if (hidden) {
      throw createError(
        'ELEMENT_NOT_VISIBLE',
        `Element is not visible: ${describeElement(element)}`,
      );
    }
  }

  /**
   * Check if an element is disabled (disabled attribute, disabled fieldset or
   * aria-disabled)
   * @param {Element} element
   * @returns {boolean}
   */
  function isElementDisabled(element) {
    if (element.disabled === true) {
      return true;
    }
    try {
      if (element.matches(':disabled')) {
        return true;
      }
    } catch {
      // Ignore selectors that the element does not support
    }
    return element.getAttribute('aria-disabled') === 'true';
  }

  /**
   * Scroll an element to the center of the viewport when it is not fully in
   * the viewport
   * @param {Element} element
   */
  function scrollIntoViewIfNeeded(element) {
    const rect = element.getBoundingClientRect();
    const inViewport =
      rect.top >= 0 &&
      rect.left >= 0 &&
      rect.bottom <= window.innerHeight &&
      rect.right <= window.innerWidth;

    if (!inViewport) {
      element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    }
  }

  /**
   * Center of the element rectangle
   * @param {Element} element
   * @returns {{ x: number, y: number }}
   */
  function getCenter(element) {
    const rect = element.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  }

  /**
   * Center of the part of the element that is in the viewport
   * @param {Element} element
   * @returns {{ x: number, y: number }}
   */
  function getVisibleCenter(element) {
    const rect = element.getBoundingClientRect();
    const left = Math.max(rect.left, 0);
    const right = Math.min(rect.right, window.innerWidth);
    const top = Math.max(rect.top, 0);
    const bottom = Math.min(rect.bottom, window.innerHeight);

    if (right <= left || bottom <= top) {
      throw createError(
        'ELEMENT_NOT_VISIBLE',
        `Element is outside of the viewport: ${describeElement(element)}`,
      );
    }

    return { x: (left + right) / 2, y: (top + bottom) / 2 };
  }

  /**
   * Get the element that receives a pointer event at a point, through open
   * shadow roots
   * @param {number} x
   * @param {number} y
   * @returns {Element|null}
   */
  function deepElementFromPoint(x, y) {
    let hit = document.elementFromPoint(x, y);
    while (hit && hit.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) {
        break;
      }
      hit = inner;
    }
    return hit;
  }

  /**
   * Check if a node is the ancestor or a descendant of another one, through
   * shadow roots
   * @param {Node} ancestor
   * @param {Node|null} node
   * @returns {boolean}
   */
  function composedContains(ancestor, node) {
    let current = node;
    while (current) {
      if (current === ancestor) {
        return true;
      }
      current = current.parentNode || current.host || null;
    }
    return false;
  }

  /**
   * Get the element that receives the pointer events at the point. Fail when
   * another element covers the element.
   * @param {Element} element
   * @param {{ x: number, y: number }} point
   * @returns {Element}
   */
  function getHitTarget(element, point) {
    const hit = deepElementFromPoint(point.x, point.y);

    if (!hit) {
      throw createError(
        'ELEMENT_NOT_VISIBLE',
        `Element is not rendered at its position: ${describeElement(element)}`,
      );
    }

    if (composedContains(element, hit)) {
      return hit;
    }

    // A click on a label (or its content) activates its control
    const label = typeof hit.closest === 'function' ? hit.closest('label') : null;
    if (label && label.control === element) {
      return hit;
    }

    throw createError(
      'ELEMENT_COVERED',
      `Element ${describeElement(element)} is covered by ${describeElement(hit)}`,
    );
  }

  /**
   * Get the form control of a label, else the element itself
   * @param {Element} element
   * @returns {Element}
   */
  function getLabelControl(element) {
    if (element.tagName.toLowerCase() === 'label' && element.control) {
      return element.control;
    }
    return element;
  }

  /**
   * Lowercase type of an input element, else an empty string
   * @param {Element} element
   * @returns {string}
   */
  function getInputType(element) {
    if (element.tagName.toLowerCase() !== 'input') {
      return '';
    }
    return (element.getAttribute('type') || 'text').toLowerCase();
  }

  /**
   * Get the element that accepts text: an input, a textarea or a
   * contenteditable element (a label gives its control).
   * @param {Element} element
   * @returns {Element}
   */
  function getEditableElement(element) {
    const control = getLabelControl(element);
    const tagName = control.tagName.toLowerCase();

    const isTextControl =
      tagName === 'textarea' ||
      (tagName === 'input' && !NON_EDITABLE_INPUT_TYPES.has(getInputType(control)));

    if (!isTextControl && !control.isContentEditable) {
      throw createError(
        'NOT_EDITABLE',
        `Element does not accept text: ${describeElement(control)}`,
      );
    }

    if (isTextControl && control.readOnly) {
      throw createError('NOT_EDITABLE', `Element is read-only: ${describeElement(control)}`);
    }

    return control;
  }

  /**
   * Kind of a checkable element, else null
   * @param {Element} element
   * @returns {string|null}
   */
  function getCheckableKind(element) {
    const inputType = getInputType(element);
    if (inputType === 'checkbox' || inputType === 'radio') {
      return inputType;
    }

    const role = element.getAttribute('role');
    if (['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio'].includes(role)) {
      return role;
    }
    return null;
  }

  /**
   * Checked state of a native or ARIA checkbox, radio or switch
   * @param {Element} element
   * @returns {boolean}
   */
  function getCheckedState(element) {
    if (getInputType(element)) {
      return Boolean(element.checked);
    }
    return element.getAttribute('aria-checked') === 'true';
  }

  /**
   * Set the value with the setter of the element prototype (for example
   * HTMLInputElement.prototype). Frameworks such as React define their own
   * `value` property on the element to track changes: the native setter
   * makes sure that they see the new value as a change.
   * @param {HTMLInputElement|HTMLTextAreaElement|HTMLSelectElement} element
   * @param {string} value
   */
  function setNativeValue(element, value) {
    let proto = Object.getPrototypeOf(element);
    while (proto) {
      const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
      if (descriptor && descriptor.set) {
        descriptor.set.call(element, value);
        return;
      }
      proto = Object.getPrototypeOf(proto);
    }
    element.value = value;
  }

  /**
   * Type one character like a keyboard: keydown, keypress, beforeinput,
   * value change, input, keyup. A cancelled keydown or beforeinput event
   * stops the insertion.
   * @param {Element} element
   * @param {string} char
   */
  function typeCharacter(element, char) {
    const keyInit = { key: char, code: getKeyCode(char), bubbles: true, cancelable: true };

    const keydownAllowed = element.dispatchEvent(new KeyboardEvent('keydown', keyInit));
    if (keydownAllowed) {
      element.dispatchEvent(new KeyboardEvent('keypress', keyInit));
      insertText(element, char);
    }
    element.dispatchEvent(new KeyboardEvent('keyup', keyInit));
  }

  /**
   * Insert text at the end of an editable element and dispatch the input
   * events
   * @param {Element} element
   * @param {string} text
   */
  function insertText(element, text) {
    if (element.isContentEditable) {
      // execCommand dispatches the input events and keeps the editor history
      if (!document.execCommand('insertText', false, text)) {
        element.append(text);
        element.dispatchEvent(
          new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }),
        );
      }
      return;
    }

    const inputInit = { bubbles: true, inputType: 'insertText', data: text };
    const beforeInputAllowed = element.dispatchEvent(
      new InputEvent('beforeinput', { ...inputInit, cancelable: true }),
    );
    if (!beforeInputAllowed) {
      return;
    }

    if (element.maxLength > 0 && element.value.length >= element.maxLength) {
      return;
    }

    setNativeValue(element, element.value + text);
    element.dispatchEvent(new InputEvent('input', inputInit));
  }

  /**
   * Select all the contents of an element
   * @param {Element} element
   */
  function selectContents(element) {
    const selection = window.getSelection();
    if (!selection) {
      return;
    }
    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /**
   * Put the caret at the end of a contenteditable element
   * @param {Element} element
   */
  function placeCaretAtEnd(element) {
    selectContents(element);
    const selection = window.getSelection();
    if (selection) {
      selection.collapseToEnd();
    }
  }

  /**
   * Focus the focusable element at the target (or its closest focusable
   * ancestor). Without one, remove the focus like a click on the page does.
   * @param {Element} target
   */
  function focusElement(target) {
    const focusable =
      typeof target.closest === 'function' ? target.closest(FOCUSABLE_SELECTOR) : null;
    if (focusable) {
      if (document.activeElement !== focusable) {
        focusable.focus({ preventScroll: true });
      }
    } else if (target.isContentEditable) {
      target.focus({ preventScroll: true });
    } else if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
  }

  /**
   * Event init for mouse events at a viewport point
   * @param {{ x: number, y: number }} point
   * @param {object} [init]
   * @returns {MouseEventInit}
   */
  function mouseEventInit(point, init = {}) {
    return {
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX: point.x,
      clientY: point.y,
      screenX: point.x + (window.screenX || 0),
      screenY: point.y + (window.screenY || 0),
      button: 0,
      buttons: 0,
      detail: 0,
      ...init,
    };
  }

  /**
   * Dispatch a pointer event (a mouse event when PointerEvent is missing)
   * @param {Element} target
   * @param {string} type
   * @param {{ x: number, y: number }} point
   * @param {object} [init]
   * @returns {boolean} false when the event was cancelled
   */
  function dispatchPointerEvent(target, type, point, init = {}) {
    const PointerEventClass = typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
    return target.dispatchEvent(
      new PointerEventClass(type, {
        ...mouseEventInit(point, init),
        pointerId: 1,
        pointerType: 'mouse',
        isPrimary: true,
      }),
    );
  }

  /**
   * Dispatch a mouse event
   * @param {Element} target
   * @param {string} type
   * @param {{ x: number, y: number }} point
   * @param {object} [init]
   * @returns {boolean} false when the event was cancelled
   */
  function dispatchMouseEvent(target, type, point, init = {}) {
    return target.dispatchEvent(new MouseEvent(type, mouseEventInit(point, init)));
  }

  /**
   * Move the mouse over the target
   * @param {Element} target
   * @param {{ x: number, y: number }} point
   */
  function dispatchHover(target, point) {
    const noBubble = { bubbles: false, cancelable: false };
    dispatchPointerEvent(target, 'pointerover', point);
    dispatchPointerEvent(target, 'pointerenter', point, noBubble);
    dispatchMouseEvent(target, 'mouseover', point);
    dispatchMouseEvent(target, 'mouseenter', point, noBubble);
    dispatchPointerEvent(target, 'pointermove', point);
    dispatchMouseEvent(target, 'mousemove', point);
  }

  /**
   * Click the target like a mouse: hover, pointerdown, mousedown, focus,
   * pointerup, mouseup, click. A cancelled pointerdown stops the mouse
   * compatibility events (mousedown, mouseup), not the click.
   * @param {Element} target
   * @param {{ x: number, y: number }} point
   */
  function dispatchClick(target, point) {
    dispatchHover(target, point);

    const pointerDownAllowed = dispatchPointerEvent(target, 'pointerdown', point, { buttons: 1 });
    if (pointerDownAllowed) {
      const mouseDownAllowed = dispatchMouseEvent(target, 'mousedown', point, {
        buttons: 1,
        detail: 1,
      });
      if (mouseDownAllowed) {
        focusElement(target);
      }
    }

    dispatchPointerEvent(target, 'pointerup', point);
    if (pointerDownAllowed) {
      dispatchMouseEvent(target, 'mouseup', point, { detail: 1 });
    }

    dispatchMouseEvent(target, 'click', point, { detail: 1 });
  }

  // ==========================================================================
  // Utilities
  // ==========================================================================

  /**
   * Find a single element by ref or selector
   * @param {string} selector - Ref (@e1) or CSS selector
   * @returns {Element}
   */
  async function findElement(selector) {
    const element = getElement(selector);
    if (!element) {
      if (selector.startsWith('@e')) {
        throw createError('ELEMENT_DETACHED', `Element of ${selector} is no longer in the page`);
      }
      throw createError('ELEMENT_NOT_FOUND', `Element not found: ${selector}`);
    }
    return element;
  }

  /**
   * Get the frame ID of a window or of a frame element (iframe, frame). Works
   * for cross-origin frames.
   * @param {Window|Element} target
   * @returns {number|null}
   */
  function getFrameIdOf(target) {
    try {
      const frameId = browser.runtime.getFrameId(target);
      return typeof frameId === 'number' && frameId >= 0 ? frameId : null;
    } catch {
      return null;
    }
  }

  /**
   * Get key code for a key name
   * @param {string} key
   * @returns {string}
   */
  function getKeyCode(key) {
    const keyCodes = {
      Enter: 'Enter',
      Tab: 'Tab',
      Escape: 'Escape',
      Backspace: 'Backspace',
      Delete: 'Delete',
      ArrowUp: 'ArrowUp',
      ArrowDown: 'ArrowDown',
      ArrowLeft: 'ArrowLeft',
      ArrowRight: 'ArrowRight',
      Home: 'Home',
      End: 'End',
      PageUp: 'PageUp',
      PageDown: 'PageDown',
      Space: 'Space',
      ' ': 'Space',
    };
    return keyCodes[key] || `Key${key.toUpperCase()}`;
  }

  /**
   * Check if an element is visible
   * @param {Element} element
   * @returns {boolean}
   */
  function isElementVisible(element) {
    const style = window.getComputedStyle(element);
    const rect = element.getBoundingClientRect();

    return (
      style.display !== 'none' &&
      style.visibility !== 'hidden' &&
      style.opacity !== '0' &&
      rect.width > 0 &&
      rect.height > 0
    );
  }

  /**
   * Sleep for a given duration
   * @param {number} ms
   * @returns {Promise<void>}
   */
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  console.log('[Fox Pilot] Content script loaded');
})();
