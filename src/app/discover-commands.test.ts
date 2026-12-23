import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listDigestCandidates } from '../query/digest.ts';
import { listNewPostings } from '../query/new-postings.ts';
import { registerDiscoverCommands } from './discover-commands.ts';

const NOW = new Date('2026-12-18T12:00:00Z');
const ago = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

let db: pg.Client;
beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});
afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

async function add(name: string, source: string, title = 'Hiring', days = 10) {
  const board = name.toLowerCase().trim();
  await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ($1, 'lever', $2)",
    [name, board],
  );
  await db.query(
    `INSERT INTO discovered_companies (name, ats, board, source, post_title, post_url, open_postings, ok_postings, state, added_at)
     VALUES ($1, 'lever', $2, $3, $4, 'https://example.com/p', 0, 0, 'active', $5)`,
    [name, board, source, title, ago(days)],
  );
  await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location_verdict, first_seen_at, last_seen_at, baseline)
     SELECT id, 'a', 't', 'https://example.com/j', 'h', 'ok', $2, $2, false FROM companies WHERE board = $1`,
    [board, ago(1)],
  );
}

function setup(yaml = '[]') {
  const out: string[] = [];
  const err: string[] = [];
  let code = 0;
  const file = join(mkdtempSync(join(tmpdir(), 'discover-')), 'c.yaml');
  writeFileSync(file, yaml);
  const program = new Command().exitOverride();
  registerDiscoverCommands(program, {
    now: () => NOW,
    // the shared test client: end is a no-op, the outer transaction rolls back
    openDb: async () => Object.assign(db, { end: async () => {} }),
    withTransaction: (tx, fn) => fn(tx),
    log: (l) => out.push(l),
    error: (l) => err.push(l),
    setExitCode: (c) => {
      code = c;
    },
  });
  const run = (...a: string[]) => program.parseAsync(a, { from: 'user' });
  return { run, out, err, file, code: () => code };
}

describe('radar discover', () => {
  it('says so when nothing was added', async () => {
    const t = setup();
    await t.run('discover');
    expect(t.out).toEqual(['No auto-added companies.']);
  });

  it('prints one line per company, newest first, with the Jobicy credit', async () => {
    await add('Acme', 'hn', 'Acme | Senior Frontend Engineer', 20);
    await add('Globex', 'jobicy', 'Globex role', 5);
    const t = setup();
    await t.run('discover');
    expect(t.out).toHaveLength(3);
    expect(t.out[0]).toBe(
      'Globex  lever/globex  jobicy  "Globex role"  https://example.com/p  ok 1  59 days left',
    );
    expect(t.out[1]).toContain(
      'Acme  lever/acme  hn  "Acme | Senior Frontend Engineer"',
    );
    expect(t.out[2]).toBe('Jobs via Jobicy (jobicy.com)');
  });

  it('prints a title with a line break and U+202E with one space each', async () => {
    await add('Acme', 'hn', 'Hi\nthere\u202Eend');
    const t = setup();
    await t.run('discover');
    expect(t.out[0]).toContain('"Hi there end"');
  });
});

describe('radar discover remove', () => {
  it('removes case-insensitively and hides postings; a second call finds nothing', async () => {
    await add('Acme', 'hn');
    const t = setup();
    expect(await listDigestCandidates(db, 'v', NOW)).toHaveLength(1);
    await t.run('discover', 'remove', ' acme ', '--companies', t.file);
    expect(t.out).toEqual(['Removed acme. It will not be added again.']);
    expect(await listDigestCandidates(db, 'v', NOW)).toHaveLength(0);
    expect(await listNewPostings(db, ago(30), true)).toHaveLength(0);
    await t.run('discover', 'remove', 'ACME', '--companies', t.file);
    expect(t.err).toEqual(['No auto-added company is named "ACME".']);
    expect(t.code()).toBe(1);
  });

  it('unknown name exits 1 and changes nothing', async () => {
    await add('Acme', 'hn');
    const t = setup();
    await t.run('discover', 'remove', 'Foo', '--companies', t.file);
    expect(t.err).toEqual(['No auto-added company is named "Foo".']);
    expect(t.code()).toBe(1);
    expect(await listDigestCandidates(db, 'v', NOW)).toHaveLength(1);
  });

  it('refuses a name in companies.yaml and changes nothing', async () => {
    await add('Acme', 'hn');
    const t = setup('- name: ACME\n  ats: lever\n  board: other\n');
    await t.run('discover', 'remove', 'acme', '--companies', t.file);
    expect(t.err).toEqual([
      'acme is in companies.yaml. Edit that file to remove it.',
    ]);
    expect(t.code()).toBe(1);
    expect(await listDigestCandidates(db, 'v', NOW)).toHaveLength(1);
  });
});
