/**
 * Frame Command
 */

import { getClient } from '../client.ts';
import { formatFrames, parseFrameArg } from '../frames.ts';
import { output, success, error, isOutputJson } from '../output.ts';

export async function frame(args: string[]): Promise<void> {
  const target = args[0];
  const client = await getClient();

  if (!target) {
    const result = await client.getFrames();
    if (isOutputJson()) {
      output(result);
    } else {
      console.log(formatFrames(result.frames));
    }
    return;
  }

  const frameId = parseFrameArg(target);
  if (frameId === null) {
    error('Usage: fox-pilot frame [<frameId>|main]');
  }

  const result = await client.selectFrame(frameId);
  if (isOutputJson()) {
    output(result);
  } else {
    success(
      frameId === 0
        ? 'Selected the main frame'
        : `Selected frame ${frameId}${result.url ? ` (${result.url})` : ''}`,
    );
  }
}
