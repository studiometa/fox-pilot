/**
 * MCP Tools
 *
 * The Fox Pilot commands, as MCP tools. Each tool calls one method of the
 * client and turns its result into MCP content.
 */

import { z } from 'zod';
import type { CallToolResult, ToolAnnotations } from '@modelcontextprotocol/sdk/types.js';
import type { FoxPilotClient } from '@fox-pilot/client';

// =============================================================================
// Types
// =============================================================================

export interface ToolDefinition<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  inputSchema: Shape;
  annotations: ToolAnnotations;
  run: (client: FoxPilotClient, args: z.infer<z.ZodObject<Shape>>) => Promise<CallToolResult>;
}

/**
 * Define a tool with typed arguments
 */
function defineTool<Shape extends z.ZodRawShape>(tool: ToolDefinition<Shape>): ToolDefinition {
  return tool as unknown as ToolDefinition;
}

// =============================================================================
// Results
// =============================================================================

/**
 * Get the error that a command returned in its result (the content script
 * returns errors as `{ error }`), if any
 */
export function getResultError(result: unknown): string | null {
  if (!result || typeof result !== 'object' || !('error' in result) || !result.error) {
    return null;
  }
  const { error } = result as { error: unknown };
  if (typeof error === 'string') {
    return error;
  }
  if (typeof error === 'object') {
    const { code, message } = error as { code?: string; message?: string };
    return code ? `${message ?? 'Unknown error'} (${code})` : (message ?? 'Unknown error');
  }
  return String(error);
}

export function errorResult(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}

export function textResult(text: string): CallToolResult {
  return { content: [{ type: 'text', text }] };
}

/**
 * Return a command result as JSON text, or as an error when the result holds one
 */
export function jsonResult(result: unknown): CallToolResult {
  const error = getResultError(result);
  if (error) {
    return errorResult(error);
  }
  return textResult(JSON.stringify(result ?? null, null, 2));
}

// =============================================================================
// Shared Schemas
// =============================================================================

const tabIdSchema = z
  .number()
  .int()
  .optional()
  .describe(
    'ID of the tab to act on. Default: the agent tab (Fox Pilot opens it when necessary). Get IDs with browser_tabs.',
  );

const selectorSchema = z
  .string()
  .min(1)
  .describe('Element ref from browser_snapshot (for example "@e3", recommended) or a CSS selector');

const READ_ONLY: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: true,
};
// Actions on a page can have effects (submit a form, delete an item)
const ACTION: ToolAnnotations = { readOnlyHint: false, openWorldHint: true };

// =============================================================================
// Tools
// =============================================================================

export const tools: ToolDefinition[] = [
  // Navigation
  defineTool({
    name: 'browser_navigate',
    title: 'Navigate',
    description:
      'Open a URL in the agent tab (or in the tab given with tabId). The agent tab is separate from the tabs of the user.',
    inputSchema: {
      url: z
        .string()
        .min(1)
        .describe('URL to open. "https://" is added when there is no protocol.'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, { url, tabId }) => {
      const fullUrl = /^([a-z][a-z0-9+.-]*:\/\/|about:|data:)/i.test(url) ? url : `https://${url}`;
      return jsonResult(await client.navigate(fullUrl, { tabId }));
    },
  }),
  defineTool({
    name: 'browser_navigate_back',
    title: 'Go back',
    description: 'Go back in the history of the tab.',
    inputSchema: { tabId: tabIdSchema },
    annotations: ACTION,
    run: async (client, { tabId }) => jsonResult(await client.back({ tabId })),
  }),
  defineTool({
    name: 'browser_navigate_forward',
    title: 'Go forward',
    description: 'Go forward in the history of the tab.',
    inputSchema: { tabId: tabIdSchema },
    annotations: ACTION,
    run: async (client, { tabId }) => jsonResult(await client.forward({ tabId })),
  }),
  defineTool({
    name: 'browser_reload',
    title: 'Reload',
    description: 'Reload the page.',
    inputSchema: { tabId: tabIdSchema },
    annotations: ACTION,
    run: async (client, { tabId }) => jsonResult(await client.reload({ tabId })),
  }),

  // Snapshot
  defineTool({
    name: 'browser_snapshot',
    title: 'Accessibility snapshot',
    description:
      'Get the accessibility tree of the page, with a ref (@e1, @e2, ...) for each element. Use the refs as selectors in the other tools. ' +
      'Take a new snapshot after the page changes: refs are valid only for the last snapshot.',
    inputSchema: {
      interactive: z.boolean().optional().describe('Show only interactive elements (recommended)'),
      compact: z.boolean().optional().describe('Remove empty structural elements'),
      depth: z.number().int().positive().optional().describe('Maximum tree depth'),
      scope: z.string().optional().describe('CSS selector of the part of the page to snapshot'),
      tabId: tabIdSchema,
    },
    annotations: READ_ONLY,
    run: async (client, args) => {
      const result = await client.snapshot(args);
      const error = getResultError(result);
      if (error) {
        return errorResult(error);
      }
      return textResult(result.text || JSON.stringify(result.tree, null, 2));
    },
  }),

  // Interaction
  defineTool({
    name: 'browser_click',
    title: 'Click',
    description: 'Click an element.',
    inputSchema: { selector: selectorSchema, tabId: tabIdSchema },
    annotations: ACTION,
    run: async (client, { selector, tabId }) => jsonResult(await client.click(selector, { tabId })),
  }),
  defineTool({
    name: 'browser_fill',
    title: 'Fill',
    description: 'Clear an input or textarea, then type a text into it.',
    inputSchema: {
      selector: selectorSchema,
      text: z.string().describe('Text to put in the field'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, { selector, text, tabId }) =>
      jsonResult(await client.fill(selector, text, { tabId })),
  }),
  defineTool({
    name: 'browser_type',
    title: 'Type',
    description: 'Type a text into an element, after its current value.',
    inputSchema: {
      selector: selectorSchema,
      text: z.string().describe('Text to type'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, { selector, text, tabId }) =>
      jsonResult(await client.type(selector, text, { tabId })),
  }),
  defineTool({
    name: 'browser_press_key',
    title: 'Press key',
    description:
      'Press a key or a key combination, for example "Enter", "Tab", "Escape" or "Control+a".',
    inputSchema: {
      key: z.string().min(1).describe('Key name, with optional modifiers ("Control+a")'),
      selector: selectorSchema
        .optional()
        .describe('Element to focus first. Default: the focused element.'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, { key, selector, tabId }) =>
      jsonResult(await client.press(key, selector ?? null, { tabId })),
  }),
  defineTool({
    name: 'browser_select_option',
    title: 'Select option',
    description: 'Select an option of a <select> element, by value or by visible text.',
    inputSchema: {
      selector: selectorSchema,
      value: z.string().describe('Option value or text'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, { selector, value, tabId }) =>
      jsonResult(await client.select(selector, value, { tabId })),
  }),
  defineTool({
    name: 'browser_set_checked',
    title: 'Check or uncheck',
    description: 'Check or uncheck a checkbox or a radio button.',
    inputSchema: {
      selector: selectorSchema,
      checked: z.boolean().default(true).describe('true to check (default), false to uncheck'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, { selector, checked, tabId }) =>
      jsonResult(
        checked
          ? await client.check(selector, { tabId })
          : await client.uncheck(selector, { tabId }),
      ),
  }),
  defineTool({
    name: 'browser_hover',
    title: 'Hover',
    description: 'Move the pointer over an element.',
    inputSchema: { selector: selectorSchema, tabId: tabIdSchema },
    annotations: ACTION,
    run: async (client, { selector, tabId }) => jsonResult(await client.hover(selector, { tabId })),
  }),
  defineTool({
    name: 'browser_scroll',
    title: 'Scroll',
    description: 'Scroll the page in a direction, or scroll an element into view.',
    inputSchema: {
      direction: z.enum(['up', 'down', 'left', 'right']).optional().describe('Direction to scroll'),
      amount: z.number().int().positive().optional().describe('Distance in pixels (default: 100)'),
      selector: selectorSchema
        .optional()
        .describe('Element to scroll into view (instead of a direction)'),
      tabId: tabIdSchema,
    },
    annotations: ACTION,
    run: async (client, args) => {
      if (!args.direction && !args.selector) {
        return errorResult('Give a direction or a selector');
      }
      return jsonResult(await client.scroll(args));
    },
  }),

  // Data extraction
  defineTool({
    name: 'browser_get_text',
    title: 'Get text',
    description: 'Get the text content of an element, or of the page when there is no selector.',
    inputSchema: { selector: selectorSchema.optional(), tabId: tabIdSchema },
    annotations: READ_ONLY,
    run: async (client, { selector, tabId }) => {
      const result = await client.getText(selector, { tabId });
      const error = getResultError(result);
      return error ? errorResult(error) : textResult(result.text ?? '');
    },
  }),
  defineTool({
    name: 'browser_get_html',
    title: 'Get HTML',
    description:
      'Get the HTML of an element, or of the page when there is no selector. Prefer browser_snapshot or browser_get_text: HTML is long.',
    inputSchema: { selector: selectorSchema.optional(), tabId: tabIdSchema },
    annotations: READ_ONLY,
    run: async (client, { selector, tabId }) => {
      const result = await client.getHTML(selector, { tabId });
      const error = getResultError(result);
      return error ? errorResult(error) : textResult(result.html ?? '');
    },
  }),
  defineTool({
    name: 'browser_get_value',
    title: 'Get value',
    description: 'Get the value of an input, select or textarea.',
    inputSchema: { selector: selectorSchema, tabId: tabIdSchema },
    annotations: READ_ONLY,
    run: async (client, { selector, tabId }) =>
      jsonResult(await client.getValue(selector, { tabId })),
  }),
  defineTool({
    name: 'browser_get_attribute',
    title: 'Get attribute',
    description: 'Get the value of an attribute of an element (for example "href").',
    inputSchema: {
      selector: selectorSchema,
      attribute: z.string().min(1).describe('Attribute name'),
      tabId: tabIdSchema,
    },
    annotations: READ_ONLY,
    run: async (client, { selector, attribute, tabId }) =>
      jsonResult(await client.getAttribute(selector, attribute, { tabId })),
  }),
  defineTool({
    name: 'browser_page_info',
    title: 'Page info',
    description: 'Get the URL and the title of the page.',
    inputSchema: { tabId: tabIdSchema },
    annotations: READ_ONLY,
    run: async (client, { tabId }) => {
      const [{ url }, { title }] = await Promise.all([
        client.getUrl({ tabId }),
        client.getTitle({ tabId }),
      ]);
      return jsonResult({ url, title });
    },
  }),
  defineTool({
    name: 'browser_query',
    title: 'Query elements',
    description:
      'Count the elements that match a CSS selector, and get a short description of each.',
    inputSchema: { selector: z.string().min(1).describe('CSS selector'), tabId: tabIdSchema },
    annotations: READ_ONLY,
    run: async (client, { selector, tabId }) => jsonResult(await client.query(selector, { tabId })),
  }),
  defineTool({
    name: 'browser_element_state',
    title: 'Element state',
    description: 'Check if an element is visible, enabled or checked.',
    inputSchema: {
      selector: selectorSchema,
      state: z.enum(['visible', 'enabled', 'checked']).describe('State to check'),
      tabId: tabIdSchema,
    },
    annotations: READ_ONLY,
    run: async (client, { selector, state, tabId }) => {
      switch (state) {
        case 'visible':
          return jsonResult(await client.isVisible(selector, { tabId }));
        case 'enabled':
          return jsonResult(await client.isEnabled(selector, { tabId }));
        default:
          return jsonResult(await client.isChecked(selector, { tabId }));
      }
    },
  }),
  defineTool({
    name: 'browser_find',
    title: 'Find element',
    description:
      'Find an element by ARIA role, text, label or placeholder, and get its ref. Use the ref as a selector in the other tools.',
    inputSchema: {
      by: z.enum(['role', 'text', 'label', 'placeholder']).describe('How to find the element'),
      value: z
        .string()
        .min(1)
        .describe('Role (for example "button"), text, label or placeholder to find'),
      name: z.string().optional().describe('Accessible name (only with by: "role")'),
      exact: z.boolean().optional().describe('Match the text exactly (only with by: "text")'),
      index: z
        .number()
        .int()
        .min(0)
        .optional()
        .describe('Index of the match to use when there are several (default: 0)'),
      tabId: tabIdSchema,
    },
    annotations: READ_ONLY,
    run: async (client, { by, value, name, exact, index, tabId }) => {
      switch (by) {
        case 'role':
          return jsonResult(await client.findByRole(value, { name, index, tabId }));
        case 'text':
          return jsonResult(await client.findByText(value, { exact, index, tabId }));
        case 'label':
          return jsonResult(await client.findByLabel(value, { index, tabId }));
        default:
          return jsonResult(await client.findByPlaceholder(value, { index, tabId }));
      }
    },
  }),
  defineTool({
    name: 'browser_screenshot',
    title: 'Screenshot',
    description:
      'Take a PNG screenshot of the tab. Fox Pilot can capture the agent tab when the user does not see it.',
    inputSchema: { tabId: tabIdSchema },
    annotations: READ_ONLY,
    run: async (client, { tabId }) => {
      const result = await client.screenshot({ tabId });
      const error = getResultError(result);
      if (error) {
        return errorResult(error);
      }
      if (!result.dataUrl) {
        return errorResult('Failed to capture screenshot');
      }
      const match = /^data:(image\/\w+);base64,(.*)$/s.exec(result.dataUrl);
      if (!match) {
        return errorResult('Unexpected screenshot format');
      }
      return {
        content: [{ type: 'image', mimeType: match[1] ?? 'image/png', data: match[2] ?? '' }],
      };
    },
  }),

  // JavaScript
  defineTool({
    name: 'browser_evaluate',
    title: 'Run JavaScript',
    description:
      'Run JavaScript in the page and get the result. The code is the body of an async function: use "return" to send back a value (for example "return document.title").',
    inputSchema: { code: z.string().min(1).describe('JavaScript code'), tabId: tabIdSchema },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    run: async (client, { code, tabId }) => jsonResult(await client.evaluate(code, { tabId })),
  }),

  // Waiting
  defineTool({
    name: 'browser_wait_for',
    title: 'Wait',
    description:
      'Wait until an element is in the page, until a text is in the page, or for a duration. Give one of selector, text or ms.',
    inputSchema: {
      selector: selectorSchema
        .optional()
        .describe('CSS selector or ref of the element to wait for'),
      text: z.string().optional().describe('Text to wait for'),
      ms: z
        .number()
        .int()
        .min(0)
        .max(25000)
        .optional()
        .describe('Duration to wait, in milliseconds'),
      timeout: z
        .number()
        .int()
        .positive()
        .max(25000)
        .optional()
        .describe('Maximum wait for selector or text, in milliseconds (default: 25000)'),
      tabId: tabIdSchema,
    },
    annotations: READ_ONLY,
    run: async (client, { selector, text, ms, timeout = 25000, tabId }) => {
      const given = [selector, text, ms].filter((value) => value !== undefined).length;
      if (given !== 1) {
        return errorResult('Give exactly one of selector, text or ms');
      }
      if (selector !== undefined) {
        return jsonResult(await client.waitForSelector(selector, timeout, { tabId }));
      }
      if (text !== undefined) {
        return jsonResult(await client.waitForText(text, timeout, { tabId }));
      }
      return jsonResult(await client.wait(ms ?? 0));
    },
  }),

  // Tabs
  defineTool({
    name: 'browser_tabs',
    title: 'List tabs',
    description:
      'List the open tabs. The agent tab has "agent": true. Also returns the tab mode and the agent tab ID.',
    inputSchema: {},
    annotations: READ_ONLY,
    run: async (client) => {
      const [tabs, config] = await Promise.all([client.getTabs(), client.getConfig()]);
      return jsonResult({ tabs, config });
    },
  }),
  defineTool({
    name: 'browser_tab_new',
    title: 'New tab',
    description:
      'Open a new tab for the agent and make it the agent tab. The tab does not become active in the window of the user.',
    inputSchema: { url: z.string().optional().describe('URL to open (default: about:blank)') },
    annotations: ACTION,
    run: async (client, { url }) => jsonResult(await client.newTab(url)),
  }),
  defineTool({
    name: 'browser_tab_select',
    title: 'Select tab',
    description: 'Make an existing tab the agent tab. The view of the user does not change.',
    inputSchema: { tabId: z.number().int().describe('ID of the tab (from browser_tabs)') },
    annotations: ACTION,
    run: async (client, { tabId }) => jsonResult(await client.switchTab(tabId)),
  }),
  defineTool({
    name: 'browser_tab_close',
    title: 'Close tab',
    description: 'Close a tab. Default: the agent tab.',
    inputSchema: {
      tabId: z
        .number()
        .int()
        .optional()
        .describe('ID of the tab to close (default: the agent tab)'),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    run: async (client, { tabId }) => jsonResult(await client.closeTab(tabId)),
  }),

  // Batch
  defineTool({
    name: 'browser_batch',
    title: 'Run commands in batch',
    description:
      'Run several Fox Pilot commands in sequence, in one round trip. Each command is a client method name with its params, ' +
      'for example {"method": "fill", "params": {"selector": "@e3", "text": "hello"}}. ' +
      'Methods: navigate, back, forward, reload, snapshot, click, fill, type, press, select, check, uncheck, hover, scroll, ' +
      'getText, getHTML, getValue, getAttribute, getUrl, getTitle, query, isVisible, isEnabled, isChecked, ' +
      'findByRole, findByText, findByLabel, findByPlaceholder, evaluate, waitForSelector, waitForText, wait. ' +
      'The whole batch must end within 30 seconds.',
    inputSchema: {
      commands: z
        .array(
          z.object({
            method: z.string().min(1).describe('Client method name'),
            params: z.record(z.string(), z.unknown()).optional().describe('Method params'),
          }),
        )
        .min(1)
        .describe('Commands to run in sequence'),
      stopOnError: z
        .boolean()
        .optional()
        .describe('Skip the commands after the first failure (default: false)'),
      tabId: tabIdSchema,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    run: async (client, { commands, stopOnError, tabId }) => {
      const result = await client.batch(commands, { stopOnError, tabId });
      return { ...textResult(JSON.stringify(result, null, 2)), isError: !result.success };
    },
  }),
];
