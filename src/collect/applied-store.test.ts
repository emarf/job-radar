import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listAppliedRows, readAppliedCopy } from '../query/applied.ts';
import type { AppliedRow } from './applied-types.ts';
import { replaceAppliedRows } from './applied-store.ts';

let db: pg.Client;

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

const T1 = new Date('2026-12-18T12:00:00Z');
const T2 = new Date('2026-12-19T08:30:00Z');
const row = (company: string, over: Partial<AppliedRow> = {}): AppliedRow => ({
  company,
  role: 'Engineer',
  postingUrl: `https://example.com/${company}`,
  status: 'In progress',
  appliedOn: '2026-12-01',
  ...over,
});

describe('migration 0012', () => {
  it('applies Up, Down, Up', async () => {
    const [up, down] = readFileSync(
      new URL('../../db/migrations/0012_applied.sql', import.meta.url),
      'utf8',
    )
      .split('-- Down Migration')
      .map((s) => s.replace('-- Up Migration', ''));
    // Session copies in pg_temp, first in the search path: the shared tables take no DDL lock.
    await db.query('SET LOCAL search_path TO pg_temp');
    await db.query(up);
    await db.query(down);
    await db.query(up);
    const { rows } = await db.query(
      `SELECT (SELECT count(*) FROM pg_temp.applied_rows) AS r, (SELECT count(*) FROM pg_temp.applied_copy) AS c`,
    );
    expect(rows[0]).toEqual({ r: '0', c: '0' });
  });
});

// spec 003-applied-filter D10 (storage), FR-014
describe('replaceAppliedRows', () => {
  it('keeps only the second input, in order, and the second time', async () => {
    await replaceAppliedRows(db, [row('A'), row('B')], T1);
    await replaceAppliedRows(db, [row('C'), row('D'), row('E')], T2);
    expect((await listAppliedRows(db)).map((r) => r.company)).toEqual([
      'C',
      'D',
      'E',
    ]);
    expect(await readAppliedCopy(db)).toEqual({ readAt: T2, rowCount: 3 });
  });

  it('knows an empty read (copy with 0 rows) versus no copy at all', async () => {
    await db.query('DELETE FROM applied_copy');
    await db.query('DELETE FROM applied_rows');
    expect(await readAppliedCopy(db)).toBeNull();
    await replaceAppliedRows(db, [], T1);
    expect(await listAppliedRows(db)).toEqual([]);
    expect(await readAppliedCopy(db)).toEqual({ readAt: T1, rowCount: 0 });
  });

  it('stores long values as given and round-trips null status and date', async () => {
    const long = 'x'.repeat(300);
    const rows = [
      row(long, { status: null, appliedOn: null, postingUrl: '' }),
      row('B', { status: 'Rejected', appliedOn: '2026-11-14' }),
    ];
    await replaceAppliedRows(db, rows, T1);
    expect(await listAppliedRows(db)).toEqual(rows);
  });

  // FR-014, D12: the caller's transaction decides; a rolled-back replace leaves the old copy.
  it('leaves the old copy when the caller rolls back', async () => {
    await replaceAppliedRows(db, [row('A')], T1);
    await db.query('SAVEPOINT s');
    await replaceAppliedRows(db, [row('B'), row('C')], T2);
    await db.query('ROLLBACK TO SAVEPOINT s');
    expect((await listAppliedRows(db)).map((r) => r.company)).toEqual(['A']);
    expect(await readAppliedCopy(db)).toEqual({ readAt: T1, rowCount: 1 });
  });
});
