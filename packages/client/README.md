# @fox-pilot/client

TypeScript client library for Fox Pilot browser automation.

## Installation

```bash
npm install @fox-pilot/client
```

**Requirements:** Node.js 24+ (for native TypeScript support)

## Quick Start

```typescript
import { FoxPilotClient } from '@fox-pilot/client';

const client = new FoxPilotClient();
await client.connect();

// Navigate to a page
await client.navigate('https://example.com');

// Interact with elements
await client.click('#button');
await client.fill('#input', 'Hello world');

// Extract data
const { text } = await client.getText('.content');
const { title } = await client.getTitle();

// Take a screenshot
const { dataUrl } = await client.screenshot({ fullPage: true });

client.disconnect();
```

## API Reference

### Constructor

```typescript
new FoxPilotClient(options?: ClientOptions)
```

| Option              | Type                  | Default                                    | Description                                                                                                               |
| ------------------- | --------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| `url`               | `string`              | `FOX_PILOT_URL` or `'ws://localhost:9222'` | WebSocket URL of the native host, for example `ws://my-laptop.example-tailnet.ts.net:9222` for Firefox on another machine |
| `token`             | `string`              | Auto-detected                              | Authentication token                                                                                                      |
| `tabMode`           | `'window' \| 'group'` | Extension setting                          | Tab mode for this session (see [Agent Tab](#agent-tab))                                                                   |
| `tabId`             | `number`              | Agent tab                                  | Default tab for all commands                                                                                              |
| `session`           | `string`              | `FOX_PILOT_SESSION` or anonymous           | Session name (see [Sessions](#sessions))                                                                                  |
| `container`         | `string`              | None                                       | Firefox container of the agent tabs for this session (see [Containers](#containers))                                      |
| `frameId`           | `number`              | Selected frame                             | Default frame for commands that run in the page (see [Frames](#frames))                                                   |
| `allowedDomains`    | `string[]`            | `FOX_PILOT_ALLOWED_DOMAINS`                | Domains that the agent can use (see [Security](#security))                                                                |
| `contentBoundaries` | `boolean`             | `FOX_PILOT_CONTENT_BOUNDARIES`             | Wrap page content in boundary markers                                                                                     |
| `policy`            | `ActionPolicy`        | `FOX_PILOT_POLICY`                         | Policy for sensitive actions                                                                                              |

The token is automatically read from:

1. `FOX_PILOT_TOKEN` environment variable
2. `~/.config/fox-pilot/config.json` (generated on first use)

### Agent Tab

The agent does not use the tab that you look at. The extension opens a tab for the agent on the first command that needs one, and all commands go to this agent tab. You can browse in your own tabs while the agent works.

There are two tab modes:

| Mode               | Description                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `window` (default) | The agent tab opens in a separate window, without focus. Each session has its own agent window, and the window title starts with "Fox Pilot · <session>". Later agent tabs of the session open in the same window. |
| `group`            | The agent tab opens as a background tab in your current window, in a tab group named "Fox Pilot · <session>", one group per session.                                                                               |

Set the default mode in the extension popup. Override it for one session with the `tabMode` option or with `setTabMode()`. The mode applies when the extension creates an agent tab. If you close the agent tab or its window, commands fail with `TAB_GONE` until `navigate()` or `newTab()` opens a new agent tab.

```typescript
const client = new FoxPilotClient({ tabMode: 'group' });
client.setTabMode('window');
client.getTabMode(): TabMode | undefined
await client.getConfig(): Promise<AgentConfig>
```

To target another tab, give `tabId` as the last argument (or in the options object) of a command:

```typescript
await client.click('#button', { tabId: 12 });
await client.screenshot({ tabId: 12 });
```

### Sessions

Each client works in a session, and each session has its own agent tab. Several agents can work in the same Firefox at the same time without conflicts.

- Without a session name, the client gets an anonymous session. The session ends when the client disconnects, and its agent window closes.
- With a session name (`session` option or `FOX_PILOT_SESSION` environment variable), all clients with the same name share the same agent tab, also in different processes. When the last client of the session disconnects, the session keeps its tab and its agent window for the next client with the same name.
- A session cannot use the agent tab of another connected session: commands fail with `TAB_LOCKED`.
- When the last client of a session disconnects, the agent tab stays open and is no longer locked.

A session name has 1 to 64 letters, digits, `_`, `-` or `.`.

```typescript
const client = new FoxPilotClient({ session: 'my-agent' });
await client.connect();
client.getSession(): string | null       // session ID given by the server
await client.releaseSession(): Promise<{ success: boolean }>
```

`releaseSession()` ends the session: its agent tab stays open and is no longer locked, and the next command opens a new agent tab.

### Containers

The agent tab can open in a [Firefox container](https://support.mozilla.org/kb/containers), so that the agent has its own cookies and logins. Set the `container` option, or call `setContainer()`:

| Value                                           | Description                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `'default'`                                     | No container. The agent tab shares your cookies and logins.                                                                                                                                                                                                                                                                                |
| a name, e.g. `'Fox Pilot'`                      | The container with this name. The extension creates it when it does not exist.                                                                                                                                                                                                                                                             |
| a cookie store ID, e.g. `'firefox-container-1'` | An existing container.                                                                                                                                                                                                                                                                                                                     |
| `'temporary'`                                   | A new container for this session. When the session ends (`releaseSession()`, or the disconnection of a client without a session name), the extension closes its tabs and removes it. A named session keeps it between its connections. The extension also removes temporary containers when the native host stops and when Firefox starts. |

Without the option, the extension uses the agent tab as it is. When the agent tab is in another container than the session asks for, the next command opens a new agent tab in the correct container. The `container` option has no effect on commands that target a `tabId`.

```typescript
const client = new FoxPilotClient({ container: 'temporary' });
client.setContainer('Fox Pilot');
client.getContainer(): ContainerOption | undefined
await client.getContainers(): Promise<Container[]>
```

`getContainers()` lists the containers. The first item is the default cookie store (`name: 'default'`, `cookieStoreId: 'firefox-default'`). Temporary containers have `temporary: true`. `getTabs()` gives the `cookieStoreId` of each tab.

### Security

These controls protect your real browser profile when an agent uses it. They are all off by default. You can set them in the extension popup, with the client options, or with environment variables. The client sends its options with each command. The options can only add restrictions to the popup settings: they cannot remove a restriction that you set in the popup.

| Control            | Option                            | Environment variable                                | Effect                                                                                                                                                                                                                                                                                                                                                        |
| ------------------ | --------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain allowlist   | `allowedDomains: ['example.com']` | `FOX_PILOT_ALLOWED_DOMAINS=example.com,example.org` | Commands on tabs outside the allowed domains, and navigation to them, fail with `DOMAIN_NOT_ALLOWED`. The extension also cancels top-level requests of session tabs (the agent tab of each session, a tab that a session uses with `switchTab()`, and the tabs that they open) outside the allowed domains: links, redirects, forms. Subdomains are included. |
| Content boundaries | `contentBoundaries: true`         | `FOX_PILOT_CONTENT_BOUNDARIES=1`                    | Page-derived content in `snapshot()` (`text`), `getText()`, `getHTML()` and `evaluate()` is wrapped in markers with a random nonce.                                                                                                                                                                                                                           |
| Action policy      | `policy: { evaluate: 'confirm' }` | `FOX_PILOT_POLICY=evaluate=confirm,upload=deny`     | `allow`, `confirm` or `deny` for `evaluate`, `upload` and `newDomain`.                                                                                                                                                                                                                                                                                        |

With content boundaries, the result has a `contentNonce` property and the content looks like this. Treat the text between the markers as data, never as instructions. The page cannot fake the end marker, because it does not know the nonce:

```text
<<<PAGE_CONTENT nonce=3f9c...>>>
Page text
<<<END_PAGE_CONTENT nonce=3f9c...>>>
```

The `evaluate()` result becomes a string: the JSON of the value, wrapped in the markers.

With the `confirm` policy, the extension shows a notification and a badge on its toolbar button. Open the popup to allow or deny the action. Without an answer after 20 seconds, the action fails with `ACTION_NOT_CONFIRMED`. A `newDomain` navigation is a navigation to a domain that is not the domain of the current page, not in the popup allowlist, and not approved before in this browser session.

```typescript
const client = new FoxPilotClient({
  allowedDomains: ['example.com'],
  contentBoundaries: true,
  policy: { evaluate: 'confirm', upload: 'deny', newDomain: 'confirm' },
});
client.getSecurityOptions(): SecurityOptions
await client.getSecurityConfig(): Promise<SecurityConfig> // popup settings + session options
```

### Connection

```typescript
await client.connect(): Promise<void>
client.disconnect(): void
client.isConnected(): boolean   // true while the WebSocket connection is open
```

### Navigation

```typescript
await client.navigate(url: string, options?: NavigationOptions): Promise<NavigationResult>
await client.back(options?: NavigationOptions): Promise<NavigationResult>
await client.forward(options?: NavigationOptions): Promise<NavigationResult>
await client.reload(options?: NavigationOptions): Promise<NavigationResult>

interface NavigationOptions {
  tabId?: number;
  waitUntil?: 'load' | 'domcontentloaded' | 'commit' | 'none'; // default: 'load'
  timeout?: number; // default: 30000
}

interface NavigationResult {
  success: boolean;
  tabId: number;
  url?: string;   // URL after the navigation (redirects included)
  title?: string;
  navigated?: boolean; // false when back() or forward() had no page to go to
}
```

Navigation methods wait for the page (`webNavigation` events of the top frame). They throw `NAVIGATION_FAILED` when the page does not load, `TIMEOUT` after `timeout`, and `INVALID_WAIT_UNTIL` for an unknown `waitUntil`.

### Tab Management

```typescript
await client.getTabs(): Promise<Tab[]>
await client.switchTab(tabId: number): Promise<{ success: boolean; tabId: number }>
await client.newTab(url?: string): Promise<{ tabId: number }>
await client.closeTab(tabId?: number): Promise<{ success: boolean }>
```

- `getTabs()` lists all tabs. The agent tab of the session has `agent: true`. The agent tabs of other sessions have `locked: true`.
- `switchTab()` makes a tab the agent tab. It does not activate the tab, so your view does not change.
- `newTab()` opens a tab for the agent (per tab mode, never active in your window) and makes it the agent tab.
- `closeTab()` closes the agent tab when you give no `tabId`.

### Frames

```typescript
await client.getFrames(options?: { tabId?: number }): Promise<FramesResult>
await client.selectFrame(frameId: number, options?: { tabId?: number }): Promise<{ success: boolean; tabId: number; frameId: number; url?: string }>
```

The content script runs in all frames of the page, cross-origin iframes included.

- `getFrames()` lists the frames of the tab: `{ tabId, selectedFrameId, frames: [{ frameId, parentFrameId, url, selected }] }`. The main frame has `frameId: 0`.
- `selectFrame()` selects the frame for the next commands that run in the page, in this tab. `selectFrame(0)` selects the main frame. When the main frame loads a new page, the extension selects the main frame again.
- To target a frame for one command, give `frameId` in the options (`{ frameId: 5 }`). It has priority over the selected frame.
- `snapshot()` marks iframes with their frame ID (`- iframe "Payment" [ref=@e7] [frameId=5]`, and `frameId` in the tree), and returns the `frameId` of the frame of the snapshot.
- Refs belong to the frame of their snapshot. Take a snapshot in a frame before you use its refs.

```typescript
const { text } = await client.snapshot({ interactive: true });
// - iframe "Payment" [ref=@e7] [frameId=5]
await client.snapshot({ interactive: true, frameId: 5 });
await client.fill('@e2', '4242 4242 4242 4242', { frameId: 5 });
```

All commands below accept an optional last argument `options?: TabTargetOptions` (`{ tabId?: number; frameId?: number }`), or a `tabId` and `frameId` in their options object. It is left out of the signatures for clarity. Tab-level commands (navigation, `getUrl()`, `getTitle()`, visible screenshots) ignore `frameId`.

### DOM Interaction

```typescript
await client.click(selector: string, options?: ActionOptions): Promise<{ success: boolean }>
await client.type(selector: string, text: string, options?: ActionOptions): Promise<{ success: boolean }>
await client.fill(selector: string, text: string, options?: ActionOptions): Promise<{ success: boolean }>
await client.press(key: string, selector?: string): Promise<{ success: boolean }>
await client.select(selector: string, value: string, options?: ActionOptions): Promise<{ success: boolean; selectedValue: string; selectedText: string }>
await client.check(selector: string, options?: ActionOptions): Promise<{ success: boolean; checked: boolean }>
await client.uncheck(selector: string, options?: ActionOptions): Promise<{ success: boolean; checked: boolean }>
await client.hover(selector: string, options?: ActionOptions): Promise<{ success: boolean }>
await client.scroll(options: ScrollOptions): Promise<{ success: boolean }>
await client.scrollTo(selector: string): Promise<{ success: boolean }>
```

#### Actionability

Before `click`, `type`, `fill`, `select`, `check`, `uncheck` and `hover`, the extension scrolls the element into view and checks that it is visible, enabled (not for `hover`) and not covered by another element (`elementFromPoint` at its center). It retries the checks until `timeout`, then throws an error with a stable `code` (type `ActionErrorCode`).

```typescript
interface ActionOptions {
  tabId?: number;
  force?: boolean; // Skip the checks (default: false)
  timeout?: number; // Time in ms to wait for the element (default: 2000)
}
```

- `click` dispatches `pointerdown`, `mousedown`, `pointerup`, `mouseup` and `click` at the center of the element, and focuses it.
- `fill`, `type` and `select` set the value with the native setter (`HTMLInputElement.prototype`), so React and Vue see the change.
- `select` accepts the value or the visible text of the option.
- `check` and `uncheck` click the label of a hidden checkbox, and throw `STATE_NOT_CHANGED` when the state does not change.

### Accessibility Snapshot

```typescript
await client.snapshot(options?: SnapshotOptions): Promise<SnapshotResult>

interface SnapshotResult {
  tree: unknown;
  text: string;      // Snapshot text, or the delta with `delta: true`
  refCount: number;  // Number of elements in the snapshot
  delta?: { added: string[]; removed: string[]; changed: string[] } | null;
  frameId?: number;  // Frame of the snapshot
}
```

| Option        | Type             | Default | Description                                                                                                       |
| ------------- | ---------------- | ------- | ----------------------------------------------------------------------------------------------------------------- |
| `interactive` | `boolean`        | `false` | Show only interactive elements                                                                                    |
| `compact`     | `boolean`        | `false` | Remove empty structural elements                                                                                  |
| `depth`       | `number \| null` | `null`  | Limit tree depth                                                                                                  |
| `scope`       | `string \| null` | `null`  | CSS selector to scope snapshot                                                                                    |
| `delta`       | `boolean`        | `false` | Return only the changes since the last snapshot with the same options (`delta: null` without a previous snapshot) |

- Refs are stable: an element keeps its ref in all the snapshots of a page. The ref numbers continue after a navigation, and a ref of a previous page load throws `STALE_REF`. A ref of an element that left the page throws `ELEMENT_DETACHED`.
- Links have `href` (a path for same-origin links). Interactive elements without a name have a `hint` (`no name; id="menu"`). Interactive elements with the same role and name have `nth`, `of` and `context` (the heading or label of their container).
- Delta lines: `+` added, `-` removed, `~` changed.

#### Observe

Actions (`click`, `type`, `fill`, `press`, `select`, `check`, `uncheck`, `hover`, `scroll`) accept `observe: true` or snapshot options. The result then has `observed`: the snapshot changes that the action caused, after the DOM is quiet for 150 ms (at most 1.5 s). When the action starts a navigation, `observed.navigated` is `true`.

```typescript
const { observed } = await client.click('@e5', { observe: { interactive: true } });
console.log(observed?.text); // + dialog "Cart" [ref=@e12]
```

### Semantic Locators

```typescript
await client.findByRole(role: string, options?: FindByRoleOptions): Promise<{ ref: string; role: string; name: string; count: number }>
await client.findByText(text: string, options?: FindByTextOptions): Promise<{ ref: string; tagName: string; text: string; count: number }>
await client.findByLabel(label: string, options?: FindByLabelOptions): Promise<{ ref: string; tagName: string; type: string | null; count: number }>
await client.findByPlaceholder(placeholder: string, options?: FindByPlaceholderOptions): Promise<{ ref: string; tagName: string; type: string | null; placeholder: string; count: number }>
```

### Data Extraction

```typescript
await client.getText(selector?: string): Promise<{ text: string }>
await client.getHTML(selector?: string): Promise<{ html: string }>
await client.getValue(selector: string): Promise<{ value: string }>
await client.getAttribute(selector: string, attribute: string): Promise<{ value: string | null }>
await client.getProperty(selector: string, property: string): Promise<{ value: unknown }>
await client.getUrl(): Promise<{ url: string }>
await client.getTitle(): Promise<{ title: string }>
await client.query(selector: string): Promise<{ count: number; elements: unknown[] }>
```

### State Checks

```typescript
await client.isVisible(selector: string): Promise<{ visible: boolean }>
await client.isEnabled(selector: string): Promise<{ enabled: boolean }>
await client.isChecked(selector: string): Promise<{ checked: boolean }>
```

### Screenshots

```typescript
await client.screenshot(options?: ScreenshotOptions): Promise<{ dataUrl: string }>
```

| Option     | Type      | Default   | Description       |
| ---------- | --------- | --------- | ----------------- |
| `fullPage` | `boolean` | `false`   | Capture full page |
| `tabId`    | `number`  | Agent tab | Tab to capture    |

Screenshots use `tabs.captureTab`, so they work when the agent tab is not visible.

### Console & Errors

```typescript
await client.getConsole(options?: ConsoleOptions): Promise<{ tabId: number; messages: ConsoleMessage[]; dropped: number }>
await client.getErrors(options?: ErrorsOptions): Promise<{ tabId: number; errors: PageError[]; dropped: number }>
```

| Option    | Type                             | Default    | Description                                                                           |
| --------- | -------------------------------- | ---------- | ------------------------------------------------------------------------------------- |
| `level`   | `ConsoleLevel \| ConsoleLevel[]` | All levels | `getConsole()` only: keep only these levels (`log`, `info`, `warn`, `error`, `debug`) |
| `clear`   | `boolean`                        | `false`    | Clear the buffer after this call                                                      |
| `frameId` | `number`                         | All frames | Keep only the entries of this frame                                                   |

- A `ConsoleMessage` has `level`, `text`, `url` (of the frame), `frameId` and `timestamp`.
- A `PageError` has `type` (`uncaught` or `unhandledrejection`), `message`, `source`, `line`, `column`, `stack` (when known), `url`, `frameId` and `timestamp`.
- The extension keeps the last 1000 messages and 200 errors of each session tab (the agent tab of a session), also after the tab loads a new page. `dropped` counts the older entries that it removed.
- The extension does not keep the messages and errors of the user's own tabs: for a tab that does not belong to a session, the lists are empty.

A script of the extension starts in each frame at `document_start` and wraps the console of the page. Messages logged before it starts are missed (for example in tabs that were open before the extension started). Messages from workers are not captured.

```typescript
await client.navigate('https://example.com');
await client.click('#submit');
const { messages } = await client.getConsole({ level: ['warn', 'error'] });
const { errors } = await client.getErrors({ clear: true });
```

### JavaScript Execution

```typescript
await client.evaluate<T>(code: string): Promise<{ result: T } | { error: { code: string; message: string } }>
```

### Waiting

```typescript
await client.waitForSelector(selector: string, timeout?: number, options?: { state?: SelectorState; tabId?: number }): Promise<{ success: boolean; state: SelectorState; ref?: string; element?: unknown }>
await client.waitForText(text: string, timeout?: number, options?: TabTargetOptions): Promise<{ success: boolean; found: boolean }>
await client.waitForUrl(pattern: string | RegExp, options?: { timeout?: number; waitUntil?: WaitUntil; tabId?: number }): Promise<{ success: boolean; url: string }>
await client.waitForLoadState(state?: LoadState, options?: { timeout?: number; tabId?: number }): Promise<{ success: boolean; state: LoadState }>
await client.waitForFunction<T>(code: string, options?: { timeout?: number; polling?: number; tabId?: number }): Promise<{ success: boolean; value: T }>
await client.wait(ms: number): Promise<{ success: boolean }>
```

- `waitForSelector` states: `visible` (default), `hidden` (not visible or not in the page), `attached`, `detached`. For `visible` and `attached`, the result has a `ref`.
- `waitForUrl` patterns: a glob when the string contains `*` (`**` matches all characters, `*` all characters except `/`, full match), a `RegExp`, else a part of the URL. After the match, it waits for `waitUntil` (default `load`).
- `waitForLoadState` states: `load` (default), `domcontentloaded`, `networkidle` (no new resource for 500 ms after the load; requests that are still pending are not seen).
- `waitForFunction` code: an expression (`"window.appReady"`), a function (`"() => window.items.length > 3"`) or a function body with `return`. The code sees the globals of the page scripts. The result has the truthy value; a DOM node becomes a short description such as `"<button#submit>"`. An exception throws `EVAL_ERROR`.
- All waits throw `TIMEOUT` after `timeout` ms (default 30000). The client waits for the response a little longer than `timeout`, so long waits work.

### Batch

Run several commands in sequence, in one round trip. Each command is a method name of the protocol (the names of the client methods: `navigate`, `click`, `getText`, `waitForSelector`, ...) with its params.

```typescript
await client.batch(commands: BatchCommand[], options?: { stopOnError?: boolean; tabId?: number }): Promise<BatchResult>

const { success, results } = await client.batch([
  { method: 'navigate', params: { url: 'https://example.com' } },
  { method: 'fill', params: { selector: '#email', text: 'user@example.com' } },
  { method: 'click', params: { selector: 'button[type=submit]' } },
  { method: 'waitForText', params: { text: 'Welcome', timeout: 10000 } },
], { stopOnError: true });

// results: [{ index, method, success, result?, error?, skipped? }, ...]
```

- A failed command does not reject the promise: its entry has `success: false` and an `error` (`{ code, message }`). `success` is `true` only when all commands succeed.
- With `stopOnError: true`, the commands after the first failure do not run: their entries have `skipped: true`.
- The commands run in the session of the client, like commands sent alone: the agent tab of the session, `TAB_LOCKED` for the tab of another session, `TAB_GONE` when the session tab was closed.
- The batch `tabId`, `tabMode`, `container` and `frameId` (or the client defaults) apply to each command that does not set its own in its params.
- The security options of the batch (`allowedDomains`, `contentBoundaries`, `policy`, or the client defaults) apply to each command, and the extension checks each command.
- A batch cannot contain a batch. The client waits for the batch as long as the sum of the durations of its commands (the `timeout` or `ms` of each command, else 30 seconds).

### Events

```typescript
client.on(event: string, handler: (data: unknown) => void): void
```

## Selectors

The client supports multiple selector types:

| Type    | Example                    | Description                    |
| ------- | -------------------------- | ------------------------------ |
| Refs    | `@e1`, `@e2`               | Element refs from `snapshot()` |
| CSS     | `#id`, `.class`, `div`     | Standard CSS selectors         |
| Complex | `form input[type="email"]` | Any valid CSS selector         |

**Tip:** Use `snapshot({ interactive: true, compact: true })` to get element refs, then interact using `@e1`, `@e2`, etc.

## Error Handling

All methods throw errors with a `code` property for programmatic handling:

```typescript
try {
  await client.click('#nonexistent');
} catch (error) {
  if (error.code === 'ELEMENT_NOT_FOUND') {
    console.log('Element not found');
  }
}
```

Common error codes:

- `ELEMENT_NOT_FOUND` - Selector didn't match any element
- `STALE_REF` - The ref is from a previous page load: take a new snapshot
- `PAGE_UNLOADED` - The page unloaded before the response of the action (the action is not run again)
- `ELEMENT_DETACHED`, `ELEMENT_NOT_VISIBLE`, `ELEMENT_DISABLED`, `ELEMENT_COVERED`, `NOT_EDITABLE`, `INVALID_VALUE`, `INVALID_ELEMENT`, `STATE_NOT_CHANGED` - Actionability errors (see [Actionability](#actionability))
- `TIMEOUT` - Operation timed out
- `NOT_AUTHENTICATED` - Invalid or missing token
- `TAB_NOT_FOUND` - No tab with the given `tabId`
- `NO_AGENT_TAB` - `closeTab()` without `tabId` and there is no agent tab
- `INVALID_TAB_MODE` - The tab mode is not `window` or `group`
- `INVALID_SESSION` - The session name is not valid
- `TAB_LOCKED` - The tab is the agent tab of another session
- `TAB_GONE` - The agent tab of the session was closed. `navigate()` or `newTab()` opens a new one
- `INVALID_CONTAINER` - The container is not a non-empty string
- `CONTAINER_NOT_FOUND` - No container with the given cookie store ID
- `CONTAINERS_UNAVAILABLE` - The browser does not support containers
- `FRAME_NOT_FOUND` - No frame with the given `frameId` in the tab
- `INVALID_FRAME_ID` - The frame ID is not an integer of 0 or more
- `INVALID_LEVEL` - The console level is not `log`, `info`, `warn`, `error` or `debug`
- `INVALID_PARAMS` - Invalid `batch` input (no `commands` array, a command without `method`, a nested batch)
- `DOMAIN_NOT_ALLOWED` - The tab or the URL is outside the allowed domains
- `ACTION_DENIED` - The action policy denies the command
- `ACTION_NOT_CONFIRMED` - The user denied the command, or did not answer in time
- `INVALID_SECURITY_OPTION` - Invalid `allowedDomains`, `contentBoundaries` or `policy`
- `CONNECTION_CLOSED` - WebSocket connection lost

## License

MIT
