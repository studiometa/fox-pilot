### Added

- **Extension**: Add opt-in content boundary markers with a random nonce around page content in `snapshot`, `getText`, `getHTML` and `evaluate` results
- **Extension**: Add an opt-in domain allowlist: commands, navigation and top-level requests of session tabs (the agent tab of each session, a tab that a session uses with `switchTab`, and the tabs that they open) outside the allowed domains are blocked; the security options of a batch apply to each of its commands
- **Extension**: Add an opt-in action policy (`allow`, `confirm` or `deny`) for `evaluate`, `upload` and navigation to a new domain, with confirmation in the popup and a notification
- **Extension**: Breaking: Request the `webRequest`, `webRequestBlocking` and `notifications` permissions
- **Client**: Add the `allowedDomains`, `contentBoundaries` and `policy` options, their environment variables and `getSecurityConfig()`
- **CLI**: Add the `--allowed-domains`, `--content-boundaries` and `--policy` options and the `security` command

### Security

- **Native host**: Compare the authentication token in constant time with `crypto.timingSafeEqual`
