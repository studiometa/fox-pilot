### Added

- **Client**: Add the `waitUntil` and `timeout` options to `navigate`, `back`, `forward` and `reload`
- **Client**: Add `waitForUrl()`, `waitForLoadState()` and `waitForFunction()`, and the `state` option of `waitForSelector()` (`visible`, `hidden`, `attached`, `detached`)
- **CLI**: Add the `--wait-until` option to the navigation commands
- **CLI**: Add the `--state`, `--load`, `--fn` and `--timeout` options to `wait`

### Changed

- **Extension**: Wait for the page load in `navigate`, `back`, `forward` and `reload`, and return the URL and the title of the tab
- **CLI**: Accept globs, regular expressions or parts of the URL in `wait --url`

### Fixed

- **Native host**: Fix the "Extension response timeout" and "Request timeout" errors of commands with a timeout longer than 30 s
