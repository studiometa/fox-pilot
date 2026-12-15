/**
 * Skills Command
 *
 * Print the agent skill (SKILL.md) shipped with the CLI. The skill matches the
 * version of the CLI.
 */

import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Flags } from '../args.ts';
import { output, error, isOutputJson } from '../output.ts';
import { VERSION } from './help.ts';

/**
 * Find SKILL.md at the root of the CLI package, from the source
 * (src/commands/) or from the build (dist/)
 */
export function findSkillPath(): string | null {
  for (const relative of ['../SKILL.md', '../../SKILL.md']) {
    const path = fileURLToPath(new URL(relative, import.meta.url));
    if (existsSync(path)) {
      return path;
    }
  }
  return null;
}

/**
 * Add the CLI version to the front matter of the skill (metadata.version)
 */
export function addSkillVersion(content: string, version: string): string {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(content);
  if (!match) {
    return `---\nmetadata:\n  version: "${version}"\n---\n\n${content}`;
  }
  const frontMatter = match[1] ?? '';
  if (/^metadata:/m.test(frontMatter)) {
    return content;
  }
  const versioned = `${frontMatter}\nmetadata:\n  version: "${version}"`;
  return content.replace(frontMatter, () => versioned);
}

export async function skills(_args: string[], flags: Flags): Promise<void> {
  const path = findSkillPath();
  if (!path) {
    error('SKILL.md not found in the fox-pilot package');
  }

  if (flags.path) {
    output(isOutputJson() ? { path } : path);
    return;
  }

  const content = addSkillVersion(readFileSync(path, 'utf-8'), VERSION);
  if (isOutputJson()) {
    output({ name: 'fox-pilot', version: VERSION, path, content });
  } else {
    process.stdout.write(content.endsWith('\n') ? content : `${content}\n`);
  }
}
