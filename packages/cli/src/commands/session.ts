/**
 * Session Command
 */

import { getClient } from '../client.ts';
import { output, success, error, isOutputJson } from '../output.ts';

export async function session(args: string[]): Promise<void> {
  const subcommand = args[0];
  const client = await getClient();

  switch (subcommand) {
    case undefined: {
      const config = await client.getConfig();
      const info = { session: config.session, agentTabId: config.agentTabId };
      if (isOutputJson()) {
        output(info);
      } else {
        console.log(`Session: ${info.session}`);
        console.log(`Agent tab: ${info.agentTabId ?? 'none'}`);
      }
      break;
    }
    case 'release': {
      await client.releaseSession();
      success('Released session');
      break;
    }
    default:
      error('Usage: fox-pilot session [release]');
  }
}
