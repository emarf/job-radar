import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { ADAPTERS, type AtsName } from './adapters/index.ts';

export type CompanyConfig = {
  name: string;
  ats: AtsName;
  board: string;
  notes: string | null;
};

// companies.yaml is a list of { name, ats, board, notes? }; see companies.example.yaml
export function loadCompanies(path: string): CompanyConfig[] {
  return parseCompanies(readFileSync(path, 'utf8'));
}

export function parseCompanies(yamlText: string): CompanyConfig[] {
  const data: unknown = parse(yamlText);
  if (!Array.isArray(data)) {
    throw new Error('companies file must be a YAML list of companies');
  }
  return data.map((entry, i) => {
    const label = `entry ${i + 1}${entry?.name ? ` (${entry.name})` : ''}`;
    if (typeof entry?.name !== 'string' || !entry.name) {
      throw new Error(`${label}: missing name`);
    }
    // hasOwn, not `in`: `in` also accepts inherited keys like toString
    if (!Object.hasOwn(ADAPTERS, entry.ats)) {
      const known = Object.keys(ADAPTERS).join(', ');
      throw new Error(
        `${label}: unknown ats "${entry.ats}", expected one of ${known}`,
      );
    }
    if (typeof entry.board !== 'string' || !entry.board) {
      throw new Error(`${label}: missing board`);
    }
    return {
      name: entry.name,
      ats: entry.ats as AtsName,
      board: entry.board,
      notes: typeof entry.notes === 'string' ? entry.notes : null,
    };
  });
}
