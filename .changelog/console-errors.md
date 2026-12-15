### Added

- **Extension**: Capture the console messages and page errors (uncaught errors, unhandled rejections) of session tabs, not of the user's own tabs, with a hook that runs at `document_start`, and add the `getConsole` and `getErrors` commands
- **Client**: Add `getConsole()` and `getErrors()`
- **CLI**: Add the `console` (`--level`, `--clear`) and `errors` (`--clear`) commands
