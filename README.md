# 🦊 @fox-pilot/cli

[![NPM Version](https://img.shields.io/npm/v/@fox-pilot/cli.svg?style=flat&colorB=3e63dd&colorA=414853)](https://www.npmjs.com/package/@fox-pilot/cli/)
[![Downloads](https://img.shields.io/npm/dm/@fox-pilot/cli?style=flat&colorB=3e63dd&colorA=414853)](https://www.npmjs.com/package/@fox-pilot/cli/)
[![Size](https://img.shields.io/bundlephobia/minzip/@fox-pilot/cli?style=flat&colorB=3e63dd&colorA=414853&label=size)](https://bundlephobia.com/package/@fox-pilot/cli)
[![Dependency Status](https://img.shields.io/librariesio/release/npm/@fox-pilot/cli?style=flat&colorB=3e63dd&colorA=414853)](https://libraries.io/npm/@fox-pilot/cli)

> CLI tool for AI agents to control Firefox via WebSocket. Navigate, click, fill forms, take screenshots, and extract data from your browser.

> [!WARNING]
> **Experimental Project** — This project was entirely built by AI coding agents (Claude). While functional, it may contain bugs, security issues, or unexpected behavior. Use at your own risk, especially in production environments or with sensitive data.

## Requirements

- **Node.js 24+** (for native TypeScript support)
- **Firefox 109+**

## Installation

### 1. Install the Firefox Extension

Install [Fox Pilot](https://addons.mozilla.org/firefox/addon/fox-pilot/) from the Firefox Add-ons marketplace.

### 2. Install the CLI

```bash
# With npm
npm install -g @fox-pilot/cli

# Or run directly with npx
npx @fox-pilot/cli --help
```

The CLI automatically installs the correct native host binary for your platform (macOS ARM64, macOS Intel, or Linux x64).

### 3. Start Using

Make sure Firefox is running with the Fox Pilot extension enabled, then:

```bash
fox-pilot open https://example.com
fox-pilot snapshot -i
fox-pilot click @e2
fox-pilot screenshot /tmp/page.png
```

## Usage

### Quick Start

```bash
# Navigate to a page
fox-pilot open example.com

# Get accessibility snapshot (for AI agents)
fox-pilot snapshot -i -c

# Interact using refs from snapshot
fox-pilot click @e2
fox-pilot fill @e3 "hello@example.com"
fox-pilot press Enter

# Take a screenshot
fox-pilot screenshot /tmp/result.png
```

### Agent Tab

Fox Pilot does not use the tab that you look at. The first command opens a tab for the agent, and all later commands go to this agent tab. You can browse in your own tabs while an agent works, and the agent never activates a tab in your window.

There are two tab modes. Select the default mode in the extension popup (default: `group`):

| Mode     | Description                                                                                                                                                                                                                    |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `window` | The agent tab opens in a separate window, without focus. Each session has its own agent window, and the window title starts with "Fox Pilot · <session>". Later agent tabs of the session open in the same window.             |
| `group`  | The agent tab opens as a background tab in your current window (never in an agent window), in a tab group named "Fox Pilot · <session>", one group per session. If the tab group API is not available, the tab is not grouped. |

On macOS, Firefox can come to the front when it opens the agent window, even if it was in the background. If Firefox had the focus, Fox Pilot gives the focus back to your window. The default `group` mode never opens a window.

To use a different mode for one command, add `--tab-mode window` or `--tab-mode group`. The mode applies when Fox Pilot opens a new agent tab. If you close the agent tab, its window or its group, commands fail with `TAB_GONE` until `open` or `tab new` opens a new agent tab.

```bash
fox-pilot open example.com --tab-mode group
fox-pilot tab --json                 # Tab IDs, "agent": true marks the agent tab
fox-pilot get title --tab-id 42      # Run one command in another tab
```

### Commands

#### Navigation

```bash
fox-pilot open <url>        # Navigate to URL
fox-pilot back              # Go back
fox-pilot forward           # Go forward
fox-pilot reload            # Reload page
```

Navigation commands return when the page is loaded (the `load` event). Use `--wait-until domcontentloaded`, `--wait-until commit` (the browser receives the new page) or `--wait-until none` to return earlier, and `--timeout <ms>` to change the time limit (default: 30000). A failed navigation fails with `NAVIGATION_FAILED`, a slow one with `TIMEOUT`.

#### Accessibility Snapshot

```bash
fox-pilot snapshot          # Get full accessibility tree
fox-pilot snapshot -i       # Interactive elements only
fox-pilot snapshot -i -c    # Interactive + compact (recommended for AI)
fox-pilot snapshot -d 5     # Limit depth to 5 levels
fox-pilot snapshot -s "#main"  # Scope to selector
fox-pilot snapshot -i --delta  # Only the changes since the last snapshot
```

```
- link "Docs" [ref=@e1] [href="/docs"]
- button [ref=@e3] [hint: no name; id="menu"]
- listitem "Product A" [ref=@e6]
  - button "Add to cart" [ref=@e5] [1 of 2] [in "Product A"]
- listitem "Product B" [ref=@e9]
  - button "Add to cart" [ref=@e8] [2 of 2] [in "Product B"]
```

- **Stable refs**: an element keeps its ref in all the snapshots of a page. After a navigation, refs of the previous page fail with `STALE_REF`: take a new snapshot.
- **Links** show their `href` (a path for links to the same site).
- **Hints**: a control without a name shows its `data-testid`, `name`, `id` or `type`. Controls with the same role and name show their position (`1 of 2`) and the heading or label of their container (`in "Product A"`).
- **Delta**: `--delta` shows only the changes since the last snapshot with the same options: `+` added, `-` removed, `~` changed.

#### DOM Interaction

```bash
fox-pilot click <selector>           # Click element
fox-pilot dblclick <selector>        # Double-click
fox-pilot fill <selector> <text>     # Clear and fill input
fox-pilot type <selector> <text>     # Type text (keystroke simulation)
fox-pilot press <key> [selector]     # Press key (Enter, Tab, Control+a)
fox-pilot select <selector> <value>  # Select dropdown option
fox-pilot check <selector>           # Check checkbox
fox-pilot uncheck <selector>         # Uncheck checkbox
fox-pilot hover <selector>           # Hover element
fox-pilot scroll down 500            # Scroll direction + pixels
fox-pilot scroll @e5                 # Scroll to element
fox-pilot click @e5 --observe -i     # Click, then show what changed
```

With `--observe`, an action (also `press`) shows the snapshot changes that it caused, for example `+ dialog "Cart" [ref=@e12]`. The changes use the snapshot options `-i` and `-c`. When the action starts a navigation, the output says so: take a new snapshot.

Before `click`, `dblclick`, `fill`, `type`, `select`, `check`, `uncheck` and `hover`, Fox Pilot scrolls the element into view and checks that it is visible, enabled (not for `hover`) and not covered by another element at its center. It retries these checks for 2 seconds (`--timeout <ms>` to change), then fails with a stable error code. Use `--force` to skip the checks.

A click sends the full event sequence of a mouse: `pointerdown`, `mousedown`, `pointerup`, `mouseup`, `click`. `fill`, `type` and `select` set the value with the native setter, so React and Vue see the change. `check` and `uncheck` click the label of a hidden checkbox, and fail when the state does not change.

| Error code            | Description                                                                       |
| --------------------- | --------------------------------------------------------------------------------- |
| `ELEMENT_NOT_FOUND`   | No element matches the selector or the ref                                        |
| `ELEMENT_DETACHED`    | The element of the ref is no longer in the page                                   |
| `ELEMENT_NOT_VISIBLE` | The element has no size, or is `display: none` or `visibility: hidden`            |
| `ELEMENT_DISABLED`    | The element (or the option) is disabled                                           |
| `ELEMENT_COVERED`     | Another element (for example a modal or a cookie banner) gets the click           |
| `NOT_EDITABLE`        | `fill` or `type` on an element that does not accept text, or a read-only input    |
| `INVALID_VALUE`       | The input does not accept the value (for example text in a number input)          |
| `INVALID_ELEMENT`     | Wrong element kind (for example `select` on an input)                             |
| `STATE_NOT_CHANGED`   | `check` or `uncheck` clicked, but the state did not change                        |
| `STALE_REF`           | The ref is from a previous page load: take a new snapshot                         |
| `PAGE_UNLOADED`       | The page unloaded before the response of the action (the action is not run again) |

The CLI shows the code before the message, for example `✗ ELEMENT_COVERED: Element button#submit is covered by div.cookie-banner`.

#### Data Extraction

```bash
fox-pilot get text <selector>        # Get text content
fox-pilot get html <selector>        # Get innerHTML
fox-pilot get value <selector>       # Get input value
fox-pilot get attr <selector> <attr> # Get attribute
fox-pilot get title                  # Get page title
fox-pilot get url                    # Get current URL
fox-pilot get count <selector>       # Count matching elements
```

#### State Checks

```bash
fox-pilot is visible <selector>      # Check if visible
fox-pilot is enabled <selector>      # Check if enabled
fox-pilot is checked <selector>      # Check if checked
```

#### Screenshots

```bash
fox-pilot screenshot                 # Save to /tmp/fox-pilot-screenshot.png
fox-pilot screenshot /path/to/file.png
fox-pilot screenshot -f              # Full page screenshot
```

#### Waiting

```bash
fox-pilot wait <selector>            # Wait for element visible
fox-pilot wait .spinner --state hidden    # Wait for element hidden (or removed)
fox-pilot wait "#modal" --state detached  # Wait for element removed
fox-pilot wait 2000                  # Wait 2 seconds
fox-pilot wait --text "Success"      # Wait for text to appear
fox-pilot wait --url "**/dashboard"  # Wait for URL pattern, then the load
fox-pilot wait --load networkidle    # Wait for load, domcontentloaded or networkidle
fox-pilot wait --fn "window.appReady === true"  # Wait for a JavaScript condition
fox-pilot wait --text "Done" --timeout 60000    # Change the time limit (default: 30000)
```

URL patterns: a glob when the pattern contains `*` (`**` matches all characters, `*` matches all characters except `/`, the glob must match the full URL), a regular expression as `/source/flags`, else a part of the URL. `networkidle` waits until the page loads no new resource for 500 ms; it does not see requests that are still pending.

#### Semantic Locators

```bash
fox-pilot find role button click           # Find button and click
fox-pilot find role textbox fill "hello"   # Find textbox and fill
fox-pilot find text "Submit" click         # Find by text and click
fox-pilot find label "Email" fill "a@b.com"
fox-pilot find placeholder "Search..." type "query"

# With options
fox-pilot find role button click --name "Submit"
fox-pilot find text "Item" --index 2       # Third match
fox-pilot find text "Exact" --exact        # Exact match only
```

#### Tab Management

```bash
fox-pilot tab                        # List all tabs (→ marks the agent tab)
fox-pilot tab new                    # Open new agent tab
fox-pilot tab new https://google.com # Open URL in new agent tab
fox-pilot tab 2                      # Make tab index 2 the agent tab (not activated)
fox-pilot tab close                  # Close the agent tab
fox-pilot tab close 42               # Close tab with ID 42
```

#### Sessions

Each client works in a session, and each session has its own agent tab. Several agents can use the same Firefox at the same time: a session cannot act on the agent tab of another session (error `TAB_LOCKED`).

CLI invocations use the session `cli` by default, so they share one agent tab. Give each agent its own session name with `--session` or `FOX_PILOT_SESSION`:

```bash
fox-pilot --session agent-1 open example.com
FOX_PILOT_SESSION=agent-2 fox-pilot open example.org
fox-pilot session                    # Show the session and its agent tab
fox-pilot session release            # Release the session (the tab stays open)
```

If you close the agent tab of a session, its commands fail with `TAB_GONE` until `open` or `tab new` opens a new tab. When the last client of a session disconnects, the tab stays open and is no longer locked. The next client with the same session name gets the tab back, and its agent window. The agent window of an anonymous session closes when its client disconnects.

#### Containers

The agent tab can open in a [Firefox container](https://support.mozilla.org/kb/containers), so that the agent has its own cookies and logins. Add `--container` to any command:

```bash
fox-pilot container                                         # List containers
fox-pilot open https://example.com --container "Fox Pilot"  # Container "Fox Pilot" (created when missing)
fox-pilot snapshot -i --container "Fox Pilot"
fox-pilot open https://example.com --container default      # No container: share your logins
```

The value is `default` (no container), a container name, or a cookie store ID (`firefox-container-1`). Without `--container`, the command uses the agent tab as it is. When the agent tab is in another container, a new agent tab opens in the correct container.

`temporary` gives the session a new container. CLI commands of the same session share it, and `fox-pilot session release` closes its tabs and removes it. Fox Pilot also removes temporary containers when the native host stops and when Firefox starts.

```bash
fox-pilot open https://example.com --container temporary   # New container for the session
fox-pilot snapshot -i --container temporary                 # Same container
fox-pilot session release                                   # Remove the container and its tabs
```

#### Frames (iframes)

```bash
fox-pilot frame                      # List frames of the tab (→ marks the selected frame)
fox-pilot frame 5                    # Run next commands in frame 5
fox-pilot frame main                 # Run next commands in the main frame again
fox-pilot click @e2 --frame 5        # Run one command in frame 5
```

The content script runs in all frames, cross-origin iframes included. `snapshot` marks each iframe with its frame ID, for example `- iframe "Payment" [ref=@e7] [frameId=5]`. Refs (`@e1`) belong to the frame of their snapshot: take a snapshot in the frame before you use its refs. When the main frame loads a new page, the extension selects the main frame again.

#### Console & Errors

```bash
fox-pilot console                    # Console messages of the tab, oldest first
fox-pilot console --level warn,error # Only some levels (log, info, warn, error, debug)
fox-pilot console --clear            # Show the messages, then clear them
fox-pilot errors                     # Uncaught errors and unhandled promise rejections
fox-pilot errors --clear             # Show the errors, then clear them
```

A small script runs in each frame at `document_start`, before the scripts of the page. It wraps the console methods of the page and listens for uncaught errors and unhandled rejections. The extension keeps the last 1000 messages and 200 errors of each session tab (the agent tab of a session), also after the tab loads a new page, and removes them when the tab closes or no longer belongs to a session. It does not keep the messages of your own tabs.

**Limits:** messages logged before the script runs are missed, for example in tabs that were open before the extension started, and on pages where extensions cannot run (`about:` pages, addons.mozilla.org). Messages from workers are not captured. In the browser devtools, the source of a wrapped console message shows the extension script, not the line of the page.

#### JavaScript Execution

```bash
fox-pilot eval "document.title"
fox-pilot eval "window.scrollY"
```

#### Batch

Run several commands in one round trip. The `batch` command reads JSON from a file, or from stdin when no file is given. Each command is a protocol method (the method names of the client library) with its params. The commands run in sequence.

```bash
fox-pilot batch commands.json
fox-pilot batch commands.json --stop-on-error   # Skip the commands after the first failure

echo '[
  { "method": "navigate", "params": { "url": "https://example.com" } },
  { "method": "waitForSelector", "params": { "selector": "h1" } },
  { "method": "getText", "params": { "selector": "h1" } }
]' | fox-pilot batch --json
```

The input can also be an object with options: `{ "commands": [...], "stopOnError": true, "tabId": 12 }`. The batch `tabId` and the global options (`--session`, `--tab-mode`, `--container`, `--frame`) apply to each command that does not set its own: the commands run in the session and the agent tab like commands sent alone. The command exits with code 1 when a command fails. The native host waits for the batch as long as the sum of the durations of its commands (the `timeout` or `ms` of each command, else 30 seconds).

#### Agent Integration

```bash
fox-pilot mcp                 # Start an MCP server on stdio (see "MCP Server" below)
fox-pilot skills              # Print the agent skill (SKILL.md) of this version
fox-pilot skills --path       # Print the path of SKILL.md
```

#### Security

```bash
fox-pilot security                   # Show the effective security settings
```

### Options

| Option                       | Description                                                                                                                                               |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--json`                     | Output results as JSON                                                                                                                                    |
| `--endpoint <url>`           | WebSocket URL of the native host (default: `FOX_PILOT_URL` or `ws://localhost:9222`, see [Agent on another machine](#agent-on-another-machine-tailscale)) |
| `--token <token>`            | Authentication token (default: `FOX_PILOT_TOKEN` or the configuration file; prefer the variable, other users can see command-line arguments)              |
| `--tab-mode <window\|group>` | Where to open the agent tab for this command (default: popup setting)                                                                                     |
| `--tab-id <id>`              | Run the command in this tab, not in the agent tab                                                                                                         |
| `--session <name>`           | Session name (default: `FOX_PILOT_SESSION` or `cli`)                                                                                                      |
| `--force`                    | Skip the actionability checks of an action                                                                                                                |
| `--timeout <ms>`             | Time limit of an action (default: 2000), a navigation or a wait (default: 30000)                                                                          |
| `--wait-until <event>`       | When a navigation returns: `load` (default), `domcontentloaded`, `commit` or `none`                                                                       |
| `--container <name>`         | Firefox container of the agent tab (see [Containers](#containers))                                                                                        |
| `--frame <frameId>`          | Run the command in this frame (see `frame`)                                                                                                               |
| `--help`                     | Show help                                                                                                                                                 |
| `--version`                  | Show version                                                                                                                                              |
| `--allowed-domains <list>`   | Only allow these domains, comma-separated (see [Security](#security))                                                                                     |
| `--content-boundaries`       | Wrap page content in boundary markers                                                                                                                     |
| `--policy <rules>`           | Policy for sensitive actions, for example `evaluate=confirm,upload=deny`                                                                                  |

### Selectors

The CLI supports multiple selector types:

| Type        | Example                    | Description                                                               |
| ----------- | -------------------------- | ------------------------------------------------------------------------- |
| Refs        | `@e1`, `@e2`               | Element refs from `snapshot` (recommended, stable until the page changes) |
| CSS ID      | `#submit-btn`              | CSS ID selector                                                           |
| CSS Class   | `.form-input`              | CSS class selector                                                        |
| CSS Tag     | `button`                   | CSS tag selector                                                          |
| CSS Complex | `form input[type="email"]` | Any CSS selector                                                          |

**Tip:** Use `fox-pilot snapshot -i -c` to get element refs, then interact using `@e1`, `@e2`, etc. This is the most reliable method for AI agents.

## MCP Server

`fox-pilot mcp` starts a [Model Context Protocol](https://modelcontextprotocol.io) server on stdio. It exposes the Fox Pilot commands as tools for MCP clients (Claude Code, Claude Desktop, Cursor, and others). Install the extension and run `fox-pilot install` first: the MCP server connects to Firefox through the native host, the same way as the CLI.

### Claude Code

```bash
# With the CLI installed globally
claude mcp add fox-pilot -- fox-pilot mcp

# Without a global install
claude mcp add fox-pilot -- npx -y @fox-pilot/cli mcp

# For all your projects
claude mcp add --scope user fox-pilot -- fox-pilot mcp
```

### Other MCP clients

Most clients (Claude Desktop, Cursor, Windsurf, ...) use a JSON configuration file with an `mcpServers` object:

```json
{
  "mcpServers": {
    "fox-pilot": {
      "command": "npx",
      "args": ["-y", "@fox-pilot/cli", "mcp"]
    }
  }
}
```

The server reads the authentication token like the CLI: from the `FOX_PILOT_TOKEN` environment variable, else from the configuration file that `fox-pilot install` creates. To give the token explicitly, add `"env": { "FOX_PILOT_TOKEN": "..." }` to the server configuration.

### Session and options

The MCP server works in the session `mcp` by default, so it has its own agent tab and does not share the agent tab of the CLI commands (session `cli`). It accepts the global options of the CLI: `--endpoint` (or `FOX_PILOT_URL`), `--token`, `--session` (or `FOX_PILOT_SESSION`), `--tab-mode`, `--tab-id`, `--container`, `--frame`, and the security options `--allowed-domains`, `--content-boundaries` and `--policy` (see [Security](#security)). Give each MCP client its own session name when several clients use the same Firefox:

```bash
claude mcp add fox-pilot -- fox-pilot mcp --session claude --tab-mode group --container temporary
```

### Tools

| Tool                                                                                 | Description                                               |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `browser_navigate`                                                                   | Open a URL in the agent tab                               |
| `browser_navigate_back`, `browser_navigate_forward`, `browser_reload`                | History and reload                                        |
| `browser_snapshot`                                                                   | Accessibility tree with refs (`@e1`, ...)                 |
| `browser_click`, `browser_hover`                                                     | Click or hover an element                                 |
| `browser_fill`, `browser_type`                                                       | Fill or type into a field                                 |
| `browser_press_key`                                                                  | Press a key (`Enter`, `Control+a`, ...)                   |
| `browser_select_option`                                                              | Select an option of a `<select>`                          |
| `browser_set_checked`                                                                | Check or uncheck a checkbox or radio                      |
| `browser_scroll`                                                                     | Scroll in a direction or to an element                    |
| `browser_get_text`, `browser_get_html`, `browser_get_value`, `browser_get_attribute` | Read the page                                             |
| `browser_page_info`                                                                  | URL and title of the page                                 |
| `browser_query`                                                                      | Count and describe the elements that match a CSS selector |
| `browser_element_state`                                                              | Check if an element is visible, enabled or checked        |
| `browser_find`                                                                       | Find an element by role, text, label or placeholder       |
| `browser_screenshot`                                                                 | PNG screenshot, returned as an image                      |
| `browser_evaluate`                                                                   | Run JavaScript in the page                                |
| `browser_wait_for`                                                                   | Wait for an element, a text or a duration                 |
| `browser_tabs`, `browser_tab_new`, `browser_tab_select`, `browser_tab_close`         | Tabs and agent tab                                        |
| `browser_batch`                                                                      | Run several commands in one round trip                    |

All page tools accept an optional `tabId`. Without it, they act on the agent tab.

## Agent Skill

The CLI package ships an agent skill (`SKILL.md`): a usage guide for coding agents that use the CLI. The guide matches the version of the CLI. To install it for Claude Code:

```bash
mkdir -p ~/.claude/skills/fox-pilot
fox-pilot skills > ~/.claude/skills/fox-pilot/SKILL.md
```

Run the command again after you update the CLI. Other agents can read the guide with `fox-pilot skills`, or from the path that `fox-pilot skills --path` prints.

## Client Library

For programmatic usage in Node.js, use the client library:

```bash
npm install @fox-pilot/client
```

```typescript
import { FoxPilotClient } from '@fox-pilot/client';

const client = new FoxPilotClient();
await client.connect();

await client.navigate('https://example.com');
await client.click('#button');
const { text } = await client.getText('.content');
const { dataUrl } = await client.screenshot({ fullPage: true });

client.disconnect();
```

See the [client library documentation](./packages/client/README.md) for the full API reference.

## Agent on another machine (Tailscale)

By default, the native host listens on `127.0.0.1:9222`: only agents on the machine that runs Firefox can connect. To let an agent on another machine of your [Tailscale](https://tailscale.com) tailnet use this Firefox, make the port reachable in the tailnet and give the token to the agent. The examples use the invented machine name `my-laptop` and tailnet `example-tailnet.ts.net`.

> **Security:** an agent that can connect controls Firefox with your logged-in sessions: `eval` runs any JavaScript in your pages, so it can read and act on every site where you are logged in. Only expose the port to machines and users that you trust, keep the token secret, and consider the [security controls](#security) (for example `--policy evaluate=deny` or `--allowed-domains`).

### On the Firefox machine

Choose one of these options.

**Option A: `tailscale serve` (recommended).** The native host keeps listening on `127.0.0.1`, and Tailscale forwards the port of the tailnet address to it:

```bash
tailscale serve --tcp 9222 tcp://localhost:9222   # Add --bg to keep it running in the background
```

Then limit who can reach the port with a [Tailscale ACL](https://tailscale.com/kb/1018/acls). For example, tag the Firefox machine `tag:firefox`, and only let your own user reach its port 9222:

```json
{
  "grants": [{ "src": ["alice@example.com"], "dst": ["tag:firefox"], "ip": ["tcp:9222"] }]
}
```

**Option B: listen on the Tailscale address.** Firefox starts the native host, and the native host reads its address from the environment of Firefox: `FOX_PILOT_BIND` (default `127.0.0.1`) and `FOX_PILOT_PORT` (default `9222`). Start Firefox with the Tailscale IP of the machine (`tailscale ip -4`):

```bash
FOX_PILOT_BIND=100.64.0.1 firefox
```

The native host logs a warning when it listens on an address that is not a loopback address. Limit who can reach the port with a Tailscale ACL, as in option A. Do not use `0.0.0.0`: it also exposes the port on your other networks.

### Copy the token

The agent machine needs the token of the Firefox machine. Read it on the Firefox machine:

```bash
cat ~/.config/fox-pilot/config.json   # {"token": "..."}
```

Then, on the agent machine, set `FOX_PILOT_TOKEN` to this value, or write the same `~/.config/fox-pilot/config.json` file. Keep the token out of shell history and shared files.

### On the agent machine

Install the CLI (`npm install -g @fox-pilot/cli`, no Firefox and no native host needed), and set the URL of the Firefox machine:

```bash
export FOX_PILOT_URL=ws://my-laptop.example-tailnet.ts.net:9222
export FOX_PILOT_TOKEN=<token>
fox-pilot open example.com

# Or with options, for one command
fox-pilot --endpoint ws://my-laptop.example-tailnet.ts.net:9222 get title
```

The MCP server takes the same variables and options:

```bash
claude mcp add fox-pilot --env FOX_PILOT_URL=ws://my-laptop.example-tailnet.ts.net:9222 -- fox-pilot mcp
```

The client library reads `FOX_PILOT_URL` too, or takes the `url` option: `new FoxPilotClient({ url: 'ws://my-laptop.example-tailnet.ts.net:9222' })`.

## Architecture

```
┌─────────────────┐     WebSocket      ┌──────────────────┐
│  CLI / Agent    │◄──────────────────►│  Native Host     │
│  (Node.js 24+)  │    localhost:9222  │  (binary)        │
└─────────────────┘                    └────────┬─────────┘
                                                │ Native Messaging
                                                ▼
                                       ┌──────────────────┐
                                       │ Firefox Extension│
                                       │  (Background.js) │
                                       └────────┬─────────┘
                                                │ Content Script
                                                ▼
                                       ┌──────────────────┐
                                       │   Web Page DOM   │
                                       └──────────────────┘
```

### Platform Support

The native host is compiled to standalone binaries for each platform:

| Platform                    | Package                               |
| --------------------------- | ------------------------------------- |
| macOS ARM64 (Apple Silicon) | `@fox-pilot/native-host-darwin-arm64` |
| macOS x64 (Intel)           | `@fox-pilot/native-host-darwin-x64`   |
| Linux x64                   | `@fox-pilot/native-host-linux-x64`    |

npm automatically installs only the binary for your platform.

### Security

- WebSocket server listens only on `127.0.0.1` by default (`FOX_PILOT_BIND`, `FOX_PILOT_PORT`: see [Agent on another machine](#agent-on-another-machine-tailscale))
- Token-based authentication (`FOX_PILOT_TOKEN` env var), compared in constant time
- Firefox extension permissions limited to necessary APIs

When the agent uses your real browser profile, you can turn on more controls. They are all off by default. Set them in the extension popup, or for one agent with CLI flags, environment variables or [client options](./packages/client/README.md#security). The flags and variables can only add restrictions to the popup settings.

| Control            | CLI flag                                                  | Environment variable             | Effect                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | --------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Domain allowlist   | `--allowed-domains example.com,example.org`               | `FOX_PILOT_ALLOWED_DOMAINS`      | Commands and navigation outside the allowed domains (subdomains included) fail with `DOMAIN_NOT_ALLOWED`. The extension also cancels top-level requests of session tabs outside these domains, for example links and redirects: the agent tab of each session, a tab that a session uses with `tab <index>`, and the tabs that they open. Your own tabs are not blocked. |
| Content boundaries | `--content-boundaries`                                    | `FOX_PILOT_CONTENT_BOUNDARIES=1` | Page content from `snapshot`, `get text`, `get html` and `eval` is wrapped in `<<<PAGE_CONTENT nonce=...>>>` and `<<<END_PAGE_CONTENT nonce=...>>>` markers. The nonce is random for each result, so a page cannot fake the end marker.                                                                                                                                  |
| Action policy      | `--policy evaluate=confirm,upload=deny,newDomain=confirm` | `FOX_PILOT_POLICY`               | For each sensitive action (`evaluate`, `upload`, `newDomain`): `allow`, `confirm` or `deny`.                                                                                                                                                                                                                                                                             |

With `confirm`, the extension shows a notification and a badge on its toolbar button. Open the Fox Pilot popup to allow or deny the action. Without an answer after 20 seconds, the action is denied. `newDomain` applies to navigation to a domain that is not the domain of the current page, not in the popup allowlist, and not approved before in this browser session.

```bash
fox-pilot open example.com --allowed-domains example.com --policy evaluate=deny
FOX_PILOT_CONTENT_BOUNDARIES=1 fox-pilot get text main
```

## Development

To contribute or run the project locally:

```bash
# Clone the repository
git clone https://github.com/studiometa/fox-pilot.git
cd fox-pilot

# Install dependencies (requires Bun for development)
bun install

# Build native host binary for your platform
bun run build:host

# Install native messaging host
bun run install-host

# Load extension manually in Firefox (about:debugging)
# Select packages/extension/src/manifest.json

# Run tests
bun run test

# Lint and type check
bun run lint
bun run typecheck
```

### Project Structure

```
fox-pilot/
├── packages/
│   ├── cli/                     # @fox-pilot/cli - CLI tool (TypeScript)
│   ├── client/                  # @fox-pilot/client - Client library (TypeScript)
│   ├── extension/               # Firefox extension (JavaScript, Manifest V2)
│   ├── native-host/             # Native host source (TypeScript → compiled binary)
│   ├── native-host-darwin-arm64/# macOS ARM64 binary package
│   ├── native-host-darwin-x64/  # macOS Intel binary package
│   ├── native-host-linux-x64/   # Linux x64 binary package
│   └── scripts/                 # Installation scripts
├── package.json                 # Workspace root
└── tsconfig.json                # TypeScript config
```

### Technology Stack

- **CLI/Client**: TypeScript (runs directly on Node.js 24+ via native type stripping)
- **Native Host**: TypeScript compiled to standalone binary via Bun
- **Extension**: Plain JavaScript (for Firefox Add-ons compatibility)
- **Testing**: Vitest
- **Linting**: oxlint

## Contributing

1. Fork the repository
2. Create a feature branch (`git checkout -b feature/amazing-feature`)
3. Make your changes
4. Run tests and linting (`bun run test && bun run lint`)
5. Commit with imperative mood ("Add feature", "Fix bug")
6. Push and open a Pull Request

## Acknowledgements

Fox Pilot was inspired by these great projects:

- [agent-browser](https://github.com/vercel-labs/agent-browser) — Browser automation CLI for AI agents by Vercel Labs
- [playwriter](https://github.com/remorses/playwriter) — MCP server for browser automation
- [alfred-firefox](https://github.com/deanishe/alfred-firefox) — Control Firefox from Alfred using native messaging

## License

MIT
