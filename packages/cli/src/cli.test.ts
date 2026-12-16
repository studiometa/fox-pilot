import { describe, it, expect, vi } from 'vitest';
import {
  applySecurityFlags,
  getBuiltinCommand,
  parseActionOptions,
  parseArgs,
  parseGlobalOptions,
  parseLoadState,
  parseNavigationOptions,
  parseSelectorState,
  parseTimeout,
} from './args.ts';
import { formatFrames, parseFrameArg } from './frames.ts';
import { configureClient, formatConnectionError, getClientOptions } from './client.ts';
import { formatConsoleMessages, formatPageErrors, parseLevels } from './console.ts';
import { formatError, reportAction, setOutputJson } from './output.ts';
import {
  DEFAULT_CLI_SESSION,
  DEFAULT_MCP_SESSION,
  getDefaultSessionName,
  resolveSessionName,
} from './session.ts';

describe('parseArgs', () => {
  describe('positional arguments', () => {
    it('should parse single positional argument', () => {
      const result = parseArgs(['open']);
      expect(result.args).toEqual(['open']);
      expect(result.flags).toEqual({});
    });

    it('should parse multiple positional arguments', () => {
      const result = parseArgs(['get', 'text', '#selector']);
      expect(result.args).toEqual(['get', 'text', '#selector']);
      expect(result.flags).toEqual({});
    });

    it('should handle empty input', () => {
      const result = parseArgs([]);
      expect(result.args).toEqual([]);
      expect(result.flags).toEqual({});
    });
  });

  describe('long flags (--flag)', () => {
    it('should parse boolean long flag', () => {
      const result = parseArgs(['snapshot', '--interactive']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({ interactive: true });
    });

    it('should parse long flag with value', () => {
      const result = parseArgs(['snapshot', '--depth', '3']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({ depth: '3' });
    });

    it('should parse multiple long flags', () => {
      const result = parseArgs(['snapshot', '--interactive', '--compact', '--depth', '5']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({ interactive: true, compact: true, depth: '5' });
    });
  });

  describe('short flags (-f)', () => {
    it('should parse boolean short flag and expand to long name', () => {
      const result = parseArgs(['snapshot', '-i']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({ interactive: true });
    });

    it('should parse short flag with value and expand to long name', () => {
      const result = parseArgs(['snapshot', '-d', '3']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({ depth: '3' });
    });

    it('should parse multiple short flags and expand to long names', () => {
      const result = parseArgs(['snapshot', '-i', '-c', '-d', '5']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({ interactive: true, compact: true, depth: '5' });
    });
  });

  describe('mixed arguments', () => {
    it('should handle args and flags mixed', () => {
      const result = parseArgs(['open', 'https://example.com', '--json']);
      expect(result.args).toEqual(['open', 'https://example.com']);
      expect(result.flags).toEqual({ json: true });
    });

    it('should handle complex CLI invocation', () => {
      const result = parseArgs([
        'find',
        'role',
        'button',
        'click',
        '--name',
        'Submit',
        '--index',
        '0',
      ]);
      expect(result.args).toEqual(['find', 'role', 'button', 'click']);
      expect(result.flags).toEqual({ name: 'Submit', index: '0' });
    });

    it('should handle short and long flags together', () => {
      const result = parseArgs(['snapshot', '-i', '--compact', '-d', '3', '--scope', '#main']);
      expect(result.args).toEqual(['snapshot']);
      expect(result.flags).toEqual({
        interactive: true,
        compact: true,
        depth: '3',
        scope: '#main',
      });
    });
  });

  describe('edge cases', () => {
    it('should treat -- as end of flags marker', () => {
      const result = parseArgs(['fill', '#input', '--', 'text']);
      // Native parseArgs correctly treats -- as end of flags
      // Everything after -- becomes positional arguments
      expect(result.args).toEqual(['fill', '#input', 'text']);
      expect(result.flags).toEqual({});
    });

    it('should handle URL-like arguments', () => {
      const result = parseArgs(['open', 'https://example.com/path?query=1']);
      expect(result.args).toEqual(['open', 'https://example.com/path?query=1']);
      expect(result.flags).toEqual({});
    });

    it('should handle selector arguments with special characters', () => {
      const result = parseArgs(['click', '[data-testid="submit-btn"]']);
      expect(result.args).toEqual(['click', '[data-testid="submit-btn"]']);
      expect(result.flags).toEqual({});
    });

    it('should handle ref selectors', () => {
      const result = parseArgs(['click', '@e42']);
      expect(result.args).toEqual(['click', '@e42']);
      expect(result.flags).toEqual({});
    });
  });
});

describe('getBuiltinCommand', () => {
  it('runs the version command for --version and -v', () => {
    expect(getBuiltinCommand(undefined, parseArgs(['--version']).flags)).toBe('version');
    expect(getBuiltinCommand(undefined, parseArgs(['-v']).flags)).toBe('version');
    expect(getBuiltinCommand('version', {})).toBe('version');
  });

  it('runs the help command for help, --help, -h or no command', () => {
    expect(getBuiltinCommand(undefined, {})).toBe('help');
    expect(getBuiltinCommand('help', {})).toBe('help');
    expect(getBuiltinCommand(undefined, parseArgs(['--help']).flags)).toBe('help');
    expect(getBuiltinCommand('open', parseArgs(['-h']).flags)).toBe('help');
  });

  it('runs no built-in command for a browser command', () => {
    expect(getBuiltinCommand('open', {})).toBeUndefined();
  });
});

describe('parseGlobalOptions', () => {
  it('should return no options without global flags', () => {
    const { flags } = parseArgs(['open', 'example.com']);
    expect(parseGlobalOptions(flags)).toEqual({});
  });

  it('should parse --endpoint and --token', () => {
    const { args, flags } = parseArgs([
      'get',
      'title',
      '--endpoint',
      'ws://my-laptop.example-tailnet.ts.net:9222',
      '--token',
      'secret',
    ]);
    expect(args).toEqual(['get', 'title']);
    expect(parseGlobalOptions(flags)).toEqual({
      url: 'ws://my-laptop.example-tailnet.ts.net:9222',
      token: 'secret',
    });
  });

  it('should keep --url for the URL pattern of wait', () => {
    const { flags } = parseArgs([
      'wait',
      '--url',
      '**/dashboard',
      '--endpoint=ws://100.64.0.1:9222',
    ]);
    expect(flags.url).toBe('**/dashboard');
    expect(parseGlobalOptions(flags)).toEqual({ url: 'ws://100.64.0.1:9222' });
  });

  it('should reject an --endpoint that is not a WebSocket URL', () => {
    const { flags } = parseArgs(['get', 'title', '--endpoint', 'http://my-laptop:9222']);
    expect(() => parseGlobalOptions(flags)).toThrow('Invalid --endpoint: http://my-laptop:9222');
  });

  it('should give --endpoint and --token to the client and the MCP server', () => {
    const { flags } = parseArgs(['mcp', '--endpoint', 'ws://100.64.0.1:9222', '--token', 'secret']);
    configureClient({ ...parseGlobalOptions(flags), session: 'mcp' });
    expect(getClientOptions()).toEqual({
      url: 'ws://100.64.0.1:9222',
      token: 'secret',
      session: 'mcp',
    });
    configureClient({});
  });

  it('should reject --token without a value', () => {
    const { flags } = parseArgs(['get', 'title', '--token']);
    expect(() => parseGlobalOptions(flags)).toThrow('Missing value for --token');
  });

  it('should parse --tab-mode window', () => {
    const { args, flags } = parseArgs(['open', 'example.com', '--tab-mode', 'window']);
    expect(args).toEqual(['open', 'example.com']);
    expect(parseGlobalOptions(flags)).toEqual({ tabMode: 'window' });
  });

  it('should parse --tab-mode=group', () => {
    const { flags } = parseArgs(['--tab-mode=group', 'snapshot', '-i']);
    expect(parseGlobalOptions(flags)).toEqual({ tabMode: 'group' });
  });

  it('should reject an invalid --tab-mode', () => {
    const { flags } = parseArgs(['open', 'example.com', '--tab-mode', 'popup']);
    expect(() => parseGlobalOptions(flags)).toThrow('Invalid --tab-mode: popup');
  });

  it('should reject --tab-mode without a value', () => {
    const { flags } = parseArgs(['open', '--tab-mode']);
    expect(() => parseGlobalOptions(flags)).toThrow('Invalid --tab-mode');
  });

  it('should parse --tab-id as a number', () => {
    const { args, flags } = parseArgs(['get', 'title', '--tab-id', '42']);
    expect(args).toEqual(['get', 'title']);
    expect(parseGlobalOptions(flags)).toEqual({ tabId: 42 });
  });

  it('should reject a --tab-id that is not a number', () => {
    const { flags } = parseArgs(['get', 'title', '--tab-id', 'abc']);
    expect(() => parseGlobalOptions(flags)).toThrow('Invalid --tab-id: abc');
  });

  it('should parse --frame as a number', () => {
    const { args, flags } = parseArgs(['click', '@e1', '--frame', '5']);
    expect(args).toEqual(['click', '@e1']);
    expect(parseGlobalOptions(flags)).toEqual({ frameId: 5 });
  });

  it('should reject a --frame that is not a number', () => {
    const { flags } = parseArgs(['click', '@e1', '--frame', 'main']);
    expect(() => parseGlobalOptions(flags)).toThrow('Invalid --frame: main');
  });

  it('should parse --tab-mode and --tab-id together', () => {
    const { flags } = parseArgs(['click', '@e1', '--tab-mode', 'group', '--tab-id', '7']);
    expect(parseGlobalOptions(flags)).toEqual({ tabMode: 'group', tabId: 7 });
  });

  it('should parse --container', () => {
    const { args, flags } = parseArgs(['open', 'example.com', '--container', 'Fox Pilot']);
    expect(args).toEqual(['open', 'example.com']);
    expect(parseGlobalOptions(flags)).toEqual({ container: 'Fox Pilot' });
  });

  it('should accept "default" and cookie store IDs for --container', () => {
    expect(parseGlobalOptions({ container: 'default' })).toEqual({ container: 'default' });
    expect(parseGlobalOptions({ container: ' firefox-container-1 ' })).toEqual({
      container: 'firefox-container-1',
    });
  });

  it('should reject --container without a value', () => {
    expect(() => parseGlobalOptions({ container: '' })).toThrow('Missing value for --container');
    expect(() => parseGlobalOptions({ container: true })).toThrow('Missing value for --container');
  });

  it('should accept a temporary container', () => {
    const { flags } = parseArgs(['open', 'example.com', '--container', 'temporary']);
    expect(parseGlobalOptions(flags)).toEqual({ container: 'temporary' });
  });

  it('should parse --container with the tab options', () => {
    const { flags } = parseArgs([
      'open',
      'example.com',
      '--tab-mode',
      'group',
      '--container',
      'Work',
    ]);
    expect(parseGlobalOptions(flags)).toEqual({ tabMode: 'group', container: 'Work' });
  });
});

describe('parseActionOptions', () => {
  it('should return no options without flags', () => {
    const { flags } = parseArgs(['click', '@e1']);
    expect(parseActionOptions(flags)).toEqual({});
  });

  it('should parse --force and --timeout', () => {
    const { args, flags } = parseArgs(['click', '@e1', '--force', '--timeout', '500']);
    expect(args).toEqual(['click', '@e1']);
    expect(parseActionOptions(flags)).toEqual({ force: true, timeout: 500 });
  });

  it('should reject a --timeout that is not a number', () => {
    const { flags } = parseArgs(['click', '@e1', '--timeout', 'soon']);
    expect(() => parseActionOptions(flags)).toThrow('Invalid --timeout: soon');
  });

  it('should parse --observe', () => {
    expect(parseActionOptions(parseArgs(['click', '@e1', '--observe']).flags)).toEqual({
      observe: true,
    });
  });

  it('should use -i and -c for the --observe snapshot', () => {
    const { flags } = parseArgs(['click', '@e1', '--observe', '-i']);
    expect(parseActionOptions(flags)).toEqual({ observe: { interactive: true, compact: false } });
  });

  it('should parse --delta for snapshot', () => {
    expect(parseArgs(['snapshot', '-i', '--delta']).flags).toEqual({
      interactive: true,
      delta: true,
    });
  });
});

describe('wait and navigation options', () => {
  it('should parse --timeout', () => {
    expect(parseTimeout(parseArgs(['wait', '#a', '--timeout', '5000']).flags)).toBe(5000);
    expect(parseTimeout(parseArgs(['wait', '#a']).flags)).toBeUndefined();
  });

  it('should parse --wait-until and --timeout for navigation', () => {
    const { args, flags } = parseArgs([
      'open',
      'example.com',
      '--wait-until',
      'domcontentloaded',
      '--timeout',
      '10000',
    ]);
    expect(args).toEqual(['open', 'example.com']);
    expect(parseNavigationOptions(flags)).toEqual({
      waitUntil: 'domcontentloaded',
      timeout: 10000,
    });
  });

  it('should reject an invalid --wait-until', () => {
    const { flags } = parseArgs(['open', 'example.com', '--wait-until', 'idle']);
    expect(() => parseNavigationOptions(flags)).toThrow(
      'Invalid --wait-until: idle. Use one of: load, domcontentloaded, commit, none',
    );
  });

  it('should parse --load with and without a state', () => {
    expect(parseLoadState(parseArgs(['wait', '--load', 'networkidle']).flags)).toBe('networkidle');
    expect(parseLoadState(parseArgs(['wait', '--load']).flags)).toBe('load');
    expect(parseLoadState(parseArgs(['wait', '#a']).flags)).toBeUndefined();
    expect(() => parseLoadState(parseArgs(['wait', '--load', 'idle']).flags)).toThrow(
      'Invalid --load: idle',
    );
  });

  it('should parse --state', () => {
    const { args, flags } = parseArgs(['wait', '.spinner', '--state', 'hidden']);
    expect(args).toEqual(['wait', '.spinner']);
    expect(parseSelectorState(flags)).toBe('hidden');
    expect(() => parseSelectorState(parseArgs(['wait', '#a', '--state', 'gone']).flags)).toThrow(
      'Invalid --state: gone',
    );
  });

  it('should parse --fn', () => {
    const { flags } = parseArgs(['wait', '--fn', 'window.ready === true']);
    expect(flags.fn).toBe('window.ready === true');
  });
});

describe('frame command', () => {
  it('should parse a frame ID or main/top', () => {
    expect(parseFrameArg('12')).toBe(12);
    expect(parseFrameArg('0')).toBe(0);
    expect(parseFrameArg('main')).toBe(0);
    expect(parseFrameArg('top')).toBe(0);
    expect(parseFrameArg('abc')).toBeNull();
    expect(parseFrameArg('-1')).toBeNull();
  });

  it('should format frames as a tree and mark the selected frame', () => {
    const text = formatFrames([
      { frameId: 0, parentFrameId: -1, url: 'https://example.com/', selected: false },
      { frameId: 7, parentFrameId: 0, url: 'https://widget.example/', selected: true },
      { frameId: 9, parentFrameId: 7, url: 'about:blank', selected: false },
      { frameId: 8, parentFrameId: 0, url: 'https://ads.example/', selected: false },
    ]);
    expect(text).toBe(
      [
        '  [0] https://example.com/ [main]',
        '→   [7] https://widget.example/',
        '      [9] about:blank',
        '    [8] https://ads.example/',
      ].join('\n'),
    );
  });

  it('should show frames whose parent is not listed', () => {
    const text = formatFrames([
      { frameId: 4, parentFrameId: 2, url: 'https://orphan.example/', selected: false },
    ]);
    expect(text).toBe('  [4] https://orphan.example/');
  });
});

describe('console command', () => {
  it('should parse --level and --clear', () => {
    const { args, flags } = parseArgs(['console', '--level', 'warn,error', '--clear']);
    expect(args).toEqual(['console']);
    expect(flags).toEqual({ level: 'warn,error', clear: true });
    expect(parseLevels(flags.level)).toEqual(['warn', 'error']);
  });

  it('should return no levels without --level', () => {
    expect(parseLevels()).toBeUndefined();
  });

  it('should reject an invalid level', () => {
    expect(() => parseLevels('warn,verbose')).toThrow('Invalid --level: verbose');
    expect(() => parseLevels(true)).toThrow('Invalid --level');
  });

  it('should format console messages', () => {
    const text = formatConsoleMessages([
      { level: 'log', text: 'hello', url: 'https://example.com/', frameId: 0, timestamp: 1 },
      { level: 'error', text: 'failed', url: 'https://widget.example/', frameId: 7, timestamp: 2 },
    ]);
    expect(text).toBe('[log] hello\n[error] (frame 7) failed');
  });

  it('should format page errors with location and stack', () => {
    const text = formatPageErrors([
      {
        type: 'uncaught',
        message: 'TypeError: x is undefined',
        source: 'https://example.com/app.js',
        line: 3,
        column: 7,
        stack: 'run@https://example.com/app.js:3:7\n',
        url: 'https://example.com/',
        frameId: 0,
        timestamp: 1,
      },
      {
        type: 'unhandledrejection',
        message: 'Unhandled promise rejection: nope',
        url: 'https://example.com/',
        frameId: 0,
        timestamp: 2,
      },
    ]);
    expect(text).toBe(
      [
        '✗ TypeError: x is undefined (https://example.com/app.js:3:7)',
        '    run@https://example.com/app.js:3:7',
        '✗ Unhandled promise rejection: nope',
      ].join('\n'),
    );
  });
});

describe('security flags', () => {
  it('should parse the security flags', () => {
    const result = parseArgs([
      'open',
      'example.com',
      '--allowed-domains',
      'example.com,example.org',
      '--content-boundaries',
      '--policy',
      'evaluate=deny',
    ]);
    expect(result.args).toEqual(['open', 'example.com']);
    expect(result.flags).toEqual({
      'allowed-domains': 'example.com,example.org',
      'content-boundaries': true,
      policy: 'evaluate=deny',
    });
  });

  it('should copy the security flags to the client environment variables', () => {
    const env: Record<string, string | undefined> = { FOX_PILOT_POLICY: 'upload=confirm' };
    applySecurityFlags(
      {
        'allowed-domains': 'example.com',
        'content-boundaries': true,
        policy: 'evaluate=deny',
        json: true,
      },
      env,
    );
    expect(env).toEqual({
      FOX_PILOT_ALLOWED_DOMAINS: 'example.com',
      FOX_PILOT_CONTENT_BOUNDARIES: '1',
      FOX_PILOT_POLICY: 'evaluate=deny',
    });
  });

  it('should keep the environment variables without flags', () => {
    const env: Record<string, string | undefined> = { FOX_PILOT_ALLOWED_DOMAINS: 'example.com' };
    applySecurityFlags({ json: true }, env);
    expect(env).toEqual({ FOX_PILOT_ALLOWED_DOMAINS: 'example.com' });
  });
});

describe('CLI commands', () => {
  describe('error formatting', () => {
    it('should prefix the message with the error code', () => {
      const err = Object.assign(new Error('Element button is covered by div.overlay'), {
        code: 'ELEMENT_COVERED',
      });
      expect(formatError(err)).toBe('ELEMENT_COVERED: Element button is covered by div.overlay');
    });

    it('should keep the message of an error without code', () => {
      expect(formatError(new Error('Request timeout: click'))).toBe('Request timeout: click');
    });

    it('should handle values that are not errors', () => {
      expect(formatError('oops')).toBe('Unknown error');
    });
  });

  describe('action report', () => {
    it('should print the success message and the observed changes', () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => null);
      try {
        reportAction('Clicked @e4', { observed: { text: '+ dialog "Cart" [ref=@e12]' } });
        expect(log.mock.calls).toEqual([['✓ Clicked @e4'], ['+ dialog "Cart" [ref=@e12]']]);
      } finally {
        log.mockRestore();
      }
    });

    it('should print the result as JSON with --json and --observe', () => {
      const log = vi.spyOn(console, 'log').mockImplementation(() => null);
      setOutputJson(true);
      try {
        const result = { success: true, observed: { text: '(no changes)' } };
        reportAction('Clicked @e4', result);
        expect(log.mock.calls).toEqual([[JSON.stringify(result, null, 2)]]);
      } finally {
        setOutputJson(false);
        log.mockRestore();
      }
    });
  });

  describe('output formatting', () => {
    it('should format success messages correctly', () => {
      // Test the success message format
      const message = 'Navigated to https://example.com';
      expect(`✓ ${message}`).toBe('✓ Navigated to https://example.com');
    });

    it('should format error messages correctly', () => {
      const message = 'Failed to connect';
      expect(`✗ ${message}`).toBe('✗ Failed to connect');
    });
  });

  describe('URL normalization', () => {
    it('should add https:// to URLs without protocol', () => {
      const url = 'example.com';
      const fullUrl = url.startsWith('http') ? url : `https://${url}`;
      expect(fullUrl).toBe('https://example.com');
    });

    it('should keep http:// URLs as-is', () => {
      const url = 'http://localhost:3000';
      const fullUrl = url.startsWith('http') ? url : `https://${url}`;
      expect(fullUrl).toBe('http://localhost:3000');
    });

    it('should keep https:// URLs as-is', () => {
      const url = 'https://example.com';
      const fullUrl = url.startsWith('http') ? url : `https://${url}`;
      expect(fullUrl).toBe('https://example.com');
    });
  });
});

describe('sessions', () => {
  it('should parse the --session flag', () => {
    const result = parseArgs(['open', 'example.com', '--session', 'agent-2']);
    expect(result.args).toEqual(['open', 'example.com']);
    expect(result.flags).toEqual({ session: 'agent-2' });
  });

  it('should use the --session flag first', () => {
    expect(resolveSessionName('from-flag', 'from-env')).toBe('from-flag');
  });

  it('should use FOX_PILOT_SESSION without the flag', () => {
    expect(resolveSessionName(undefined, 'from-env')).toBe('from-env');
  });

  it('should use the "cli" session by default, so invocations share a tab', () => {
    expect(resolveSessionName()).toBe(DEFAULT_CLI_SESSION);
    expect(resolveSessionName('', '')).toBe('cli');
  });

  it('should use the "mcp" session by default for the MCP server', () => {
    expect(getDefaultSessionName('mcp')).toBe(DEFAULT_MCP_SESSION);
    expect(getDefaultSessionName('open')).toBe(DEFAULT_CLI_SESSION);
    expect(getDefaultSessionName()).toBe(DEFAULT_CLI_SESSION);
    expect(resolveSessionName(undefined, undefined, getDefaultSessionName('mcp'))).toBe('mcp');
    expect(resolveSessionName('agent-1', undefined, getDefaultSessionName('mcp'))).toBe('agent-1');
  });
});

describe('formatConnectionError', () => {
  it('says that the token is invalid when the authentication fails', () => {
    const err = Object.assign(new Error('Invalid token'), { code: 'AUTH_FAILED' });
    const message = formatConnectionError(err);

    expect(message).toContain('the token is invalid');
    expect(message).toContain('FOX_PILOT_TOKEN');
    expect(message).not.toContain('fox-pilot install');
  });

  it('gives the installation steps for other errors', () => {
    expect(formatConnectionError(new Error('Connection refused'))).toContain(
      "Run 'fox-pilot install'",
    );
  });
});
