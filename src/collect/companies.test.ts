import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCompanies } from './companies.ts';

describe('parseCompanies', () => {
  it('reads the example file', () => {
    const companies = parseCompanies(
      readFileSync('companies.example.yaml', 'utf8'),
    );

    expect(companies).toHaveLength(5);
    expect(companies[0]).toEqual({
      name: 'GitLab',
      ats: 'greenhouse',
      board: 'gitlab',
      notes: 'all-remote',
    });
  });

  it('rejects an unknown ats and names the entry', () => {
    const yaml = '- name: Acme\n  ats: workday\n  board: acme\n';

    expect(() => parseCompanies(yaml)).toThrow(
      'entry 1 (Acme): unknown ats "workday"',
    );
  });

  it('rejects an inherited object key as ats', () => {
    const yaml = '- name: Acme\n  ats: toString\n  board: acme\n';

    expect(() => parseCompanies(yaml)).toThrow('unknown ats "toString"');
  });

  it('rejects a missing board', () => {
    expect(() => parseCompanies('- name: Acme\n  ats: lever\n')).toThrow(
      'entry 1 (Acme): missing board',
    );
  });

  it('rejects a file that is not a list', () => {
    expect(() => parseCompanies('name: Acme\n')).toThrow('must be a YAML list');
  });
});
