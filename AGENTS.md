# Fox Pilot - Agent Guidelines

## Project Overview

Firefox extension enabling remote browser control by coding agents (Claude, Cursor, etc.) via WebSocket API.

## Git Conventions

- **Language**: English for all commit messages
- **Style**: Imperative mood, capitalize first letter (e.g., "Add feature", "Fix bug")
- **AI commits**: Always include `Co-authored-by: Claude <claude@anthropic.com>` trailer
- **Atomic commits**: One logical change per commit
- **Changelog**: Never edit `CHANGELOG.md`; add a fragment in `.changelog/` (see [Changelog](#changelog))
- **Releases**: Never tag or bump versions by hand; each merge into `main` releases (see [Releases](#releases))
- **Several changes in one release**: Ship them as a stack of pull requests with `gh stack` (see [Ship several changes in one release](#ship-several-changes-in-one-release))

## Project Structure

This project uses **npm workspaces** with **Bun** (for development) and **TypeScript**:

```
fox-pilot/
├── packages/
│   ├── client/                  # @fox-pilot/client - TypeScript client library
│   │   └── src/
│   │       ├── index.ts         # Client implementation
│   │       └── index.test.ts    # Vitest tests
│   ├── cli/                     # @fox-pilot/cli - Command-line interface
│   │   └── src/
│   │       ├── cli.ts           # CLI implementation
│   │       └── cli.test.ts      # Vitest tests
│   ├── extension/               # Firefox extension (Manifest V2, plain JS)
│   │   └── src/
│   │       ├── manifest.json
│   │       ├── background.js    # Native messaging + command routing
│   │       ├── content.js       # DOM interactions
│   │       └── popup/           # Extension popup UI
│   ├── native-host/             # Native host source (compiles to binary)
│   │   ├── src/
│   │   │   └── host.ts
│   │   └── dist/
│   │       └── fox-pilot-host   # Compiled binary (local dev)
│   ├── native-host-darwin-arm64/# Platform binary package (macOS ARM64)
│   ├── native-host-darwin-x64/  # Platform binary package (macOS Intel)
│   ├── native-host-linux-x64/   # Platform binary package (Linux x64)
│   └── scripts/                 # Installation scripts
│       └── src/
│           └── install-host.ts
├── .changelog/                  # Changelog fragments, folded into CHANGELOG.md at release
├── .oxlintrc.json               # oxlint config (extends @studiometa/oxlint-config)
├── .oxfmtrc.json                # oxfmt config
├── package.json                 # Workspace root with scripts
├── tsconfig.json                # Shared TypeScript config
└── vitest.config.ts             # Test configuration
```

## Runtime Requirements

- **CLI/Client**: Node.js 24+ (compiled to JavaScript via Vite for npm distribution)
- **Native Host**: Compiled binary (no runtime needed)
- **Development**: Node.js 24+ (see `.nvmrc`)

## Development

```bash
# Install dependencies
npm install

# Build native host binary (for local development)
npm run build:host

# Install native host (registers with Firefox)
npm run install-host

# Load extension in Firefox
# 1. Go to about:debugging#/runtime/this-firefox
# 2. Load packages/extension/src/manifest.json

# Preview the popup in a normal browser (mock of the WebExtension API, not shipped)
python3 -m http.server 8000 --bind 127.0.0.1
# then open http://127.0.0.1:8000/packages/extension/preview/

# Build client and CLI (required before publishing)
npm run build

# Run CLI in development (from source)
node packages/cli/src/cli.ts help

# Run CLI from built output
node packages/cli/dist/cli.js help

# Run tests
npm run test
npm run test:watch

# Lint (oxlint), fix, and lint with type information
npm run lint
npm run lint:fix
npm run lint:types

# Format (oxfmt)
npm run format
npm run format:check

# Type check
npm run typecheck
```

Before you push, run `npm run lint && npm run format:check && npm run typecheck && npm run test`. A pre-commit hook (husky, lint-staged) runs `oxlint --fix` and `oxfmt --write` on the staged files.

## Changelog

- **Never edit `CHANGELOG.md` directly.** Each pull request adds a fragment `.changelog/<slug>.md` (slug = branch name without its prefix, e.g. `feature/console-errors` → `console-errors.md`)
- A fragment only contains `### Added|Changed|Deprecated|Removed|Fixed|Security|Dependencies` headings, each followed by its entries: no `#`/`##` heading, no front matter
- **Do not write the pull request number**: the release appends ` ([#N])` and its link definition from the merged pull request that added the fragment
- Prefix entries with the package name when relevant: `**CLI**: ...`, `**Client**: ...`, `**Native host**: ...`, `**Extension**: ...`
- Mark a breaking change with `Breaking: ` at the start of the entry (after the package prefix)
- Keep entries concise, on one line, in English imperative: Add, Fix, Update, Remove
- The `Changelog` check fails when a pull request changes `packages/**` without a fragment; set the `no-changelog` label for changes that users do not see (tests, refactors, tooling)
- Format and tooling: [`weareikko/changelog`](https://github.com/weareikko/changelog)

```markdown
### Added

- **CLI**: Add the `--json` option to `get`

### Fixed

- **Extension**: Fix the accessible name of buttons with an icon only
```

## Releases

- Each merge into `main` releases with the `Release` workflow (`.github/workflows/publish.yml`): after the tests, the `weareikko/changelog` action folds `.changelog/` into `CHANGELOG.md`, sets the version with `npm version --workspaces --include-workspace-root` (the `postversion` script, `scripts/version-sync.js`, syncs the native host platform packages, the extension manifest and the `@fox-pilot/*` dependency ranges), commits `Release <version>`, tags (no `v` prefix), pushes and creates the GitHub release. Then it builds the native host binaries from the tag and publishes the packages to npm, and publishes the extension to AMO. Without a fragment, nothing is released
- The version follows the fragments: on 0.x, a breaking entry gives a minor version and any other entry a patch version (from 1.0.0: breaking → major, `Added` → minor, other → patch)
- Force a bump with a manual run: `gh workflow run publish.yml -f version=minor` (or `patch` / `major`)
- Prereleases: add `.changelog/prerelease` with one identifier (`alpha`, `beta` or `rc`); remove it to release the stable version. A prerelease goes to the `next` npm dist-tag
- npm trusted publishing (OIDC, no npm token) is bound to `publish.yml`: keep the release and publish jobs in that file. After a failed publish, use "Re-run failed jobs": the publish step skips the versions that npm already has
- The `Publish extension to AMO` job submits the extension of the tag to [addons.mozilla.org](https://addons.mozilla.org/firefox/addon/fox-pilot/) on the listed channel with `web-ext sign`, and attaches the unsigned zip to the GitHub release. It needs the `AMO_JWT_ISSUER` and `AMO_JWT_SECRET` repository secrets (the JWT issuer and secret of an AMO API key, from https://addons.mozilla.org/developers/addon/api/key/). Never write their values in the repository, in logs or in issues
- AMO signs a listed version only after its review, which can take from minutes to days, and users get the new version only then. The job waits 15 minutes for the review: when AMO approves the version in time, it attaches the signed extension (`.xpi`) to the GitHub release. Otherwise the job passes, and the `Attach signed extension` workflow (`.github/workflows/attach-signed-extension.yml`) attaches the `.xpi` later: it runs every hour and asks AMO for the latest release (`scripts/download-signed-extension.js`), and stops when the release already has an `.xpi` or when AMO has not approved the version yet. Run it for another release with `gh workflow run attach-signed-extension.yml -f version=<version>`. A version number can exist only once on AMO: do not sign it again on the unlisted channel
- "Re-run failed jobs" on `Publish extension to AMO` is safe: the uploads replace the files, and the job passes when AMO already has the version
- `packages/extension/web-ext-config.mjs` sets the source directory and leaves the test files out of the package. Build the zip by hand with `npx web-ext build` in `packages/extension` (output in `packages/extension/web-ext-artifacts/`)
- To submit a version to AMO by hand, run in `packages/extension`, with the API key in the environment: `WEB_EXT_API_KEY=<JWT issuer> WEB_EXT_API_SECRET=<JWT secret> npx web-ext sign --channel listed --approval-timeout 0`

## Ship several changes in one release

Each merge into `main` starts a release. To ship several changes in one release, open them as a stack of pull requests with [`gh stack`](https://github.com/github/gh-stack) and merge the stack in one operation:

- Put each logical change on its own branch, each based on the branch before it. Each branch adds its own `.changelog/` fragment
- Create the stack with `gh stack init` (or `gh stack init <branch1> <branch2> …` for existing branches) and add branches with `gh stack add <branch>`
- Push the branches and open or update the pull requests with `gh stack submit`. Keep the stack up to date with `gh stack sync`
- Merge the whole stack with `gh stack merge`: GitHub merges all its pull requests into `main` in one atomic operation, so the `Release` workflow runs once and folds all the fragments into one version
- Do not open stacked pull requests with `gh pr create --base <feature-branch>`, and do not merge one with `gh pr merge --delete-branch`: GitHub closes the pull requests that are based on a deleted branch

## Architecture Notes

- **Manifest V2**: Chosen for persistent background script (V3 service workers can be killed)
- **Native Messaging**: Firefox extension ↔ Native host binary communication
- **WebSocket**: Agent ↔ Native host communication on localhost:9222 (`FOX_PILOT_BIND`, `FOX_PILOT_PORT`; `FOX_PILOT_URL` on the agent side)
- **Authentication**: Token-based (FOX_PILOT_TOKEN env var)
- **Platform Packages**: Native host compiled to separate npm packages per platform (~58MB each)
- **Vite Build**: Client and CLI are built with Vite 8 (Rolldown) for npm distribution

## Key Files

- `packages/client/src/index.ts` - Client library with all browser commands
- `packages/cli/src/cli.ts` - CLI implementation
- `packages/native-host/src/host.ts` - WebSocket server implementation
- `packages/extension/src/background.js` - Extension message routing
- `packages/extension/src/content.js` - DOM interaction handlers
- `packages/scripts/src/install-host.ts` - Native host installer

## Debugging

- Extension logs: Firefox DevTools (about:debugging → Inspect)
- Native host logs: the host writes to stderr, and Firefox shows the stderr of native hosts in the Browser Console (Tools → Browser Tools → Browser Console)
- Check port: `lsof -i :9222`
- Test CLI: `bun run packages/cli/src/cli.ts get title`
