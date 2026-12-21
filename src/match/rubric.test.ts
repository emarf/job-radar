import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadRubric } from './rubric.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'rubric-'));
afterAll(() => rmSync(dir, { recursive: true }));

const file = path.join(dir, 'rubric.md');
const HEADINGS = ['## Must have', '## Deal-breakers', '## Nice to have'];
const STOP =
  'rubric.md: missing or incomplete. Copy examples/rubric.example.md to rubric.md and edit it.';

describe('loadRubric', () => {
  it('returns the whole file as it is', () => {
    const text = `Intro\r\n\r\n${HEADINGS.map((h) => `${h}\r\n- x`).join('\r\n')}\r\n`;
    writeFileSync(file, text);
    expect(loadRubric(file)).toBe(text);
  });

  it('accepts empty sections', () => {
    writeFileSync(file, HEADINGS.join('\n'));
    expect(loadRubric(file)).toBe(HEADINGS.join('\n'));
  });

  it.each(HEADINGS)('throws when "%s" is missing', (missing) => {
    writeFileSync(file, HEADINGS.filter((h) => h !== missing).join('\n'));
    expect(() => loadRubric(file)).toThrow(STOP);
  });

  it('does not take a ### heading or running text for a heading', () => {
    writeFileSync(
      file,
      '### Must have\nsee ## Deal-breakers\n## Nice to have\n',
    );
    expect(() => loadRubric(file)).toThrow(STOP);
  });

  it('throws when the file is missing', () => {
    expect(() => loadRubric(path.join(dir, 'none', 'rubric.md'))).toThrow(STOP);
  });
});
