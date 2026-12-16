# Changelog

All notable changes to this project will be documented in this file. Each pull request adds a fragment in `.changelog/`; the release workflow folds them in here. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## v0.4.2 - 2026-12-16

### Added

- **Extension**: List the active sessions in the popup, with buttons to show the agent tab and to release the session ([#20])
- **Extension**: Show the version and the WebSocket address of the native host in the popup ([#20])
- **Native host**: Send the host version and the WebSocket address to the extension when the host starts ([#20])

### Changed

- **Extension**: Open agent tabs in a background tab group by default (`group` mode); the `window` mode can bring Firefox to the front on macOS. A mode saved in the popup does not change
- **Extension**: Redesign the popup, with light and dark themes and keyboard navigation ([#20])

### Fixed

- **Extension**: Fix the Reconnect button of the popup, which did nothing ([#20])

[#20]: https://github.com/studiometa/fox-pilot/pull/20

## v0.4.1 - 2026-12-16

### Added

- **Extension**: Publish the extension to addons.mozilla.org on each release, and attach the extension zip and the signed extension (`.xpi`) to the GitHub release ([#18])

### Changed

- **Extension**: Remove the test files from the extension package ([#18])

### Fixed

- **CLI**: Fix `--version` and `-v`, which printed the help instead of the version ([#18])

[#18]: https://github.com/studiometa/fox-pilot/pull/18

## v0.4.0 - 2026-12-16

### Added

- **Extension**: Breaking: Run commands in an agent tab of their own, so the user can browse while an agent works
- **Extension**: Add the `window` and `group` agent tab modes, with a setting in the popup
- **Extension**: Breaking: Request the `storage` and `tabGroups` permissions
- **Client**: Add the `tabMode` and `tabId` options, `setTabMode()`, `getConfig()` and a `tabId` option on all tab commands
- **CLI**: Add the `--tab-mode` and `--tab-id` options
- **Native host**: Add client sessions: each WebSocket client works in a session with its own agent tab
- **Extension**: Add a tab lock: a session cannot act on the agent tab of another session (`TAB_LOCKED`)
- **Client**: Add the `session` option, the `FOX_PILOT_SESSION` environment variable, `getSession()` and `releaseSession()`
- **CLI**: Add the `--session` option and the `session` command
- **Extension**: Open one agent window per session in the `window` mode, with the session in the window title, and one "Fox Pilot · <session>" tab group per session in the `group` mode; the agent window of an anonymous session closes when the session ends
- **Extension**: Add the `batch` command: several commands in one round trip, in sequence, with `stopOnError`; each command runs in the session and the agent tab of the batch like a command sent alone ([#12])
- **Client**: Add `batch()` ([#12])
- **CLI**: Add the `batch` command (JSON from a file or stdin, `--stop-on-error`) ([#12])
- **Client**: Add the `waitUntil` and `timeout` options to `navigate`, `back`, `forward` and `reload`
- **Client**: Add `waitForUrl()`, `waitForLoadState()` and `waitForFunction()`, and the `state` option of `waitForSelector()` (`visible`, `hidden`, `attached`, `detached`)
- **CLI**: Add the `--wait-until` option to the navigation commands
- **CLI**: Add the `--state`, `--load`, `--fn` and `--timeout` options to `wait`
- **Extension**: Capture the console messages and page errors (uncaught errors, unhandled rejections) of session tabs, not of the user's own tabs, with a hook that runs at `document_start`, and add the `getConsole` and `getErrors` commands
- **Client**: Add `getConsole()` and `getErrors()`
- **CLI**: Add the `console` (`--level`, `--clear`) and `errors` (`--clear`) commands
- **Extension**: Open agent tabs in Firefox containers: `default`, a container name (created when missing), a cookie store ID or `temporary` (removed when the session ends), and add the `getContainers` command ([#9])
- **Extension**: Breaking: Request the `contextualIdentities` and `cookies` permissions ([#9])
- **Client**: Add the `container` option, `setContainer()` and `getContainers()` ([#9])
- **CLI**: Add the `--container` option (with `temporary`, the CLI session keeps its container until `session release`) and the `container` command ([#9])
- **Extension**: Run the content script in all frames (cross-origin included), add the `getFrames` and `selectFrame` commands, a `frameId` option on page commands and frame markers in snapshots ([#10])
- **Client**: Add `getFrames()`, `selectFrame()` and the `frameId` option ([#10])
- **CLI**: Add the `frame` command and the `--frame` option ([#10])
- **Client**: Add `isConnected()`
- **CLI**: Add the `fox-pilot mcp` command: an MCP server on stdio that exposes the Fox Pilot commands as `browser_*` tools, in the session `mcp` by default and with the global options
- **CLI**: Ship the agent skill in the package and add the `fox-pilot skills` command
- **Extension**: Check actionability before `click`, `type`, `fill`, `select`, `check`, `uncheck` and `hover`: scroll into view, visible, enabled, not covered, with stable error codes ([#6])
- **Client**: Add the `force` and `timeout` action options ([#6])
- **CLI**: Add the `--force` and `--timeout` options to the actions ([#6])
- **Client**: Add the `delta` snapshot option: only the changes since the last snapshot ([#8])
- **Client**: Add the `observe` action option: the snapshot changes that an action caused ([#8])
- **CLI**: Add the `--delta` and `--observe` options ([#8])
- **Extension**: Show link hrefs in snapshots, a hint for controls without a name, and the position and context of controls with the same name ([#8])
- **Native host**: Add the `FOX_PILOT_BIND` (default `127.0.0.1`) and `FOX_PILOT_PORT` (default `9222`) environment variables, and log a warning when the server listens on an address that is not a loopback address
- **Client**: Read the URL of the native host from the `FOX_PILOT_URL` environment variable when the `url` option is not set
- **CLI**: Add the `--endpoint` and `--token` global options, also for the MCP server
- **Extension**: Add opt-in content boundary markers with a random nonce around page content in `snapshot`, `getText`, `getHTML` and `evaluate` results
- **Extension**: Add an opt-in domain allowlist: commands, navigation and top-level requests of session tabs (the agent tab of each session, a tab that a session uses with `switchTab`, and the tabs that they open) outside the allowed domains are blocked; the security options of a batch apply to each of its commands
- **Extension**: Add an opt-in action policy (`allow`, `confirm` or `deny`) for `evaluate`, `upload` and navigation to a new domain, with confirmation in the popup and a notification
- **Extension**: Breaking: Request the `webRequest`, `webRequestBlocking` and `notifications` permissions
- **Client**: Add the `allowedDomains`, `contentBoundaries` and `policy` options, their environment variables and `getSecurityConfig()`
- **CLI**: Add the `--allowed-domains`, `--content-boundaries` and `--policy` options and the `security` command

### Changed

- **Extension**: Do not activate the tab in `switchTab` and `newTab`
- **Extension**: Take screenshots with `tabs.captureTab`, so they work on hidden tabs
- **Extension**: Breaking: Fail with `TAB_GONE` when the agent tab of a session was closed, instead of acting on another tab; `navigate` and `newTab` open a new tab
- **Extension**: Wait for the page load in `navigate`, `back`, `forward` and `reload`, and return the URL and the title of the tab
- **CLI**: Accept globs, regular expressions or parts of the URL in `wait --url`
- **Extension**: Dispatch the full pointer and mouse event sequence on click, and set values with the native setter so React and Vue see the change ([#6])
- **Extension**: Accept the visible text of an option in `select`, and click the label of a hidden checkbox in `check` and `uncheck` ([#6])
- **CLI**: Show the error code in error messages ([#6])
- **Extension**: Breaking: Keep refs stable across snapshots of a page; a ref of a previous page load fails with `STALE_REF` ([#8])
- **Extension**: Breaking: Do not send an action again when the page unloads before its response: fail with `PAGE_UNLOADED` ([#8])

### Fixed

- **Native host**: Fix colliding request IDs of different WebSocket clients
- **Native host**: Fix the "Extension response timeout" and "Request timeout" errors of commands with a timeout longer than 30 s
- **Extension**: Breaking: Reject commands that fail in the content script (for example `ELEMENT_NOT_FOUND`): the client got them as successful results ([#6])
- **CLI**: Say that the token is invalid when the authentication fails, instead of the installation steps

### Security

- **Native host**: Compare the authentication token in constant time with `crypto.timingSafeEqual`

[#6]: https://github.com/studiometa/fox-pilot/pull/6
[#8]: https://github.com/studiometa/fox-pilot/pull/8
[#9]: https://github.com/studiometa/fox-pilot/pull/9
[#10]: https://github.com/studiometa/fox-pilot/pull/10
[#12]: https://github.com/studiometa/fox-pilot/pull/12

## v0.3.3 - 2026.01.22

### Added

- Add Node.js version check with clear error message ([4cd5209](https://github.com/studiometa/fox-pilot/commit/4cd5209))

### Changed

- Use `fox-pilot@version` format in CLI output ([a7f6c61](https://github.com/studiometa/fox-pilot/commit/a7f6c61))
- Improve CLI connection error message ([8ec2eb9](https://github.com/studiometa/fox-pilot/commit/8ec2eb9))
- Update install command output to link to Firefox addon store ([fa82f67](https://github.com/studiometa/fox-pilot/commit/fa82f67))
- Replace bun with npm in package.json scripts ([2290d47](https://github.com/studiometa/fox-pilot/commit/2290d47))
- Use `file:` protocol for optional dependencies in local development ([f4b908d](https://github.com/studiometa/fox-pilot/commit/f4b908d))

### Fixed

- Fix install command in skill documentation ([db8569f](https://github.com/studiometa/fox-pilot/commit/db8569f))

### Removed

- Remove postinstall script from CLI package ([d7156c7](https://github.com/studiometa/fox-pilot/commit/d7156c7))

## v0.3.2 - 2026.01.15

### Fixed

- Fix CLI failing with `ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING` when installed from npm ([8155683](https://github.com/studiometa/fox-pilot/commit/8155683))

### Changed

- Build client and CLI to JavaScript with Vite 8 (Rolldown) for npm distribution ([8155683](https://github.com/studiometa/fox-pilot/commit/8155683))

## v0.3.1 - 2026.01.15

### Fixed

- Fix npm trusted publishing configuration

## v0.3.0 - 2026.01.15

### Added

- Add auto-generated authentication token on first use ([c3c7dcd](https://github.com/studiometa/fox-pilot/commit/c3c7dcd))
- Add native host tests for message protocol and token management ([1b1495c](https://github.com/studiometa/fox-pilot/commit/1b1495c))
- Add client package README with full API reference ([5da4766](https://github.com/studiometa/fox-pilot/commit/5da4766))
- Add stricter TypeScript compiler options (`noUncheckedIndexedAccess`, `allowImportingTsExtensions`) ([f0a7d5f](https://github.com/studiometa/fox-pilot/commit/f0a7d5f))

### Changed

- Refactor CLI into modular structure with separate command files ([485efa3](https://github.com/studiometa/fox-pilot/commit/485efa3))
- Use native `node:util` parseArgs for CLI argument parsing ([b97efac](https://github.com/studiometa/fox-pilot/commit/b97efac))
- Use `node:` prefix for Node.js built-in module imports ([f64921c](https://github.com/studiometa/fox-pilot/commit/f64921c))
- Read CLI version from package.json instead of hardcoded value ([d7e4cfb](https://github.com/studiometa/fox-pilot/commit/d7e4cfb))

### Removed

- Remove unused utils.js from extension ([4e12770](https://github.com/studiometa/fox-pilot/commit/4e12770))

### Security

- Token auto-generated with `crypto.randomBytes(32)` and stored with 0600 permissions ([c3c7dcd](https://github.com/studiometa/fox-pilot/commit/c3c7dcd))
- Remove default fallback token - explicit configuration now required ([c3c7dcd](https://github.com/studiometa/fox-pilot/commit/c3c7dcd))

## v0.2.1 - 2026.01.15

### Added

- Add `install` and `uninstall` commands to CLI ([060464b](https://github.com/studiometa/fox-pilot/commit/060464b))

### Changed

- Switch to npm trusted publishing via OIDC ([7df7e34](https://github.com/studiometa/fox-pilot/commit/7df7e34))
- Add Node 24 setup in CI for TypeScript support ([9cd0329](https://github.com/studiometa/fox-pilot/commit/9cd0329))
- Merge `@fox-pilot/scripts` into `@fox-pilot/cli` ([060464b](https://github.com/studiometa/fox-pilot/commit/060464b))

### Fixed

- Fix CLI bin script for npm compatibility ([40c3263](https://github.com/studiometa/fox-pilot/commit/40c3263))
- Fix repository URLs in all packages for provenance ([20000aa](https://github.com/studiometa/fox-pilot/commit/20000aa), [3d499e1](https://github.com/studiometa/fox-pilot/commit/3d499e1))

## v0.2.0 - 2026.01.15

### Added

- Add platform-specific native host packages for easier installation ([36c6549](https://github.com/studiometa/fox-pilot/commit/36c6549))
- Add GitHub Actions CI workflow ([8f1a1c1](https://github.com/studiometa/fox-pilot/commit/8f1a1c1))
- Add vitest tests for client and CLI ([c121e6c](https://github.com/studiometa/fox-pilot/commit/c121e6c))
- Add oxlint config for TypeScript-aware linting ([29c5195](https://github.com/studiometa/fox-pilot/commit/29c5195))

### Changed

- Make CLI Node.js-compatible, no Bun required ([15636a0](https://github.com/studiometa/fox-pilot/commit/15636a0))
- Refactor to npm workspace with Bun + TypeScript ([1763b0f](https://github.com/studiometa/fox-pilot/commit/1763b0f))
- Normalize naming to fox-pilot across the codebase ([812aff3](https://github.com/studiometa/fox-pilot/commit/812aff3))
- Update documentation for Node.js 24+ and platform packages ([ec21ae2](https://github.com/studiometa/fox-pilot/commit/ec21ae2))
- Rewrite README to focus on CLI as main package ([3371cce](https://github.com/studiometa/fox-pilot/commit/3371cce))
- Add experimental project warning disclaimer ([637b9e2](https://github.com/studiometa/fox-pilot/commit/637b9e2))
- Add acknowledgements section with inspiration links ([b2ede37](https://github.com/studiometa/fox-pilot/commit/b2ede37))
- Update macOS runner from macos-13 to macos-15-intel in CI ([583d481](https://github.com/studiometa/fox-pilot/commit/583d481))

### Fixed

- Skip native host installation in CI environments ([1ea65e3](https://github.com/studiometa/fox-pilot/commit/1ea65e3))

## v0.1.0 - 2026.01.14

### Added

- Add Firefox extension with background script and content script for DOM interactions ([8221078](https://github.com/studiometa/fox-pilot/commit/8221078))
- Add Node.js WebSocket server as native messaging host ([8221078](https://github.com/studiometa/fox-pilot/commit/8221078))
- Add client library for agent communication ([8221078](https://github.com/studiometa/fox-pilot/commit/8221078))
- Add automatic native host installation script ([06cec95](https://github.com/studiometa/fox-pilot/commit/06cec95))
- Add usage examples and utilities ([0ccfc09](https://github.com/studiometa/fox-pilot/commit/0ccfc09))
- Add CLAUDE.md with project guidelines ([8ac884f](https://github.com/studiometa/fox-pilot/commit/8ac884f))
- Add SKILL.md for Claude agent integration ([6d81b7a](https://github.com/studiometa/fox-pilot/commit/6d81b7a))
- Add npx CLI for easy installation ([3c81373](https://github.com/studiometa/fox-pilot/commit/3c81373))
- Add accessibility snapshot with refs and new DOM commands ([9da9790](https://github.com/studiometa/fox-pilot/commit/9da9790))
- Add CLI wrapper with foxpilot command ([c4e1ff3](https://github.com/studiometa/fox-pilot/commit/c4e1ff3))
- Add data_collection_permissions to manifest ([66dca82](https://github.com/studiometa/fox-pilot/commit/66dca82))
- Add npm publish workflow with provenance ([fd454cd](https://github.com/studiometa/fox-pilot/commit/fd454cd))

### Changed

- Rename project from Firefox Command to FoxPilot to fox-pilot ([2e88907](https://github.com/studiometa/fox-pilot/commit/2e88907))
- Rename extension to Fox Pilot with fox-pilot slug ([9f09dc5](https://github.com/studiometa/fox-pilot/commit/9f09dc5))
- Switch from eslint to oxlint ([d35cd41](https://github.com/studiometa/fox-pilot/commit/d35cd41))
- Set data_collection_permissions required to 'none' ([c5cc79b](https://github.com/studiometa/fox-pilot/commit/c5cc79b))

### Fixed

- Fix native messaging host connection on macOS ([e6dff4c](https://github.com/studiometa/fox-pilot/commit/e6dff4c))
- Fix install script to use shell wrapper on macOS/Linux ([3ad721f](https://github.com/studiometa/fox-pilot/commit/3ad721f))
- Fix status command to use FoxPilotClient ([6f79d55](https://github.com/studiometa/fox-pilot/commit/6f79d55))
- Fix FoxPilotClient import in CLI ([605b975](https://github.com/studiometa/fox-pilot/commit/605b975))
- Fix manifest and add proper PNG icons ([bedb6c5](https://github.com/studiometa/fox-pilot/commit/bedb6c5))
- Fix data_collection_permissions format and bump min Firefox version ([a91ba33](https://github.com/studiometa/fox-pilot/commit/a91ba33))
- Fix CLI snapshot command to use client.snapshot() method ([cdd099a](https://github.com/studiometa/fox-pilot/commit/cdd099a))
