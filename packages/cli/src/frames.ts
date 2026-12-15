/**
 * CLI Frame Helpers
 */

import type { Frame } from '@fox-pilot/client';

const MAIN_FRAME_ALIASES = new Set(['main', 'top']);

/**
 * Format the frames of a tab as an indented tree (children under parents)
 */
export function formatFrames(frames: Frame[]): string {
  const byParent = new Map<number, Frame[]>();
  for (const item of frames) {
    const siblings = byParent.get(item.parentFrameId) ?? [];
    siblings.push(item);
    byParent.set(item.parentFrameId, siblings);
  }

  const ids = new Set(frames.map((f) => f.frameId));
  // Roots: the main frame, and frames whose parent is not in the list
  const roots = frames.filter((f) => f.parentFrameId === -1 || !ids.has(f.parentFrameId));

  const lines: string[] = [];
  const seen = new Set<number>();
  const visit = (item: Frame, depth: number): void => {
    if (seen.has(item.frameId)) {
      return;
    }
    seen.add(item.frameId);
    const marker = item.selected ? '→' : ' ';
    const label = item.frameId === 0 ? ' [main]' : '';
    lines.push(`${marker} ${'  '.repeat(depth)}[${item.frameId}] ${item.url}${label}`);
    for (const child of byParent.get(item.frameId) ?? []) {
      visit(child, depth + 1);
    }
  };
  roots.forEach((root) => visit(root, 0));

  return lines.join('\n');
}

/**
 * Parse a frame argument: a frame ID, or "main"/"top" for the main frame
 */
export function parseFrameArg(value: string): number | null {
  if (MAIN_FRAME_ALIASES.has(value)) {
    return 0;
  }
  return /^\d+$/.test(value) ? Number(value) : null;
}
