### Added

- **Native host**: Add the `FOX_PILOT_BIND` (default `127.0.0.1`) and `FOX_PILOT_PORT` (default `9222`) environment variables, and log a warning when the server listens on an address that is not a loopback address
- **Client**: Read the URL of the native host from the `FOX_PILOT_URL` environment variable when the `url` option is not set
- **CLI**: Add the `--endpoint` and `--token` global options, also for the MCP server

### Fixed

- **CLI**: Say that the token is invalid when the authentication fails, instead of the installation steps
