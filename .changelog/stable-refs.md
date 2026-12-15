### Added

- **Client**: Add the `delta` snapshot option: only the changes since the last snapshot
- **Client**: Add the `observe` action option: the snapshot changes that an action caused
- **CLI**: Add the `--delta` and `--observe` options
- **Extension**: Show link hrefs in snapshots, a hint for controls without a name, and the position and context of controls with the same name

### Changed

- **Extension**: Breaking: Keep refs stable across snapshots of a page; a ref of a previous page load fails with `STALE_REF`
- **Extension**: Breaking: Do not send an action again when the page unloads before its response: fail with `PAGE_UNLOADED`
