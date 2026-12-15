### Added

- **Extension**: Breaking: Run commands in an agent tab of their own, so the user can browse while an agent works
- **Extension**: Add the `window` and `group` agent tab modes, with a setting in the popup
- **Extension**: Breaking: Request the `storage` and `tabGroups` permissions
- **Client**: Add the `tabMode` and `tabId` options, `setTabMode()`, `getConfig()` and a `tabId` option on all tab commands
- **CLI**: Add the `--tab-mode` and `--tab-id` options

### Changed

- **Extension**: Do not activate the tab in `switchTab` and `newTab`
- **Extension**: Take screenshots with `tabs.captureTab`, so they work on hidden tabs
