/**
 * Wait Command
 */

import { parseLoadState, parseSelectorState, parseTimeout } from '../args.ts';
import type { Flags } from '../args.ts';
import { getClient } from '../client.ts';
import { output, isOutputJson, success, error } from '../output.ts';

const DEFAULT_TIMEOUT = 30000;

const USAGE =
  'Usage: fox-pilot wait <selector|ms> [--state visible|hidden|attached|detached]\n' +
  '       fox-pilot wait --text "..." | --url "<pattern>" | --load [state] | --fn "<js>"';

export async function wait(args: string[], flags: Flags): Promise<void> {
  const arg = args[0];

  let timeout = DEFAULT_TIMEOUT;
  let loadState;
  let state;
  try {
    timeout = parseTimeout(flags) ?? DEFAULT_TIMEOUT;
    loadState = parseLoadState(flags);
    state = parseSelectorState(flags);
  } catch (err) {
    error(err instanceof Error ? err.message : 'Invalid options');
  }

  if (!flags.text && !flags.url && !loadState && !flags.fn && !arg) {
    error(USAGE);
  }

  const client = await getClient();

  if (flags.text) {
    await client.waitForText(String(flags.text), timeout);
    success(`Found text: "${flags.text}"`);
  } else if (flags.url) {
    const result = await client.waitForUrl(String(flags.url), { timeout });
    success(`URL matched: ${result.url}`);
  } else if (loadState) {
    await client.waitForLoadState(loadState, { timeout });
    success(`Load state reached: ${loadState}`);
  } else if (flags.fn) {
    const result = await client.waitForFunction(String(flags.fn), { timeout });
    if (isOutputJson()) {
      output(result);
    } else {
      success(`Condition met: ${JSON.stringify(result.value)}`);
    }
  } else if (arg && !Number.isNaN(Number(arg))) {
    await client.wait(Number.parseInt(arg));
    success(`Waited ${arg}ms`);
  } else if (arg) {
    const selectorState = state ?? 'visible';
    const result = await client.waitForSelector(arg, timeout, { state: selectorState });
    const messages = {
      visible: `Element visible: ${arg}`,
      hidden: `Element hidden: ${arg}`,
      attached: `Element attached: ${arg}`,
      detached: `Element detached: ${arg}`,
    };
    success(result.ref ? `${messages[selectorState]} (${result.ref})` : messages[selectorState]);
  }
}
