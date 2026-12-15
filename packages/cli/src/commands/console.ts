/**
 * Console and Errors Commands
 */

import type { Flags } from '../args.ts';
import { getClient } from '../client.ts';
import { formatConsoleMessages, formatPageErrors, parseLevels } from '../console.ts';
import { output, error, isOutputJson } from '../output.ts';

export async function consoleCommand(_args: string[], flags: Flags): Promise<void> {
  let level;
  try {
    level = parseLevels(flags.level);
  } catch (err) {
    error(err instanceof Error ? err.message : 'Invalid --level');
  }

  const client = await getClient();
  const result = await client.getConsole({ level, clear: Boolean(flags.clear) });

  if (isOutputJson()) {
    output(result);
    return;
  }

  if (result.messages.length === 0) {
    console.log('(no console messages)');
  } else {
    console.log(formatConsoleMessages(result.messages));
  }
  if (result.dropped > 0) {
    console.log(`(${result.dropped} older messages dropped)`);
  }
  if (flags.clear) {
    console.log('(console buffer cleared)');
  }
}

export async function errors(_args: string[], flags: Flags): Promise<void> {
  const client = await getClient();
  const result = await client.getErrors({ clear: Boolean(flags.clear) });

  if (isOutputJson()) {
    output(result);
    return;
  }

  if (result.errors.length === 0) {
    console.log('(no page errors)');
  } else {
    console.log(formatPageErrors(result.errors));
  }
  if (result.dropped > 0) {
    console.log(`(${result.dropped} older errors dropped)`);
  }
  if (flags.clear) {
    console.log('(error buffer cleared)');
  }
}
