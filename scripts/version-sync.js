import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Sync the root version to the files that `npm version --workspaces` does not
 * change: the packages that are not workspaces (the native host binaries), the
 * extension manifest, and the `@fox-pilot/*` dependency ranges.
 *
 * Runs as the `postversion` script of the root package. The release workflow
 * (weareikko/changelog) runs `npm version <version> --no-git-tag-version
 * --workspaces --include-workspace-root`: npm sets the root version, runs this
 * script, then sets the version of each workspace. Setting a workspace version
 * here would make npm fail with "Version not changed".
 */

const rootDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf-8'));
const writeJson = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n');

const pkg = readJson(join(rootDir, 'package.json'));
const { version } = pkg;
const workspaces = new Set((pkg.workspaces ?? []).map((path) => join(rootDir, path)));
const packagesDir = join(rootDir, 'packages');

for (const dir of readdirSync(packagesDir)) {
  const pkgDir = join(packagesDir, dir);
  const pkgPath = join(pkgDir, 'package.json');
  if (!existsSync(pkgPath)) {
    continue;
  }

  const p = readJson(pkgPath);
  if (!workspaces.has(pkgDir)) {
    p.version = version;
  }

  // Keep the range prefix (`^`, `~`) and the `file:` references.
  for (const field of ['dependencies', 'optionalDependencies']) {
    for (const [name, range] of Object.entries(p[field] ?? {})) {
      if (name.startsWith('@fox-pilot/') && !range.startsWith('file:')) {
        p[field][name] = range.replace(/^([\^~]?).*$/, `$1${version}`);
      }
    }
  }

  writeJson(pkgPath, p);
}

const manifestPath = join(packagesDir, 'extension/src/manifest.json');
const manifest = readJson(manifestPath);
manifest.version = version;
writeJson(manifestPath, manifest);

console.log(`Synced version ${version} to all packages`);
