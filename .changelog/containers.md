### Added

- **Extension**: Open agent tabs in Firefox containers: `default`, a container name (created when missing), a cookie store ID or `temporary` (removed when the session ends), and add the `getContainers` command
- **Extension**: Breaking: Request the `contextualIdentities` and `cookies` permissions
- **Client**: Add the `container` option, `setContainer()` and `getContainers()`
- **CLI**: Add the `--container` option (with `temporary`, the CLI session keeps its container until `session release`) and the `container` command
