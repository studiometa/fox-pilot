/**
 * Container Command
 */

import { getClient } from '../client.ts';
import { output, error, isOutputJson } from '../output.ts';

export async function container(args: string[]): Promise<void> {
  const subcommand = args[0];

  if (subcommand && subcommand !== 'list') {
    error('Usage: fox-pilot container [list]');
  }

  const client = await getClient();
  const containers = await client.getContainers();

  if (isOutputJson()) {
    output(containers);
    return;
  }

  for (const c of containers) {
    const temporary = c.temporary ? ' [temporary]' : '';
    console.log(`  ${c.name} (${c.cookieStoreId})${temporary}`);
  }
}
