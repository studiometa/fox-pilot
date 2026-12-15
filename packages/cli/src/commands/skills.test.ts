import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { addSkillVersion, findSkillPath } from './skills.ts';

describe('skills command', () => {
  it('finds the SKILL.md of the CLI package', () => {
    const path = findSkillPath();
    expect(path).toMatch(/packages\/cli\/SKILL\.md$/);
    const content = readFileSync(path!, 'utf-8');
    expect(content).toMatch(/^---\nname: fox-pilot\n/);
    expect(content).toContain('fox-pilot mcp');
  });

  it('adds the version to the front matter', () => {
    const content = '---\nname: fox-pilot\ndescription: Test\n---\n\n# Title\n';
    expect(addSkillVersion(content, '1.2.3')).toBe(
      '---\nname: fox-pilot\ndescription: Test\nmetadata:\n  version: "1.2.3"\n---\n\n# Title\n',
    );
  });

  it('adds a front matter when there is none', () => {
    expect(addSkillVersion('# Title\n', '1.2.3')).toBe(
      '---\nmetadata:\n  version: "1.2.3"\n---\n\n# Title\n',
    );
  });

  it('keeps an existing metadata block', () => {
    const content = '---\nname: fox-pilot\nmetadata:\n  version: "0.1.0"\n---\n';
    expect(addSkillVersion(content, '1.2.3')).toBe(content);
  });
});
