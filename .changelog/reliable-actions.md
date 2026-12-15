### Added

- **Extension**: Check actionability before `click`, `type`, `fill`, `select`, `check`, `uncheck` and `hover`: scroll into view, visible, enabled, not covered, with stable error codes
- **Client**: Add the `force` and `timeout` action options
- **CLI**: Add the `--force` and `--timeout` options to the actions

### Changed

- **Extension**: Dispatch the full pointer and mouse event sequence on click, and set values with the native setter so React and Vue see the change
- **Extension**: Accept the visible text of an option in `select`, and click the label of a hidden checkbox in `check` and `uncheck`
- **CLI**: Show the error code in error messages

### Fixed

- **Extension**: Breaking: Reject commands that fail in the content script (for example `ELEMENT_NOT_FOUND`): the client got them as successful results
