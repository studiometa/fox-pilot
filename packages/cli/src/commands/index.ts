/**
 * CLI Commands Index
 */

import type { Flags } from '../args.ts';

// Navigation
import { open, back, forward, reload } from './navigation.ts';

// Snapshot
import { snapshot } from './snapshot.ts';

// DOM Interaction
import {
  click,
  dblclick,
  type,
  fill,
  press,
  select,
  check,
  uncheck,
  hover,
  scroll,
} from './interaction.ts';

// Get Information
import { get } from './get.ts';

// State Checks
import { is } from './is.ts';

// Screenshot
import { screenshot } from './screenshot.ts';

// Wait
import { wait } from './wait.ts';

// Semantic Locators
import { find } from './find.ts';

// Tab Management
import { tab } from './tab.ts';

// Session
import { session } from './session.ts';

// Containers
import { container } from './container.ts';

// Frames
import { frame } from './frame.ts';

// Console & Errors
import { consoleCommand, errors } from './console.ts';

// JavaScript Evaluation
import { evaluate } from './eval.ts';

// Batch
import { batch } from './batch.ts';

// Agent Integration
import { mcp } from './mcp.ts';
import { skills } from './skills.ts';

// Security
import { security } from './security.ts';

// Installation
import { install, uninstall } from './install.ts';

// Help
import { help, version } from './help.ts';

export type CommandHandler = (args: string[], flags: Flags) => Promise<void>;

export const commands: Record<string, CommandHandler> = {
  // Navigation
  open,
  back,
  forward,
  reload,

  // Snapshot
  snapshot,

  // DOM Interaction
  click,
  dblclick,
  type,
  fill,
  press,
  select,
  check,
  uncheck,
  hover,
  scroll,

  // Get Information
  get,

  // State Checks
  is,

  // Screenshot
  screenshot,

  // Wait
  wait,

  // Semantic Locators
  find,

  // Tab Management
  tab,

  // Session
  session,

  // Containers
  container,

  // Frames
  frame,

  // Console & Errors
  console: consoleCommand,
  errors,

  // JavaScript Evaluation
  eval: evaluate,

  // Batch
  batch,

  // Agent Integration
  mcp,
  skills,

  // Security
  security,

  // Installation
  install,
  uninstall,

  // Help
  help,
  version,
};
