import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { dropDueCompanies } from './autodrop.ts';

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
const ago = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

async function add(name: string, addedDaysAgo: number, runs: boolean[] = []) {
  await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ($1, 'lever', $1)",
    [name],
  );
  await db.query(
    `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at)
     VALUES ($1, 'lever', $1, 'hn', 't', 0, 0, 'active', $2)`,
    [name, ago(addedDaysAgo)],
  );
  for (const [i, nf] of runs.entries())
    await db.query(
      `INSERT INTO fetch_runs (company_id, started_at, finished_at, status, error, not_found)
       SELECT id, $2, $2, 'error', 'e', $3 FROM companies WHERE board = $1`,
      [name, ago(runs.length - i), nf],
    );
}

describe('dropDueCompanies', () => {
  it('drops stale and dead-board companies, keeps the rest, and is idempotent', async () => {
    await add('stale', 61);
    await add('dead', 10, [true, true, true]);
    await add('net', 10, [false, false, false]);
    await add('young', 20);

    const first = await dropDueCompanies(db, NOW);
    expect(first.count).toBe(2);
    expect(first.reasons.sort()).toEqual([
      'board gone',
      'no ok posting in 60 days',
    ]);

    const { rows } = await db.query(
      `SELECT d.name, d.state, d.end_reason, d.ended_at, c.active
       FROM discovered_companies d JOIN companies c ON c.board = d.board ORDER BY d.name`,
    );
    expect(rows.map((r) => [r.name, r.state, r.end_reason, r.active])).toEqual([
      ['dead', 'dropped', 'board gone', false],
      ['net', 'active', null, true],
      ['stale', 'dropped', 'no ok posting in 60 days', false],
      ['young', 'active', null, true],
    ]);
    expect(rows[0].ended_at).toEqual(NOW);

    expect(await dropDueCompanies(db, NOW)).toEqual({ count: 0, reasons: [] });
  });
});
