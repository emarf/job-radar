import { writeFileSync } from 'node:fs';
import path from 'node:path';
import type pg from 'pg';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { embedTexts } from '../enrich/embed.ts';
import {
  loadFacts,
  loadProfile,
  privateMarker,
  splitMarkdown,
  storeFacts,
} from './profile.ts';

const example = () => loadProfile('profile.example.yaml');

describe('loadFacts on the example profile', () => {
  it('makes one fact per ### in the Evidence section, nothing from other sections', () => {
    const { facts } = loadFacts(example());

    expect(facts.map((f) => [f.heading, f.kind])).toEqual([
      ['Cut page load time of a reporting dashboard by half', 'strength'],
      ['Built a shared component library used by four teams', 'strength'],
      ['Backend: one course, no production work', 'gap'],
      ['Positioning', 'strength'],
    ]);
    expect(facts[0].sourceFile).toBe('evidence-base.example.md');
    expect(facts[0].text).toContain('virtualized the large tables');
  });

  it('skips the fact that mentions PLN and says why', () => {
    const { facts, skipped } = loadFacts(example());

    expect(skipped).toEqual([
      {
        sourceFile: 'evidence-base.example.md',
        heading: 'Contract notes',
        marker: 'pln',
      },
    ]);
    expect(facts.map((f) => f.text).join('\n')).not.toContain('PLN');
  });

  it('takes a whole section as one fact', () => {
    const facts = loadFacts(example()).facts.filter(
      (f) => f.heading === 'Positioning',
    );

    expect(facts).toHaveLength(1);
    expect(facts[0].text).toMatch(/^Senior frontend engineer/);
  });
});

describe('privateMarker', () => {
  it.each([
    ['Previous pay: 23,500 PLN/month', 'pay'],
    ['Waiting for the residence permit', 'residence'],
    ['Salary expectations', 'salary'],
    ['Expected salaries: 25k net', 'salaries'],
    ['Paid 30k zł per month on B2B', 'paid'],
    ['Rate: 30k zł per month', 'zł'],
    ['Compensation: 120k EUR', 'compensation'],
    ['Need visa sponsorship', 'visa'],
  ])('finds a marker in %j', (text, marker) => {
    expect(privateMarker(text)).toBe(marker);
  });

  it('does not treat an API contract as a contract note', () => {
    expect(privateMarker('Agreed the API contract with the backend team')).toBe(
      null,
    );
  });

  it('ignores markers inside other words and B2B as a product type', () => {
    expect(privateMarker('Built payments UI for a B2B SaaS product')).toBe(
      null,
    );
  });
});

describe('splitMarkdown', () => {
  it('splits a whole file by ### and stops a fact at the next ## heading', () => {
    const md = 'intro\n### One\na\n### Two\nb\n## Other\nc\n';

    expect(splitMarkdown(md, { section: null, split: 'h3' })).toEqual([
      { heading: 'One', text: 'a' },
      { heading: 'Two', text: 'b' },
    ]);
  });

  it('fails clearly when the section is missing', () => {
    expect(() =>
      splitMarkdown('## Evidence\n', { section: 'Missing', split: 'h3' }),
    ).toThrow('section "## Missing" not found');
  });
});

describe('loadProfile', () => {
  const write = (yaml: string) => {
    const file = path.join(
      process.env.TMPDIR ?? '/tmp',
      `profile-${process.pid}.yaml`,
    );
    writeFileSync(file, yaml);
    return file;
  };

  it('rejects a profile without a version', () => {
    const file = write('spokenLanguages: [english]\nfactSources: []\n');

    expect(() => loadProfile(file)).toThrow('missing version');
  });

  it('rejects a profile without a target', () => {
    const file = write("version: '1'\nspokenLanguages: [english]\n");

    expect(() => loadProfile(file)).toThrow('missing target');
  });
});

describe('gaps', () => {
  it('fails when a gap names no fact, so a typo cannot turn a gap into a strength', () => {
    expect(() =>
      loadFacts({ ...example(), gaps: ['Backend: one course'] }),
    ).toThrow('gap "Backend: one course" matches no fact heading');
  });
});

describe('storeFacts', () => {
  let db: pg.Client;
  beforeAll(() => embedTexts(['warm up']), 300_000);

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  it('replaces the facts of one version and keeps other versions', async () => {
    const { facts } = loadFacts(example());
    await storeFacts(db, facts, 'v1');
    await storeFacts(db, facts.slice(0, 1), 'v2');

    const stored = await storeFacts(db, facts.slice(0, 2), 'v1');

    expect(stored.map((f) => f.heading)).toEqual(
      facts.slice(0, 2).map((f) => f.heading),
    );
    const { rows } = await db.query(
      `SELECT version, count(*)::int AS n, min(vector_dims(embedding)) AS dims
       FROM profile_facts GROUP BY version ORDER BY version`,
    );
    expect(rows).toEqual([
      { version: 'v1', n: 2, dims: 384 },
      { version: 'v2', n: 1, dims: 384 },
    ]);
  });
});
