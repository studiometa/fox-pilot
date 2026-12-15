/**
 * DOM Interaction Commands
 */

import { parseActionOptions } from '../args.ts';
import type { Flags } from '../args.ts';
import { getClient } from '../client.ts';
import { success, error, reportAction } from '../output.ts';

/**
 * Read --force and --timeout, and exit with an error when they are not valid
 */
function actionOptions(flags: Flags = {}) {
  try {
    return parseActionOptions(flags);
  } catch (err) {
    error(err instanceof Error ? err.message : 'Invalid options');
  }
}

export async function click(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  if (!selector) {
    error('Usage: fox-pilot click <selector>');
  }

  const client = await getClient();
  const result = await client.click(selector, actionOptions(flags));
  reportAction(`Clicked ${selector}`, result);
}

export async function dblclick(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  if (!selector) {
    error('Usage: fox-pilot dblclick <selector>');
  }

  const client = await getClient();
  const options = actionOptions(flags);
  await client.click(selector, { ...options, observe: undefined });
  const result = await client.click(selector, options);
  reportAction(`Double-clicked ${selector}`, result);
}

export async function type(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  const text = args.slice(1).join(' ');
  if (!selector || !text) {
    error('Usage: fox-pilot type <selector> <text>');
  }

  const client = await getClient();
  const result = await client.type(selector, text, actionOptions(flags));
  reportAction(`Typed into ${selector}`, result);
}

export async function fill(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  const text = args.slice(1).join(' ');
  if (!selector || text === undefined) {
    error('Usage: fox-pilot fill <selector> <text>');
  }

  const client = await getClient();
  const result = await client.fill(selector, text, actionOptions(flags));
  reportAction(`Filled ${selector}`, result);
}

export async function press(args: string[], flags?: Flags): Promise<void> {
  const key = args[0];
  const selector = args[1] || null;
  if (!key) {
    error('Usage: fox-pilot press <key> [selector]');
  }

  const { observe } = actionOptions(flags);
  const client = await getClient();
  const result = await client.press(key, selector, { observe });
  reportAction(`Pressed ${key}`, result);
}

export async function select(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  const value = args[1];
  if (!selector || !value) {
    error('Usage: fox-pilot select <selector> <value>');
  }

  const client = await getClient();
  const result = await client.select(selector, value, actionOptions(flags));
  reportAction(`Selected "${result.selectedText}" in ${selector}`, result);
}

export async function check(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  if (!selector) {
    error('Usage: fox-pilot check <selector>');
  }

  const client = await getClient();
  const result = await client.check(selector, actionOptions(flags));
  reportAction(`Checked ${selector}`, result);
}

export async function uncheck(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  if (!selector) {
    error('Usage: fox-pilot uncheck <selector>');
  }

  const client = await getClient();
  const result = await client.uncheck(selector, actionOptions(flags));
  reportAction(`Unchecked ${selector}`, result);
}

export async function hover(args: string[], flags?: Flags): Promise<void> {
  const selector = args[0];
  if (!selector) {
    error('Usage: fox-pilot hover <selector>');
  }

  const client = await getClient();
  const result = await client.hover(selector, actionOptions(flags));
  reportAction(`Hovered ${selector}`, result);
}

export async function scroll(args: string[]): Promise<void> {
  const direction = args[0];
  const amount = Number.parseInt(args[1] ?? '') || 100;

  const client = await getClient();

  if (direction && ['up', 'down', 'left', 'right'].includes(direction)) {
    await client.scroll({ direction: direction as 'up' | 'down' | 'left' | 'right', amount });
    success(`Scrolled ${direction} ${amount}px`);
  } else if (direction) {
    await client.scrollTo(direction);
    success(`Scrolled to ${direction}`);
  } else {
    error('Usage: fox-pilot scroll <direction|selector> [amount]');
  }
}
