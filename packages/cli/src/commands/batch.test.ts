import { describe, it, expect } from 'vitest';
import { parseBatchInput, formatBatchResult } from './batch.ts';
import { parseArgs } from '../args.ts';

describe('batch command', () => {
  describe('parseBatchInput', () => {
    it('should accept an array of commands', () => {
      const input = parseBatchInput(
        '[{"method":"navigate","params":{"url":"https://example.com"}},{"method":"getTitle"}]',
      );
      expect(input).toEqual({
        commands: [
          { method: 'navigate', params: { url: 'https://example.com' } },
          { method: 'getTitle' },
        ],
        options: {},
      });
    });

    it('should accept an object with commands and options', () => {
      const input = parseBatchInput(
        JSON.stringify({ commands: [{ method: 'reload' }], stopOnError: true, tabId: 12 }),
      );
      expect(input).toEqual({
        commands: [{ method: 'reload' }],
        options: { stopOnError: true, tabId: 12 },
      });
    });

    it('should reject invalid JSON', () => {
      expect(() => parseBatchInput('[{')).toThrow('Invalid batch JSON');
    });

    it('should reject input without commands', () => {
      expect(() => parseBatchInput('{"stopOnError":true}')).toThrow('give an array of commands');
      expect(() => parseBatchInput('"navigate"')).toThrow('give an array of commands');
    });

    it('should reject commands without a method', () => {
      expect(() => parseBatchInput('[{"method":"getUrl"},{"params":{}}]')).toThrow(
        'Invalid batch command at index 1',
      );
      expect(() => parseBatchInput('[42]')).toThrow('expected an object');
    });

    it('should reject params that are not an object', () => {
      expect(() => parseBatchInput('[{"method":"click","params":["#a"]}]')).toThrow(
        '"params" must be an object',
      );
    });

    it('should reject options with a wrong type', () => {
      expect(() => parseBatchInput('{"commands":[],"stopOnError":"yes"}')).toThrow(
        '"stopOnError" must be a boolean',
      );
      expect(() => parseBatchInput('{"commands":[],"tabId":"3"}')).toThrow(
        '"tabId" must be a number',
      );
    });
  });

  describe('formatBatchResult', () => {
    it('should print one line per command', () => {
      const text = formatBatchResult({
        success: false,
        results: [
          { index: 0, method: 'getTitle', success: true, result: { title: 'Example' } },
          {
            index: 1,
            method: 'click',
            success: false,
            error: { code: 'ELEMENT_NOT_FOUND', message: 'Not found' },
          },
          { index: 2, method: 'getUrl', success: false, skipped: true },
        ],
      });
      expect(text.split('\n')).toEqual([
        '✓ [0] getTitle {"title":"Example"}',
        '✗ [1] click: Not found (ELEMENT_NOT_FOUND)',
        '- [2] getUrl (skipped)',
      ]);
    });
  });

  describe('flags', () => {
    it('should parse --stop-on-error', () => {
      const result = parseArgs(['batch', 'commands.json', '--stop-on-error']);
      expect(result.args).toEqual(['batch', 'commands.json']);
      expect(result.flags).toEqual({ 'stop-on-error': true });
    });
  });
});
