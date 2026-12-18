import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { cut } from './discover-types.ts';

// spec 002-more-companies R4, FR-010: first column of the Markdown tables, header and separator rows skipped.
const cells = (line: string): string[] =>
  line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim());
const isSeparator = (line: string): boolean =>
  cells(line).every((c) => /^:?-{3,}:?$/.test(c));
const clean = (s: string): string =>
  s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*/g, '')
    .trim();

export function readTargetList(path: string): {
  names: string[];
  hash: string;
} {
  const bytes = readFileSync(path); // throws when the file is missing
  const rows = bytes
    .toString('utf8')
    .split('\n')
    .filter((l) => l.trim().startsWith('|'));
  const names: string[] = [];
  rows.forEach((row, i) => {
    if (isSeparator(row)) return;
    if (rows[i + 1] !== undefined && isSeparator(rows[i + 1])) return; // header
    const name = cut(clean(cells(row)[0] ?? ''));
    if (name) names.push(name);
  });
  if (names.length === 0) throw new Error(`no company names in ${path}`);
  return { names, hash: createHash('sha256').update(bytes).digest('hex') };
}
