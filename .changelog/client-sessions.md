### Added

- **Native host**: Add client sessions: each WebSocket client works in a session with its own agent tab
- **Extension**: Add a tab lock: a session cannot act on the agent tab of another session (`TAB_LOCKED`)
- **Client**: Add the `session` option, the `FOX_PILOT_SESSION` environment variable, `getSession()` and `releaseSession()`
- **CLI**: Add the `--session` option and the `session` command
- **Extension**: Open one agent window per session in the `window` mode, with the session in the window title, and one "Fox Pilot · <session>" tab group per session in the `group` mode; the agent window of an anonymous session closes when the session ends

### Changed

- **Extension**: Breaking: Fail with `TAB_GONE` when the agent tab of a session was closed, instead of acting on another tab; `navigate` and `newTab` open a new tab

### Fixed

- **Native host**: Fix colliding request IDs of different WebSocket clients
