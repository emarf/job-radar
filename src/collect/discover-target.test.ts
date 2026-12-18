import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readTargetList } from './discover-target.ts';

describe('readTargetList', () => {
  it('reads the first column, skips header and separator rows, cleans bold and links', () => {
    const { names, hash } = readTargetList(
      'test/fixtures/target-companies.example.md',
    );
    expect(names).toEqual([
      'Acme Example',
      'Globex Example',
      'Initech Example',
      'Umbrella Example',
    ]);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(
      readTargetList('test/fixtures/target-companies.example.md').hash,
    ).toBe(hash);
  });
  it('throws for an empty file, a file without names and a missing file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'target-'));
    writeFileSync(join(dir, 'empty.md'), '');
    writeFileSync(join(dir, 'hdr.md'), '| Company |\n| --- |\n');
    expect(() => readTargetList(join(dir, 'empty.md'))).toThrow();
    expect(() => readTargetList(join(dir, 'hdr.md'))).toThrow();
    expect(() => readTargetList(join(dir, 'nope.md'))).toThrow();
  });
  it('accepts a one-dash separator', () => {
    const dir = mkdtempSync(join(tmpdir(), 'target-'));
    writeFileSync(join(dir, 'd.md'), '| C | D |\n|-|-|\n| Acme | x |\n');
    expect(readTargetList(join(dir, 'd.md')).names).toEqual(['Acme']);
  });
  it('cuts a long name to 120', () => {
    const dir = mkdtempSync(join(tmpdir(), 'target-'));
    writeFileSync(join(dir, 'l.md'), `| C |\n| - |\n| ${'x'.repeat(200)} |\n`);
    expect(
      readTargetList(join(dir, 'l.md')).names.every((n) => n.length <= 120),
    ).toBe(true);
  });
});
