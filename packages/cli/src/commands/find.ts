/**
 * Semantic Locators Command
 */

import { parseActionOptions } from '../args.ts';
import type { Flags } from '../args.ts';
import { getClient } from '../client.ts';
import { output, error, reportAction } from '../output.ts';

export async function find(args: string[], flags: Flags): Promise<void> {
  const locatorType = args[0];
  const locatorValue = args[1];
  const action = args[2];

  if (!locatorType || !locatorValue) {
    error('Usage: fox-pilot find <role|text|label|placeholder> <value> [action] [--name "..."]');
  }

  const client = await getClient();
  let result: { ref: string; [key: string]: unknown };

  switch (locatorType) {
    case 'role':
      result = await client.findByRole(locatorValue, {
        name: flags.name as string,
        index: flags.index ? Number(flags.index) : 0,
      });
      break;
    case 'text':
      result = await client.findByText(locatorValue, {
        exact: Boolean(flags.exact),
        index: flags.index ? Number(flags.index) : 0,
      });
      break;
    case 'label':
      result = await client.findByLabel(locatorValue, {
        index: flags.index ? Number(flags.index) : 0,
      });
      break;
    case 'placeholder':
      result = await client.findByPlaceholder(locatorValue, {
        index: flags.index ? Number(flags.index) : 0,
      });
      break;
    default:
      error('Locator type must be: role, text, label, or placeholder');
  }

  if (action && result.ref) {
    const actionArgs = args.slice(3);
    let options;
    try {
      options = parseActionOptions(flags);
    } catch (err) {
      error(err instanceof Error ? err.message : 'Invalid options');
    }

    switch (action) {
      case 'click':
        reportAction(`Clicked element ${result.ref}`, await client.click(result.ref, options));
        break;
      case 'fill':
        if (!actionArgs[0]) {
          error('fill requires text argument');
        }
        reportAction(
          `Filled element ${result.ref}`,
          await client.fill(result.ref, actionArgs.join(' '), options),
        );
        break;
      case 'type':
        if (!actionArgs[0]) {
          error('type requires text argument');
        }
        reportAction(
          `Typed into element ${result.ref}`,
          await client.type(result.ref, actionArgs.join(' '), options),
        );
        break;
      default:
        error(`Unknown action: ${action}`);
    }
  } else {
    output(result);
  }
}
