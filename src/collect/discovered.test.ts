import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listDigestCandidates } from '../query/digest.ts';
import type { CompanyConfig } from './companies.ts';
import { effectiveCompanies, removeDiscovered } from './discovered.ts';

let db: pg.Client;

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

const NOW = new Date('2026-12-18T12:00:00Z');
const yamlCo = (name: string, board: string): CompanyConfig => ({
  name,
  ats: 'lever',
  board,
  notes: null,
});
async function discovered(
  db: pg.Client,
  name: string,
  board: string,
  state: string,
  endedAt: Date | null = null,
) {
  await db.query(
    `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings,
       state, added_at, ended_at)
     VALUES ($1, 'lever', $2, 'hn', 'Who is hiring', 3, 2, $3, $4, $5)`,
    [name, board, state, NOW, endedAt],
  );
}
const stateOf = async (board: string) =>
  (
    await db.query(
      'SELECT state, end_reason FROM discovered_companies WHERE board = $1',
      [board],
    )
  ).rows[0];

describe('migration 0011', () => {
  it('applies Up, Down, Up', async () => {
    const [up, down] = readFileSync(
      new URL('../../db/migrations/0011_discovery.sql', import.meta.url),
      'utf8',
    )
      .split('-- Down Migration')
      .map((s) => s.replace('-- Up Migration', ''));
    // Session copies in pg_temp, first in the search path: the shared tables take no DDL lock.
    await db.query('SET LOCAL search_path TO pg_temp');
    await db.query(
      'CREATE TEMP TABLE fetch_runs (LIKE public.fetch_runs INCLUDING ALL)',
    );
    await db.query('ALTER TABLE fetch_runs DROP COLUMN not_found');
    await db.query(up);
    await db.query(down);
    await db.query(up);
    const { rows } = await db.query(
      `SELECT (SELECT count(*) FROM discovered_companies) AS d, (SELECT count(*) FROM discovery_seen) AS s,
              (SELECT count(*) FROM discovery_meta) AS m, (SELECT count(*) FROM fetch_runs WHERE not_found) AS f`,
    );
    expect(rows[0]).toEqual({ d: '0', s: '0', m: '0', f: '0' });
  });
});

describe('effectiveCompanies', () => {
  it('returns the yaml list when nothing is discovered', async () => {
    const yaml = [yamlCo('A', 'a')];
    expect(await effectiveCompanies(db, yaml, NOW)).toEqual(yaml);
  });

  it('adds active discovered companies after the yaml list', async () => {
    await discovered(db, 'Disc', 'disc', 'active');
    const yaml = [yamlCo('A', 'a')];
    expect(await effectiveCompanies(db, yaml, NOW)).toEqual([
      ...yaml,
      { name: 'Disc', ats: 'lever', board: 'disc', notes: null },
    ]);
  });

  it('marks a discovered company now in yaml as listed and returns it once', async () => {
    await discovered(db, 'Disc', 'disc', 'active');
    const yaml = [yamlCo('Disc', 'disc')];
    expect(await effectiveCompanies(db, yaml, NOW)).toEqual(yaml);
    expect(await stateOf('disc')).toEqual({
      state: 'listed',
      end_reason: 'in companies.yaml',
    });
  });

  it('marks a discovered company listed when its name is in yaml on another board (D9)', async () => {
    await discovered(db, 'Acme', 'y', 'active');
    const yaml = [yamlCo('ACME ', 'x')];
    expect(await effectiveCompanies(db, yaml, NOW)).toEqual(yaml);
    expect((await stateOf('y')).state).toBe('listed');
  });

  it('does not return dropped, removed or listed rows', async () => {
    await discovered(db, 'D', 'd', 'dropped', NOW);
    await discovered(db, 'R', 'r', 'removed', NOW);
    await discovered(db, 'L', 'l', 'listed', NOW);
    expect(await effectiveCompanies(db, [], NOW)).toEqual([]);
  });
});

describe('removeDiscovered', () => {
  async function withPosting(board: string, name: string) {
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ($1, 'lever', $2) RETURNING id",
      [name, board],
    );
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location_verdict,
         first_seen_at, last_seen_at, baseline)
       VALUES ($1, 'j', 't', 'https://example.com/j', 'h', 'ok', $2, $2, false)`,
      [rows[0].id, NOW],
    );
  }
  const candidates = async () =>
    (await listDigestCandidates(db, 'v1', NOW)).map((c) => c.company);

  it('matches in any case, hides the postings, and a second call finds nothing', async () => {
    await discovered(db, 'Acme Inc', 'acme', 'active');
    await withPosting('acme', 'Acme Inc');
    expect(await candidates()).toContain('Acme Inc');

    expect(await removeDiscovered(db, '  ACME inc ', NOW)).toBe('removed');
    expect(await candidates()).not.toContain('Acme Inc');
    expect(await stateOf('acme')).toEqual({
      state: 'removed',
      end_reason: 'removed',
    });

    const before = await db.query('SELECT * FROM discovered_companies');
    expect(await removeDiscovered(db, 'acme inc', NOW)).toBe('not-found');
    expect((await db.query('SELECT * FROM discovered_companies')).rows).toEqual(
      before.rows,
    );
  });

  it('removes a dropped row too, and gives not-found for an unknown name', async () => {
    await discovered(db, 'Gone', 'gone', 'dropped', NOW);
    expect(await removeDiscovered(db, 'gone', NOW)).toBe('removed');
    expect(await removeDiscovered(db, 'nobody', NOW)).toBe('not-found');
  });
});
