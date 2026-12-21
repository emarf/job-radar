import { readFileSync } from 'node:fs';
import path from 'node:path';

const HEADINGS = ['## Must have', '## Deal-breakers', '## Nice to have'];

// spec 005-experience-fit D22 (FR-013): the whole file goes to the check; a section can be empty.
export function loadRubric(file: string): string {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    // a missing file has no heading either
  }
  const lines = new Set(text.split('\n').map((l) => l.trim()));
  if (!HEADINGS.every((h) => lines.has(h)))
    throw new Error(
      `${path.basename(file)}: missing or incomplete. Copy examples/rubric.example.md to rubric.md and edit it.`,
    );
  return text;
}
