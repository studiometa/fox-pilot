/**
 * Batch Command
 *
 * Run several protocol commands in one round trip. Read the commands as JSON
 * from a file, or from stdin.
 */

import { readFileSync } from 'node:fs';
import type { BatchCommand, BatchOptions, BatchResult } from '@fox-pilot/client';
import type { Flags } from '../args.ts';
import { getClient } from '../client.ts';
import { output, error, isOutputJson } from '../output.ts';

export const BATCH_USAGE =
  'Usage: fox-pilot batch [file] [--stop-on-error]  (reads JSON from stdin when no file is given)';

export interface BatchInput {
  commands: BatchCommand[];
  options: BatchOptions;
}

/**
 * Parse the JSON input of the batch command. Accepted forms:
 * - an array of commands: `[{ "method": "navigate", "params": { "url": "..." } }]`
 * - an object: `{ "commands": [...], "stopOnError": true, "tabId": 12 }`
 */
export function parseBatchInput(text: string): BatchInput {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    throw new Error(`Invalid batch JSON: ${message}`, { cause: err });
  }

  let commands: unknown;
  const options: BatchOptions = {};

  if (Array.isArray(data)) {
    commands = data;
  } else if (data && typeof data === 'object') {
    const input = data as Record<string, unknown>;
    commands = input.commands;
    if (input.stopOnError !== undefined) {
      if (typeof input.stopOnError !== 'boolean') {
        throw new Error('Invalid batch input: "stopOnError" must be a boolean');
      }
      options.stopOnError = input.stopOnError;
    }
    if (input.tabId !== undefined) {
      if (typeof input.tabId !== 'number') {
        throw new Error('Invalid batch input: "tabId" must be a number');
      }
      options.tabId = input.tabId;
    }
  }

  if (!Array.isArray(commands)) {
    throw new Error(
      'Invalid batch input: give an array of commands, or an object with a "commands" array',
    );
  }

  const parsed = commands.map((command: unknown, index): BatchCommand => {
    if (!command || typeof command !== 'object') {
      throw new Error(`Invalid batch command at index ${index}: expected an object`);
    }
    const { method, params } = command as Record<string, unknown>;
    if (typeof method !== 'string' || method === '') {
      throw new Error(
        `Invalid batch command at index ${index}: "method" must be a non-empty string`,
      );
    }
    if (
      params !== undefined &&
      (params === null || typeof params !== 'object' || Array.isArray(params))
    ) {
      throw new Error(`Invalid batch command at index ${index}: "params" must be an object`);
    }
    return params === undefined
      ? { method }
      : { method, params: params as Record<string, unknown> };
  });

  return { commands: parsed, options };
}

/**
 * Format a batch result as one line per command
 */
export function formatBatchResult(result: BatchResult): string {
  const lines = result.results.map((entry) => {
    const label = `[${entry.index}] ${entry.method}`;
    if (entry.skipped) {
      return `- ${label} (skipped)`;
    }
    if (!entry.success) {
      const code = entry.error?.code ? ` (${entry.error.code})` : '';
      return `✗ ${label}: ${entry.error?.message ?? 'Unknown error'}${code}`;
    }
    const value = entry.result === undefined ? '' : ` ${JSON.stringify(entry.result)}`;
    return `✓ ${label}${value}`;
  });
  return lines.join('\n');
}

function readInput(path: string | undefined): string {
  if (!path || path === '-') {
    if (process.stdin.isTTY) {
      error(BATCH_USAGE);
    }
    return readFileSync(0, 'utf-8');
  }
  return readFileSync(path, 'utf-8');
}

export async function batch(args: string[], flags: Flags): Promise<void> {
  const { commands, options } = parseBatchInput(readInput(args[0]));

  if (flags['stop-on-error']) {
    options.stopOnError = true;
  }

  const client = await getClient();
  const result = await client.batch(commands, options);

  output(isOutputJson() ? result : formatBatchResult(result));

  if (!result.success) {
    process.exitCode = 1;
  }
}
