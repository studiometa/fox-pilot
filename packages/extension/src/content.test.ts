import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const source = readFileSync(new URL('./content.js', import.meta.url), 'utf-8');

// =============================================================================
// Minimal fake DOM: enough for the content script actions
// =============================================================================

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface RecordedEvent {
  type: string;
  target: FakeElement;
  event: FakeEvent;
}

class FakeEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  target: FakeElement | null = null;
  [key: string]: any;

  constructor(type: string, init: Record<string, any> = {}) {
    Object.assign(this, init);
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
  }

  preventDefault() {
    if (this.cancelable) {
      this.defaultPrevented = true;
    }
  }
}

class FakeMouseEvent extends FakeEvent {}
class FakePointerEvent extends FakeMouseEvent {}
class FakeKeyboardEvent extends FakeEvent {}
class FakeInputEvent extends FakeEvent {}

class FakeElement {
  tagName: string;
  doc: FakeDocument;
  attributes = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | FakeDocument | null = null;
  listeners: Record<string, Array<(event: FakeEvent) => void>> = {};
  rect: Rect = { left: 10, top: 10, width: 100, height: 20 };
  style = { display: 'block', visibility: 'visible', opacity: '1' };
  disabled = false;
  isContentEditable = false;
  text = '';
  scrolledWith: unknown = null;
  onScrollIntoView: (() => void) | null = null;

  constructor(doc: FakeDocument, tagName: string, attributes: Record<string, string> = {}) {
    this.doc = doc;
    this.tagName = tagName.toUpperCase();
    for (const [name, value] of Object.entries(attributes)) {
      this.attributes.set(name, value);
    }
  }

  get id() {
    return this.getAttribute('id') || '';
  }

  get className() {
    return this.getAttribute('class') || '';
  }

  getAttribute(name: string) {
    return this.attributes.has(name) ? this.attributes.get(name)! : null;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }

  hasAttribute(name: string) {
    return this.attributes.has(name);
  }

  removeAttribute(name: string) {
    this.attributes.delete(name);
  }

  append(...nodes: Array<FakeElement | string>) {
    for (const node of nodes) {
      if (typeof node === 'string') {
        this.text += node;
      } else {
        node.parentNode = this;
        this.children.push(node);
      }
    }
    return this;
  }

  remove() {
    if (this.parentNode instanceof FakeElement) {
      this.parentNode.children = this.parentNode.children.filter((child) => child !== this);
    }
    this.parentNode = null;
  }

  get textContent(): string {
    return this.text + this.children.map((child) => child.textContent).join('');
  }

  set textContent(value: string) {
    this.text = value;
    this.children = [];
  }

  get isConnected(): boolean {
    let node: FakeElement | FakeDocument | null = this;
    while (node instanceof FakeElement) {
      node = node.parentNode;
    }
    return node === this.doc;
  }

  getBoundingClientRect() {
    const { left, top, width, height } = this.rect;
    return {
      left,
      top,
      width,
      height,
      x: left,
      y: top,
      right: left + width,
      bottom: top + height,
      toJSON: () => this.rect,
    };
  }

  matches(selector: string): boolean {
    if (selector === ':disabled') {
      return this.disabled;
    }
    return selector.split(',').some((part) => matchesSimple(this, part.trim()));
  }

  closest(selector: string): FakeElement | null {
    let node: FakeElement | FakeDocument | null = this;
    while (node instanceof FakeElement) {
      if (node.matches(selector)) {
        return node;
      }
      node = node.parentNode;
    }
    return null;
  }

  contains(node: FakeElement | null): boolean {
    while (node) {
      if (node === this) {
        return true;
      }
      node = node.parentNode instanceof FakeElement ? node.parentNode : null;
    }
    return false;
  }

  addEventListener(type: string, listener: (event: FakeEvent) => void) {
    (this.listeners[type] ??= []).push(listener);
  }

  dispatchEvent(event: FakeEvent): boolean {
    event.target = this;
    this.doc.events.push({ type: event.type, target: this, event });

    let node: FakeElement | FakeDocument | null = this;
    while (node instanceof FakeElement) {
      for (const listener of node.listeners[event.type] ?? []) {
        listener(event);
      }
      if (!event.bubbles) {
        break;
      }
      node = node.parentNode;
    }

    if (event.type === 'click' && !event.defaultPrevented) {
      this.activate();
    }

    return !event.defaultPrevented;
  }

  /** Activation behavior of a click: toggle a checkbox, forward a label click */
  activate() {
    let node: FakeElement | FakeDocument | null = this;
    while (node instanceof FakeElement) {
      if (node instanceof FakeInput && (node.type === 'checkbox' || node.type === 'radio')) {
        node.checked = node.type === 'radio' ? true : !node.checked;
        return;
      }
      if (node instanceof FakeLabel && node.control && node.control !== this) {
        node.control.dispatchEvent(
          new FakeMouseEvent('click', { bubbles: true, cancelable: true }),
        );
        return;
      }
      node = node.parentNode;
    }
  }

  focus() {
    this.doc.activeElement = this;
    this.doc.events.push({ type: 'focus', target: this, event: new FakeEvent('focus') });
  }

  blur() {
    this.doc.activeElement = this.doc.body;
  }

  scrollIntoView(options: unknown) {
    this.scrolledWith = options;
    this.onScrollIntoView?.();
  }
}

function matchesSimple(element: FakeElement, selector: string): boolean {
  const match = /^([a-z]*)((?:\[[^\]]+\])*)/i.exec(selector.replace(/:not\(.*\)/, ''));
  if (!match) {
    return false;
  }
  const [, tag, attrs] = match;
  if (tag && element.tagName !== tag.toUpperCase()) {
    return false;
  }
  if (!tag && !attrs) {
    return false;
  }
  for (const [, attr] of (attrs ?? '').matchAll(/\[([^\]=]+)(?:=[^\]]*)?\]/g)) {
    if (!element.hasAttribute(attr!)) {
      return false;
    }
  }
  return true;
}

class FakeInput extends FakeElement {
  private currentValue = '';
  checked = false;
  readOnly = false;
  maxLength = -1;

  constructor(doc: FakeDocument, attributes: Record<string, string> = {}) {
    super(doc, 'input', attributes);
  }

  get value() {
    return this.currentValue;
  }

  set value(value: string) {
    this.doc.nativeValueSets.push(value);
    // Like browsers: a number input drops a value that is not a number
    if (this.type === 'number' && value !== '' && Number.isNaN(Number(value))) {
      this.currentValue = '';
      return;
    }
    this.currentValue = String(value);
  }

  get type() {
    return (this.getAttribute('type') || 'text').toLowerCase();
  }

  get labels(): FakeLabel[] {
    return this.doc
      .all()
      .filter((el): el is FakeLabel => el instanceof FakeLabel && el.control === this);
  }
}

class FakeTextArea extends FakeElement {
  private currentValue = '';
  readOnly = false;
  maxLength = -1;

  constructor(doc: FakeDocument) {
    super(doc, 'textarea');
  }

  get value() {
    return this.currentValue;
  }

  set value(value: string) {
    this.doc.nativeValueSets.push(value);
    this.currentValue = String(value);
  }
}

class FakeOption extends FakeElement {
  constructor(doc: FakeDocument, value: string, text: string, disabled = false) {
    super(doc, 'option', { value });
    this.text = text;
    this.disabled = disabled;
  }

  get value() {
    return this.getAttribute('value') ?? this.text;
  }
}

class FakeSelect extends FakeElement {
  private currentValue = '';

  constructor(doc: FakeDocument, options: FakeOption[]) {
    super(doc, 'select');
    this.append(...options);
    this.currentValue = options[0]?.value ?? '';
  }

  get options() {
    return this.children.filter((child): child is FakeOption => child instanceof FakeOption);
  }

  get value() {
    return this.currentValue;
  }

  set value(value: string) {
    this.doc.nativeValueSets.push(value);
    this.currentValue = value;
  }
}

class FakeLabel extends FakeElement {
  constructor(doc: FakeDocument, attributes: Record<string, string> = {}) {
    super(doc, 'label', attributes);
  }

  get control(): FakeElement | null {
    const htmlFor = this.getAttribute('for');
    if (htmlFor) {
      // Like the content script: an id can hold characters that a CSS selector does not accept.
      // oxlint-disable-next-line unicorn/prefer-query-selector
      return this.doc.getElementById(htmlFor);
    }
    const find = (el: FakeElement): FakeElement | null => {
      for (const child of el.children) {
        if (child instanceof FakeInput) {
          return child;
        }
        const found = find(child);
        if (found) {
          return found;
        }
      }
      return null;
    };
    return find(this);
  }
}

class FakeDocument {
  events: RecordedEvent[] = [];
  nativeValueSets: string[] = [];
  selectors = new Map<string, FakeElement>();
  documentElement: FakeElement;
  body: FakeElement;
  activeElement: FakeElement;
  execCommands: Array<[string, string | undefined]> = [];
  readyState = 'complete';
  baseURI = 'https://shop.example/';
  /** Resource timing entries of the page */
  resources: object[] = [];

  constructor() {
    this.documentElement = new FakeElement(this, 'html');
    this.documentElement.parentNode = this;
    this.documentElement.rect = { left: 0, top: 0, width: 1000, height: 800 };
    this.body = new FakeElement(this, 'body');
    this.body.rect = { left: 0, top: 0, width: 1000, height: 800 };
    this.documentElement.append(this.body);
    this.activeElement = this.body;
  }

  /** Add an element to the body and make it reachable with a selector */
  add<T extends FakeElement>(selector: string, element: T, parent: FakeElement = this.body): T {
    parent.append(element);
    this.selectors.set(selector, element);
    return element;
  }

  querySelector(selector: string) {
    return this.selectors.get(selector) ?? null;
  }

  querySelectorAll(selector: string) {
    const element = this.selectors.get(selector);
    return element ? [element] : [];
  }

  all(): FakeElement[] {
    const result: FakeElement[] = [];
    const walk = (el: FakeElement) => {
      result.push(el);
      el.children.forEach(walk);
    };
    walk(this.documentElement);
    return result;
  }

  getElementById(id: string) {
    return this.all().find((el) => el.id === id) ?? null;
  }

  /** The last rendered element in tree order at the point is on top */
  elementFromPoint(x: number, y: number) {
    const hits = this.all().filter((el) => {
      const r = el.getBoundingClientRect();
      return (
        el.style.display !== 'none' && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      );
    });
    return hits.at(-1) ?? null;
  }

  execCommand(command: string, _ui: boolean, value?: string) {
    this.execCommands.push([command, value]);
    return false;
  }

  createRange() {
    return { selectNodeContents: () => null, collapse: () => null };
  }

  /** Events of some types, in order */
  eventTypes(types?: string[]) {
    return this.events.map((e) => e.type).filter((type) => !types || types.includes(type));
  }
}

const POINTER_TYPES = [
  'pointerover',
  'pointerenter',
  'mouseover',
  'mouseenter',
  'pointermove',
  'mousemove',
  'pointerdown',
  'mousedown',
  'focus',
  'pointerup',
  'mouseup',
  'click',
];

/**
 * Load content.js in an isolated context with a fake DOM, and return a
 * function that sends a message to it like the background script does.
 */
function loadContent() {
  const doc = new FakeDocument();
  let listener:
    | ((message: unknown, sender: unknown, sendResponse: (r: any) => void) => void)
    | null = null;

  const windowListeners: Record<string, Array<() => void>> = {};
  const window: Record<string, any> = {
    location: { href: 'https://shop.example/', origin: 'https://shop.example' },
    addEventListener: (type: string, fn: () => void) => (windowListeners[type] ??= []).push(fn),
    removeEventListener: (type: string, fn: () => void) => {
      windowListeners[type] = (windowListeners[type] ?? []).filter((listener) => listener !== fn);
    },
    dispatch: (type: string) => (windowListeners[type] ?? []).forEach((fn) => fn()),
    innerWidth: 1000,
    innerHeight: 800,
    screenX: 0,
    screenY: 0,
    getComputedStyle: (el: FakeElement) => el.style,
    getSelection: () => null,
  };

  const context = createContext({
    window,
    document: doc,
    performance: { getEntriesByType: () => doc.resources },
    URL,
    browser: {
      runtime: {
        onMessage: { addListener: (fn: typeof listener) => (listener = fn) },
      },
    },
    console: { log: () => null, warn: () => null, error: () => null },
    setTimeout,
    clearTimeout,
    Event: FakeEvent,
    MouseEvent: FakeMouseEvent,
    PointerEvent: FakePointerEvent,
    KeyboardEvent: FakeKeyboardEvent,
    InputEvent: FakeInputEvent,
  });
  runInContext(source, context);

  const send = (action: string, params: object = {}, refBase?: number) =>
    new Promise<any>((resolve) => listener!({ action, params, refBase }, {}, resolve));

  /** Send a message and turn an error response into a rejection */
  const run = async (action: string, params: object = {}, refBase?: number) => {
    const response = await send(action, params, refBase);
    if (response && response.__foxPilotError) {
      throw Object.assign(new Error(response.__foxPilotError.message), response.__foxPilotError);
    }
    return response.__foxPilotResult;
  };

  return { doc, window, send, run };
}

// =============================================================================
// Tests
// =============================================================================

describe('content script actions', () => {
  let env: ReturnType<typeof loadContent>;
  let doc: FakeDocument;

  beforeEach(() => {
    env = loadContent();
    doc = env.doc;
  });

  describe('errors', () => {
    it('sends errors with a marker that the background script recognizes', async () => {
      const response = await env.send('click', { selector: '#missing', timeout: 0 });
      expect(response).toEqual({
        __foxPilotError: { code: 'ELEMENT_NOT_FOUND', message: 'Element not found: #missing' },
        __foxPilotRefCounter: 0,
      });
    });

    it('fails at once for an unknown ref', async () => {
      const start = Date.now();
      await expect(env.run('click', { selector: '@e99', timeout: 5000 })).rejects.toMatchObject({
        code: 'STALE_REF',
      });
      expect(Date.now() - start).toBeLessThan(1000);
    });
  });

  describe('click', () => {
    it('dispatches the full pointer and mouse event sequence', async () => {
      const button = doc.add('#submit', new FakeElement(doc, 'button', { id: 'submit' }));

      await env.run('click', { selector: '#submit' });

      expect(doc.eventTypes(POINTER_TYPES)).toEqual(POINTER_TYPES);
      expect(doc.events.every((e) => e.target === button)).toBe(true);
      expect(doc.activeElement).toBe(button);

      const click = doc.events.find((e) => e.type === 'click')!.event;
      expect(click).toBeInstanceOf(FakeMouseEvent);
      expect(click).toMatchObject({
        clientX: 60,
        clientY: 20,
        button: 0,
        detail: 1,
        bubbles: true,
      });
      const pointerdown = doc.events.find((e) => e.type === 'pointerdown')!.event;
      expect(pointerdown).toBeInstanceOf(FakePointerEvent);
      expect(pointerdown).toMatchObject({ pointerType: 'mouse', isPrimary: true, buttons: 1 });
    });

    it('dispatches the events on the child that is at the click point', async () => {
      const button = doc.add('#submit', new FakeElement(doc, 'button'));
      const icon = new FakeElement(doc, 'span');
      button.append(icon);
      let clicked = false;
      button.addEventListener('click', () => (clicked = true));

      await env.run('click', { selector: '#submit' });

      expect(doc.events.find((e) => e.type === 'click')!.target).toBe(icon);
      expect(clicked).toBe(true);
      expect(doc.activeElement).toBe(button);
    });

    it('skips mousedown and mouseup when pointerdown is cancelled', async () => {
      const button = doc.add('#submit', new FakeElement(doc, 'button'));
      button.addEventListener('pointerdown', (event) => event.preventDefault());

      await env.run('click', { selector: '#submit' });

      const types = doc.eventTypes();
      expect(types).not.toContain('mousedown');
      expect(types).not.toContain('mouseup');
      expect(types).toContain('pointerup');
      expect(types.at(-1)).toBe('click');
    });

    it('scrolls the element into view when it is outside of the viewport', async () => {
      const button = doc.add('#far', new FakeElement(doc, 'button'));
      button.rect = { left: 10, top: 2000, width: 100, height: 20 };
      button.onScrollIntoView = () =>
        (button.rect = { left: 10, top: 390, width: 100, height: 20 });

      await env.run('click', { selector: '#far' });

      expect(button.scrolledWith).toEqual({
        block: 'center',
        inline: 'center',
        behavior: 'instant',
      });
      expect(doc.events.find((e) => e.type === 'click')!.event.clientY).toBe(400);
    });

    it('does not scroll an element that is in the viewport', async () => {
      const button = doc.add('#near', new FakeElement(doc, 'button'));

      await env.run('click', { selector: '#near' });

      expect(button.scrolledWith).toBeNull();
    });

    it('fails with ELEMENT_NOT_VISIBLE for a hidden element', async () => {
      const button = doc.add('#hidden', new FakeElement(doc, 'button'));
      button.style.display = 'none';

      await expect(env.run('click', { selector: '#hidden', timeout: 100 })).rejects.toMatchObject({
        code: 'ELEMENT_NOT_VISIBLE',
      });
      expect(doc.eventTypes(['click'])).toEqual([]);
    });

    it('fails with ELEMENT_NOT_VISIBLE for an element without size', async () => {
      const button = doc.add('#empty', new FakeElement(doc, 'button'));
      button.rect = { left: 10, top: 10, width: 0, height: 0 };

      await expect(env.run('click', { selector: '#empty', timeout: 0 })).rejects.toMatchObject({
        code: 'ELEMENT_NOT_VISIBLE',
      });
    });

    it('fails with ELEMENT_DISABLED for a disabled element', async () => {
      const button = doc.add('#disabled', new FakeElement(doc, 'button'));
      button.disabled = true;

      await expect(env.run('click', { selector: '#disabled', timeout: 100 })).rejects.toMatchObject(
        {
          code: 'ELEMENT_DISABLED',
        },
      );
    });

    it('fails with ELEMENT_DISABLED for aria-disabled="true"', async () => {
      doc.add('#aria', new FakeElement(doc, 'div', { role: 'button', 'aria-disabled': 'true' }));

      await expect(env.run('click', { selector: '#aria', timeout: 0 })).rejects.toMatchObject({
        code: 'ELEMENT_DISABLED',
      });
    });

    it('fails with ELEMENT_COVERED when another element is on top', async () => {
      doc.add('#button', new FakeElement(doc, 'button', { id: 'button' }));
      const overlay = doc.add('#overlay', new FakeElement(doc, 'div', { class: 'modal-backdrop' }));
      overlay.rect = { left: 0, top: 0, width: 1000, height: 800 };

      await expect(env.run('click', { selector: '#button', timeout: 100 })).rejects.toMatchObject({
        code: 'ELEMENT_COVERED',
        message: 'Element button#button is covered by div.modal-backdrop',
      });
      expect(doc.eventTypes(['click'])).toEqual([]);
    });

    it('clicks a covered element with force', async () => {
      const button = doc.add('#button', new FakeElement(doc, 'button'));
      const overlay = doc.add('#overlay', new FakeElement(doc, 'div'));
      overlay.rect = { left: 0, top: 0, width: 1000, height: 800 };

      await env.run('click', { selector: '#button', force: true });

      expect(doc.events.find((e) => e.type === 'click')!.target).toBe(button);
    });

    it('waits until the element becomes enabled', async () => {
      const button = doc.add('#later', new FakeElement(doc, 'button'));
      button.disabled = true;
      setTimeout(() => (button.disabled = false), 100);

      await env.run('click', { selector: '#later', timeout: 2000 });

      expect(doc.eventTypes(['click'])).toEqual(['click']);
    });

    it('waits until a CSS selector matches', async () => {
      setTimeout(() => doc.add('#late', new FakeElement(doc, 'button')), 100);

      await env.run('click', { selector: '#late', timeout: 2000 });

      expect(doc.eventTypes(['click'])).toEqual(['click']);
    });

    it('fails with ELEMENT_DETACHED for a ref to a removed element', async () => {
      const button = doc.add('#gone', new FakeElement(doc, 'button'));
      const { ref } = await env.run('waitForSelector', { selector: '#gone', timeout: 100 });
      button.remove();

      await expect(env.run('click', { selector: ref, timeout: 5000 })).rejects.toMatchObject({
        code: 'ELEMENT_DETACHED',
      });
    });
  });

  describe('fill', () => {
    it('sets the value with the native setter and dispatches input and change', async () => {
      const input = doc.add('#email', new FakeInput(doc, { type: 'email' }));
      // Like React: an own "value" property that tracks the value
      const tracked: string[] = [];
      Object.defineProperty(input, 'value', {
        configurable: true,
        get: () => Object.getOwnPropertyDescriptor(FakeInput.prototype, 'value')!.get!.call(input),
        set: (value: string) => tracked.push(value),
      });

      await env.run('fill', { selector: '#email', text: 'user@example.com' });

      expect(tracked).toEqual([]);
      expect(doc.nativeValueSets).toEqual(['user@example.com']);
      expect(input.value).toBe('user@example.com');
      expect(doc.eventTypes(['input', 'change'])).toEqual(['input', 'change']);
      expect(doc.activeElement).toBe(input);
    });

    it('replaces the existing value', async () => {
      const input = doc.add('#name', new FakeInput(doc));
      input.value = 'old';

      await env.run('fill', { selector: '#name', text: 'new' });

      expect(input.value).toBe('new');
    });

    it('fills a textarea', async () => {
      const textarea = doc.add('#bio', new FakeTextArea(doc));

      await env.run('fill', { selector: '#bio', text: 'Hello' });

      expect(textarea.value).toBe('Hello');
    });

    it('fills the control of a label', async () => {
      const input = new FakeInput(doc, { id: 'city' });
      doc.body.append(input);
      doc.add('#label', new FakeLabel(doc, { for: 'city' }));

      await env.run('fill', { selector: '#label', text: 'Paris' });

      expect(input.value).toBe('Paris');
    });

    it('fails with NOT_EDITABLE for a checkbox, a button or a div', async () => {
      doc.add('#checkbox', new FakeInput(doc, { type: 'checkbox' }));
      doc.add('#button', new FakeElement(doc, 'button'));
      doc.add('#div', new FakeElement(doc, 'div'));

      for (const selector of ['#checkbox', '#button', '#div']) {
        await expect(env.run('fill', { selector, text: 'x', timeout: 5000 })).rejects.toMatchObject(
          {
            code: 'NOT_EDITABLE',
          },
        );
      }
    });

    it('fails with NOT_EDITABLE for a read-only input', async () => {
      const input = doc.add('#readonly', new FakeInput(doc));
      input.readOnly = true;

      await expect(env.run('fill', { selector: '#readonly', text: 'x' })).rejects.toMatchObject({
        code: 'NOT_EDITABLE',
      });
    });

    it('fails with INVALID_VALUE when a number input rejects the text', async () => {
      doc.add('#age', new FakeInput(doc, { type: 'number' }));

      await expect(env.run('fill', { selector: '#age', text: 'abc' })).rejects.toMatchObject({
        code: 'INVALID_VALUE',
      });
    });

    it('fails with ELEMENT_DISABLED for a disabled input', async () => {
      const input = doc.add('#off', new FakeInput(doc));
      input.disabled = true;

      await expect(
        env.run('fill', { selector: '#off', text: 'x', timeout: 0 }),
      ).rejects.toMatchObject({
        code: 'ELEMENT_DISABLED',
      });
    });
  });

  describe('type', () => {
    it('appends the text character by character with keyboard and input events', async () => {
      const input = doc.add('#search', new FakeInput(doc));
      input.value = 'fox';
      doc.nativeValueSets = [];

      await env.run('type', { selector: '#search', text: 'ab' });

      expect(input.value).toBe('foxab');
      expect(doc.nativeValueSets).toEqual(['foxa', 'foxab']);
      const keyboard = ['keydown', 'keypress', 'beforeinput', 'input', 'keyup', 'change'];
      expect(doc.eventTypes(keyboard)).toEqual([
        'keydown',
        'keypress',
        'beforeinput',
        'input',
        'keyup',
        'keydown',
        'keypress',
        'beforeinput',
        'input',
        'keyup',
        'change',
      ]);
    });

    it('does not insert a character when keydown is cancelled', async () => {
      const input = doc.add('#digits', new FakeInput(doc));
      input.addEventListener('keydown', (event) => {
        if (!/\d/.test(event.key)) {
          event.preventDefault();
        }
      });

      await env.run('type', { selector: '#digits', text: 'a1b2' });

      expect(input.value).toBe('12');
    });

    it('stops at the maximum length', async () => {
      const input = doc.add('#code', new FakeInput(doc));
      input.maxLength = 3;

      await env.run('type', { selector: '#code', text: '12345' });

      expect(input.value).toBe('123');
    });
  });

  describe('select', () => {
    let selectElement: FakeSelect;

    beforeEach(() => {
      selectElement = doc.add(
        '#country',
        new FakeSelect(doc, [
          new FakeOption(doc, 'fr', 'France'),
          new FakeOption(doc, 'de', 'Germany'),
          new FakeOption(doc, 'xx', 'Closed', true),
        ]),
      );
    });

    it('selects an option by value with the native setter', async () => {
      const result = await env.run('select', { selector: '#country', value: 'de' });

      expect(result).toEqual({ success: true, selectedValue: 'de', selectedText: 'Germany' });
      expect(selectElement.value).toBe('de');
      expect(doc.nativeValueSets).toEqual(['de']);
      expect(doc.eventTypes(['input', 'change'])).toEqual(['input', 'change']);
    });

    it('selects an option by its visible text', async () => {
      const result = await env.run('select', { selector: '#country', value: 'Germany' });

      expect(result.selectedValue).toBe('de');
    });

    it('fails with ELEMENT_DISABLED for a disabled option', async () => {
      await expect(env.run('select', { selector: '#country', value: 'xx' })).rejects.toMatchObject({
        code: 'ELEMENT_DISABLED',
      });
    });

    it('fails with ELEMENT_NOT_FOUND for an unknown option', async () => {
      await expect(env.run('select', { selector: '#country', value: 'zz' })).rejects.toMatchObject({
        code: 'ELEMENT_NOT_FOUND',
      });
    });

    it('fails with INVALID_ELEMENT for an element that is not a select', async () => {
      doc.add('#input', new FakeInput(doc));

      await expect(env.run('select', { selector: '#input', value: 'fr' })).rejects.toMatchObject({
        code: 'INVALID_ELEMENT',
      });
    });
  });

  describe('check and uncheck', () => {
    it('checks a checkbox with a click', async () => {
      const checkbox = doc.add('#terms', new FakeInput(doc, { type: 'checkbox' }));

      const result = await env.run('check', { selector: '#terms' });

      expect(result).toEqual({ success: true, checked: true });
      expect(checkbox.checked).toBe(true);
      expect(doc.eventTypes(['mousedown', 'click'])).toEqual(['mousedown', 'click']);
    });

    it('does nothing when the checkbox is already checked', async () => {
      const checkbox = doc.add('#terms', new FakeInput(doc, { type: 'checkbox' }));
      checkbox.checked = true;

      await env.run('check', { selector: '#terms' });

      expect(doc.events).toEqual([]);
    });

    it('clicks the label of a hidden checkbox', async () => {
      const checkbox = new FakeInput(doc, { type: 'checkbox', id: 'news' });
      checkbox.rect = { left: 0, top: 0, width: 0, height: 0 };
      const label = doc.add('#label', new FakeLabel(doc, { for: 'news' }));
      label.rect = { left: 10, top: 100, width: 200, height: 20 };
      doc.body.append(checkbox);
      doc.selectors.set('#news', checkbox);

      await env.run('check', { selector: '#news' });

      expect(checkbox.checked).toBe(true);
      expect(doc.events.find((e) => e.type === 'mousedown')!.target).toBe(label);
    });

    it('accepts a click on the styled box inside the label', async () => {
      const label = doc.add('#label', new FakeLabel(doc));
      label.rect = { left: 0, top: 0, width: 200, height: 40 };
      const checkbox = new FakeInput(doc, { type: 'checkbox' });
      const box = new FakeElement(doc, 'span', { class: 'box' });
      label.append(checkbox, box);
      doc.selectors.set('#custom', checkbox);

      await env.run('uncheck', { selector: '#custom' });
      await env.run('check', { selector: '#custom' });

      expect(checkbox.checked).toBe(true);
    });

    it('unchecks a checkbox', async () => {
      const checkbox = doc.add('#terms', new FakeInput(doc, { type: 'checkbox' }));
      checkbox.checked = true;

      const result = await env.run('uncheck', { selector: '#terms' });

      expect(result).toEqual({ success: true, checked: false });
    });

    it('checks an ARIA checkbox', async () => {
      const toggle = doc.add(
        '#switch',
        new FakeElement(doc, 'div', { role: 'switch', 'aria-checked': 'false' }),
      );
      toggle.addEventListener('click', () => toggle.setAttribute('aria-checked', 'true'));

      const result = await env.run('check', { selector: '#switch' });

      expect(result.checked).toBe(true);
    });

    it('fails with STATE_NOT_CHANGED when the click does not change the state', async () => {
      const checkbox = doc.add('#locked', new FakeInput(doc, { type: 'checkbox' }));
      checkbox.addEventListener('click', (event) => event.preventDefault());

      await expect(env.run('check', { selector: '#locked' })).rejects.toMatchObject({
        code: 'STATE_NOT_CHANGED',
      });
    });

    it('fails with INVALID_ELEMENT for uncheck on a radio button', async () => {
      const radio = doc.add('#radio', new FakeInput(doc, { type: 'radio' }));
      radio.checked = true;

      await expect(env.run('uncheck', { selector: '#radio' })).rejects.toMatchObject({
        code: 'INVALID_ELEMENT',
      });
    });

    it('fails with ELEMENT_DISABLED for a disabled checkbox', async () => {
      const checkbox = doc.add('#off', new FakeInput(doc, { type: 'checkbox' }));
      checkbox.disabled = true;

      await expect(env.run('check', { selector: '#off', timeout: 0 })).rejects.toMatchObject({
        code: 'ELEMENT_DISABLED',
      });
    });
  });

  describe('hover', () => {
    it('dispatches the pointer and mouse hover events', async () => {
      doc.add('#menu', new FakeElement(doc, 'button'));

      await env.run('hover', { selector: '#menu' });

      expect(doc.eventTypes()).toEqual([
        'pointerover',
        'pointerenter',
        'mouseover',
        'mouseenter',
        'pointermove',
        'mousemove',
      ]);
      const enter = doc.events.find((e) => e.type === 'mouseenter')!.event;
      expect(enter.bubbles).toBe(false);
    });

    it('hovers a disabled element', async () => {
      const button = doc.add('#disabled', new FakeElement(doc, 'button'));
      button.disabled = true;

      await expect(env.run('hover', { selector: '#disabled' })).resolves.toEqual({ success: true });
    });

    it('fails with ELEMENT_COVERED when another element is on top', async () => {
      doc.add('#menu', new FakeElement(doc, 'button'));
      const overlay = doc.add('#overlay', new FakeElement(doc, 'div'));
      overlay.rect = { left: 0, top: 0, width: 1000, height: 800 };

      await expect(env.run('hover', { selector: '#menu', timeout: 0 })).rejects.toMatchObject({
        code: 'ELEMENT_COVERED',
      });
    });
  });

  describe('isEnabled', () => {
    it('reports aria-disabled elements as disabled', async () => {
      doc.add('#aria', new FakeElement(doc, 'div', { 'aria-disabled': 'true' }));

      expect(await env.run('isEnabled', { selector: '#aria' })).toEqual({ enabled: false });
    });
  });

  describe('waitForSelector', () => {
    it('waits until the element is visible and returns a ref', async () => {
      const spinner = doc.add('#result', new FakeElement(doc, 'div', { id: 'result' }));
      spinner.style.display = 'none';
      setTimeout(() => (spinner.style.display = 'block'), 150);

      const result = await env.run('waitForSelector', { selector: '#result', timeout: 2000 });

      expect(result).toMatchObject({
        success: true,
        state: 'visible',
        element: { tagName: 'div', id: 'result' },
      });
      expect(result.ref).toMatch(/^@e\d+$/);
    });

    it('waits until the element is hidden', async () => {
      const spinner = doc.add('.spinner', new FakeElement(doc, 'div'));
      setTimeout(() => (spinner.style.visibility = 'hidden'), 150);

      await expect(
        env.run('waitForSelector', { selector: '.spinner', state: 'hidden', timeout: 2000 }),
      ).resolves.toEqual({
        success: true,
        state: 'hidden',
      });
    });

    it('counts a missing element as hidden and detached', async () => {
      await expect(
        env.run('waitForSelector', { selector: '#none', state: 'hidden', timeout: 0 }),
      ).resolves.toMatchObject({ success: true });
      await expect(
        env.run('waitForSelector', { selector: '#none', state: 'detached', timeout: 0 }),
      ).resolves.toMatchObject({ success: true });
    });

    it('waits until the element is attached, even when it is hidden', async () => {
      setTimeout(() => {
        const element = doc.add('#late', new FakeElement(doc, 'input'));
        element.style.display = 'none';
      }, 150);

      const result = await env.run('waitForSelector', {
        selector: '#late',
        state: 'attached',
        timeout: 2000,
      });

      expect(result).toMatchObject({ success: true, state: 'attached' });
      expect(result.ref).toBeDefined();
    });

    it('waits until the element of a ref is detached', async () => {
      const dialog = doc.add('#dialog', new FakeElement(doc, 'div'));
      const { ref } = await env.run('waitForSelector', { selector: '#dialog', timeout: 0 });
      setTimeout(() => dialog.remove(), 150);

      await expect(
        env.run('waitForSelector', { selector: ref, state: 'detached', timeout: 2000 }),
      ).resolves.toMatchObject({
        success: true,
      });
    });

    it('fails with TIMEOUT and gives the state', async () => {
      doc.add('.spinner', new FakeElement(doc, 'div'));

      await expect(
        env.run('waitForSelector', { selector: '.spinner', state: 'detached', timeout: 50 }),
      ).rejects.toMatchObject({
        code: 'TIMEOUT',
        message: 'Timeout 50ms waiting for selector ".spinner" to be detached',
      });
    });

    it('rejects an invalid state', async () => {
      await expect(
        env.run('waitForSelector', { selector: '#a', state: 'gone' }),
      ).rejects.toMatchObject({
        code: 'INVALID_STATE',
      });
    });
  });

  describe('waitForFunction', () => {
    let page: Record<string, any>;

    beforeEach(() => {
      page = env.window;
    });

    it('waits until an expression is truthy and returns its value', async () => {
      setTimeout(() => (page.items = 3), 150);

      await expect(
        env.run('waitForFunction', { code: 'window.items > 2 && window.items', timeout: 2000 }),
      ).resolves.toEqual({
        success: true,
        value: 3,
      });
    });

    it('accepts a function body with return', async () => {
      page.ready = true;

      await expect(
        env.run('waitForFunction', { code: 'const ok = window.ready; return ok;' }),
      ).resolves.toEqual({
        success: true,
        value: true,
      });
    });

    it('calls a function', async () => {
      page.count = 5;

      await expect(
        env.run('waitForFunction', { code: '() => window.count === 5' }),
      ).resolves.toEqual({
        success: true,
        value: true,
      });
    });

    it('awaits a promise', async () => {
      await expect(
        env.run('waitForFunction', { code: 'Promise.resolve("done")' }),
      ).resolves.toEqual({
        success: true,
        value: 'done',
      });
    });

    it('reads the globals of the page scripts', async () => {
      // In Firefox, the content script does not see the globals of the page:
      // they are on window.wrappedJSObject
      const pageWindow: Record<string, any> = { appReady: true };
      pageWindow.window = pageWindow;
      page.wrappedJSObject = pageWindow;

      await expect(env.run('waitForFunction', { code: 'window.appReady' })).resolves.toEqual({
        success: true,
        value: true,
      });
      await expect(env.run('waitForFunction', { code: 'appReady === true' })).resolves.toEqual({
        success: true,
        value: true,
      });
    });

    it('describes a DOM node result', async () => {
      // A node cannot go through extension messages
      page.found = { nodeType: 1, nodeName: 'BUTTON', id: 'submit', ownerDocument: doc };

      await expect(env.run('waitForFunction', { code: 'window.found' })).resolves.toEqual({
        success: true,
        value: '<button#submit>',
      });
    });

    it('fails with EVAL_ERROR when the code throws', async () => {
      await expect(
        env.run('waitForFunction', { code: 'window.missing.value' }),
      ).rejects.toMatchObject({
        code: 'EVAL_ERROR',
      });
    });

    it('fails with TIMEOUT when the condition stays false', async () => {
      await expect(
        env.run('waitForFunction', { code: 'false', timeout: 50, polling: 10 }),
      ).rejects.toMatchObject({
        code: 'TIMEOUT',
        message: 'Timeout 50ms waiting for function: false',
      });
    });
  });

  describe('waitForNetworkIdle', () => {
    it('waits until no new resource loads for the idle time', async () => {
      const timer = setInterval(() => doc.resources.push({}), 50);
      setTimeout(() => clearInterval(timer), 200);
      const start = Date.now();

      await env.run('waitForNetworkIdle', { idleTime: 150, timeout: 2000 });

      expect(Date.now() - start).toBeGreaterThanOrEqual(300);
    });

    it('waits for the document to be complete', async () => {
      doc.readyState = 'interactive';

      await expect(
        env.run('waitForNetworkIdle', { idleTime: 0, timeout: 100 }),
      ).rejects.toMatchObject({
        code: 'TIMEOUT',
      });
    });
  });

  describe('stable refs and snapshots', () => {
    /** A product list with two "Add to cart" buttons, links and a form */
    function buildPage() {
      const at = <T extends FakeElement>(element: T, top: number, height = 20): T => {
        element.rect = { left: 10, top, width: 100, height };
        return element;
      };
      const docs = doc.add(
        '#docs',
        at(new FakeElement(doc, 'a', { href: '/docs?page=2' }).append('Docs'), 0),
      );
      doc.add(
        '#external',
        at(new FakeElement(doc, 'a', { href: 'https://other.example/blog' }).append('Blog'), 30),
      );
      doc.add(
        '#menu',
        at(new FakeElement(doc, 'button', { id: 'menu', class: 'icon menu-toggle' }), 60),
      );
      const products = doc.add('#products', at(new FakeElement(doc, 'ul'), 100, 200));
      const buttons = ['Product A', 'Product B'].map((title, index) => {
        const top = 100 + index * 100;
        const item = at(new FakeElement(doc, 'li'), top, 100);
        const button = at(
          new FakeElement(doc, 'button', { 'data-index': String(index) }).append('Add to cart'),
          top + 30,
        );
        item.append(at(new FakeElement(doc, 'h3').append(title), top), button);
        products.append(item);
        return button;
      });
      const terms = doc.add(
        '#terms',
        at(new FakeInput(doc, { type: 'checkbox', 'aria-label': 'Accept terms' }), 320),
      );
      return { docs, buttons, terms };
    }

    /** Put an element below the page built by buildPage() */
    const below = <T extends FakeElement>(element: T): T => {
      element.rect = { left: 10, top: 400, width: 100, height: 20 };
      return element;
    };

    const refOf = (text: string, name: string) =>
      new RegExp(`${name}.*\\[ref=(@e\\d+)\\]`).exec(text)![1]!;

    it('keeps the same ref for an element in all snapshots', async () => {
      buildPage();
      const first = await env.run('snapshot', { interactive: true });
      doc.add('#new', new FakeElement(doc, 'button').append('New'));
      const second = await env.run('snapshot', { interactive: true });

      expect(refOf(second.text, '"Docs"')).toBe(refOf(first.text, '"Docs"'));
      expect(refOf(second.text, '"Accept terms"')).toBe(refOf(first.text, '"Accept terms"'));
      expect(refOf(second.text, '"New"')).not.toBe(refOf(first.text, '"Docs"'));
      expect(second.refCount).toBe(first.refCount + 1);
    });

    it('gives the snapshot ref to the semantic locators and waits', async () => {
      buildPage();
      const { text } = await env.run('snapshot', { interactive: true });

      const found = await env.run('waitForSelector', { selector: '#terms', timeout: 0 });

      expect(found.ref).toBe(refOf(text, '"Accept terms"'));
    });

    it('fails with STALE_REF for a ref of a previous page load', async () => {
      buildPage();
      const response = await env.send('snapshot', { interactive: true }, 1);
      const ref = refOf(response.__foxPilotResult.text, '"Docs"');
      const nextBase = response.__foxPilotRefCounter + 1;

      // The next page load gets the next ref numbers from the background script
      const next = loadContent();
      next.doc.add('#docs', new FakeElement(next.doc, 'a', { href: '/docs' }).append('Docs'));
      const snapshot = await next.run('snapshot', { interactive: true }, nextBase);

      expect(refOf(snapshot.text, '"Docs"')).toBe(`@e${nextBase}`);
      await expect(next.run('click', { selector: ref })).rejects.toMatchObject({
        code: 'STALE_REF',
        message: `Ref ${ref} is not from the current page (the page changed since the snapshot). Take a new snapshot.`,
      });
    });

    it('includes link hrefs, with same-origin links as paths', async () => {
      buildPage();
      const { text, tree } = await env.run('snapshot', { interactive: true });

      expect(text).toMatch(/link "Docs" \[ref=@e\d+\] \[href="\/docs\?page=2"\]/);
      expect(text).toContain('[href="https://other.example/blog"]');
      expect(JSON.stringify(tree)).toContain('"href":"/docs?page=2"');
    });

    it('gives a hint for controls without a name', async () => {
      buildPage();
      const { text } = await env.run('snapshot', { interactive: true });

      expect(text).toMatch(/- button \[ref=@e\d+\] \[hint: no name; id="menu"\]/);
    });

    it('marks duplicate names with their position and context', async () => {
      buildPage();
      const { text } = await env.run('snapshot', { interactive: true });

      expect(text).toMatch(/button "Add to cart" \[ref=@e\d+\] \[1 of 2\] \[in "Product A"\]/);
      expect(text).toMatch(/button "Add to cart" \[ref=@e\d+\] \[2 of 2\] \[in "Product B"\]/);
    });

    it('does not put elements in the result tree', async () => {
      buildPage();
      const { tree } = await env.run('snapshot', { interactive: true });

      expect(() => JSON.stringify(tree)).not.toThrow();
      expect(JSON.stringify(tree)).not.toContain('"element"');
    });

    describe('delta', () => {
      it('returns the full snapshot and delta: null without a previous snapshot', async () => {
        buildPage();
        const result = await env.run('snapshot', { interactive: true, delta: true });

        expect(result.delta).toBeNull();
        expect(result.text).toContain('link "Docs"');
      });

      it('returns the added, removed and changed elements', async () => {
        const { docs, terms } = buildPage();
        await env.run('snapshot', { interactive: true });

        docs.remove();
        terms.checked = true;
        doc.add('#dialog', new FakeElement(doc, 'button').append('Close'));
        const result = await env.run('snapshot', { interactive: true, delta: true });

        expect(result.delta.added).toEqual([
          expect.stringMatching(/^button "Close" \[ref=@e\d+\]$/),
        ]);
        expect(result.delta.removed).toEqual([expect.stringMatching(/^link "Docs"/)]);
        expect(result.delta.changed).toEqual([
          expect.stringMatching(/^checkbox "Accept terms" .*\[checked\]/),
        ]);
        expect(result.text.split('\n').map((line: string) => line.slice(0, 2))).toEqual([
          '+ ',
          '- ',
          '~ ',
        ]);
      });

      it('says when nothing changed', async () => {
        buildPage();
        await env.run('snapshot', { interactive: true });

        const result = await env.run('snapshot', { interactive: true, delta: true });

        expect(result.delta).toEqual({ added: [], removed: [], changed: [] });
        expect(result.text).toBe('(no changes)');
      });

      it('compares snapshots with the same options only', async () => {
        buildPage();
        await env.run('snapshot', { interactive: true });

        const result = await env.run('snapshot', { delta: true });

        expect(result.delta).toBeNull();
      });
    });

    describe('observe', () => {
      it('returns the snapshot delta caused by an action', async () => {
        const { buttons } = buildPage();
        buttons[0]!.addEventListener('click', () => {
          doc.add('#cart', below(new FakeElement(doc, 'a', { href: '/cart' }).append('Cart (1)')));
        });
        const { text } = await env.run('snapshot', { interactive: true });

        const result = await env.run('click', {
          selector: refOf(text, '"Add to cart"'),
          observe: { interactive: true },
        });

        expect(result.success).toBe(true);
        expect(result.observed.added).toEqual([
          expect.stringMatching(/^link "Cart \(1\)" .*\[href="\/cart"\]$/),
        ]);
        expect(result.observed.text).toMatch(/^\+ link "Cart \(1\)"/);
      });

      it('updates the last snapshot', async () => {
        const { buttons } = buildPage();
        buttons[0]!.addEventListener('click', () =>
          doc.add('#toast', below(new FakeElement(doc, 'button').append('Undo'))),
        );
        const { text } = await env.run('snapshot', { interactive: true });
        await env.run('click', {
          selector: refOf(text, '"Add to cart"'),
          observe: { interactive: true },
        });

        const result = await env.run('snapshot', { interactive: true, delta: true });

        expect(result.text).toBe('(no changes)');
      });

      it('says when the page navigates', async () => {
        doc
          .add('#next', new FakeElement(doc, 'button').append('Next'))
          .addEventListener('click', () => {
            setTimeout(() => env.window.dispatch('pagehide'), 10);
          });

        const result = await env.run('click', { selector: '#next', observe: true });

        expect(result.observed).toMatchObject({
          navigated: true,
          text: '(the page navigates: take a new snapshot)',
        });
      });

      it('does not send the observe option to the action', async () => {
        buildPage();

        await expect(env.run('hover', { selector: '#menu', observe: true })).resolves.toMatchObject(
          {
            success: true,
            observed: { added: [], removed: [], changed: [] },
          },
        );
      });
    });
  });
});
