/**
 * Navigation Commands
 */

import { parseNavigationOptions } from '../args.ts';
import type { Flags } from '../args.ts';
import { getClient } from '../client.ts';
import { success, error } from '../output.ts';

/**
 * Read --wait-until and --timeout, and exit with an error when they are not valid
 */
function navigationOptions(flags: Flags = {}) {
  try {
    return parseNavigationOptions(flags);
  } catch (err) {
    error(err instanceof Error ? err.message : 'Invalid options');
  }
}

export async function open(args: string[], flags?: Flags): Promise<void> {
  const url = args[0];
  if (!url) {
    error('Usage: fox-pilot open <url>');
  }

  const fullUrl = url.startsWith('http') ? url : `https://${url}`;
  const options = navigationOptions(flags);
  const client = await getClient();
  const result = await client.navigate(fullUrl, options);
  success(`Navigated to ${result.url || fullUrl}`);
}

export async function back(_args: string[] = [], flags?: Flags): Promise<void> {
  const options = navigationOptions(flags);
  const client = await getClient();
  const result = await client.back(options);
  success(result.navigated === false ? 'No previous page' : 'Navigated back');
}

export async function forward(_args: string[] = [], flags?: Flags): Promise<void> {
  const options = navigationOptions(flags);
  const client = await getClient();
  const result = await client.forward(options);
  success(result.navigated === false ? 'No next page' : 'Navigated forward');
}

export async function reload(_args: string[] = [], flags?: Flags): Promise<void> {
  const options = navigationOptions(flags);
  const client = await getClient();
  await client.reload(options);
  success('Page reloaded');
}
