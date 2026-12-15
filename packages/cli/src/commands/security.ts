/**
 * Security Command
 */

import { getClient } from '../client.ts';
import { output, isOutputJson } from '../output.ts';

export async function security(): Promise<void> {
  const client = await getClient();
  const config = await client.getSecurityConfig();

  if (isOutputJson()) {
    output(config);
    return;
  }

  const domains =
    config.allowedDomains.length === 0
      ? 'all domains'
      : config.allowedDomains.map((list) => list.join(', ')).join(' AND ');
  console.log(`Allowed domains:    ${domains}`);
  console.log(`Content boundaries: ${config.contentBoundaries ? 'on' : 'off'}`);
  console.log(`Policy:             ${Object.entries(config.policy).map(([action, decision]) => `${action}=${decision}`).join(', ')}`);
  console.log(`Confirmation:       denied after ${Math.round(config.confirmationTimeout / 1000)} s`);
}
