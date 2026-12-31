import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listDropped, listLoadTimes, readLoads } from './health-report.ts';

const NOW = new Date('2026-12-31T12:00:00Z');
const H = 3_600_000;
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * H);

let db: pg.Client;
beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  // empty copies: other rows of the test database must not show up
  for (const t of ['companies', 'fetch_runs', 'discovered_companies'])
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
});
afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

async function company(name: string, active = true): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    "INSERT INTO companies (name, ats, board, active) VALUES ($1, 'lever', $1, $2) RETURNING id",
    [name, active],
  );
  return rows[0].id;
}

// a load that started `h` hours ago and took `seconds`; null: it did not finish
async function load(
  id: number,
  h: number,
  seconds: number | null = 1,
  status = 'ok',
) {
  const start = hoursAgo(h);
  await db.query(
    'INSERT INTO fetch_runs (company_id, started_at, finished_at, status) VALUES ($1, $2, $3, $4)',
    [
      id,
      start,
      seconds === null ? null : new Date(start.getTime() + seconds * 1000),
      status,
    ],
  );
}

async function dropped(name: string, h: number, state = 'dropped') {
  await db.query(
    `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at, ended_at, end_reason)
     VALUES ($1, 'lever', $1, 'hn', 't', 0, 0, $2, $3, $3, 'board gone')`,
    [name, state, hoursAgo(h)],
  );
}

describe('readLoads', () => {
  it('says when there is no finished load', async () => {
    const id = await company('Acme Robotics');
    await load(id, 1, null);
    expect(await readLoads(db)).toEqual({ any: false, lastGood: null });
  });

  it('gives the start of the last good load', async () => {
    const id = await company('Acme Robotics');
    await load(id, 5);
    await load(id, 3);
    await load(id, 2, 1, 'error');
    expect(await readLoads(db)).toEqual({ any: true, lastGood: hoursAgo(3) });
  });

  it('has no good load when all loads failed (D12)', async () => {
    await load(await company('Acme Robotics'), 2, 1, 'error');
    expect(await readLoads(db)).toEqual({ any: true, lastGood: null });
  });
});

describe('listDropped (D4)', () => {
  it('lists the drops of the last 30 days whose company is not active', async () => {
    await company('Gull Works', false);
    await dropped('Gull Works', 100);
    await dropped('Old Co', 31 * 24);
    await company('Back Again');
    await dropped('Back Again', 100); // added again
    await dropped('Removed Co', 100, 'removed');
    expect(await listDropped(db, NOW)).toEqual([
      { name: 'Gull Works', endedAt: hoursAgo(100), reason: 'board gone' },
    ]);
  });
});

describe('listDropped edges (D4)', () => {
  it('keeps a drop of 29 days ago, not one of 31 days ago', async () => {
    await dropped('Young Drop', 29 * 24);
    await dropped('Old Drop', 31 * 24);
    expect((await listDropped(db, NOW)).map((d) => d.name)).toEqual([
      'Young Drop',
    ]);
  });

  it('is not hidden by the same board name on another ATS', async () => {
    await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Other', 'greenhouse', 'Gull Works')",
    );
    await dropped('Gull Works', 100);
    expect(await listDropped(db, NOW)).toHaveLength(1);
  });
});

describe('listLoadTimes (D11)', () => {
  it('counts a load of 6 days ago, not one of 8 days ago', async () => {
    await load(await company('Six Days'), 6 * 24);
    await load(await company('Eight Days'), 8 * 24);
    expect((await listLoadTimes(db, NOW)).map((t) => t.name)).toEqual([
      'Six Days',
    ]);
  });

  it('one load of 2 h 11 min among loads of 48 s keeps the median', async () => {
    const id = await company('Hazel Cloud');
    await load(id, 3, 48);
    await load(id, 2, 48);
    await load(id, 5, 7860);
    expect(await listLoadTimes(db, NOW)).toEqual([
      { name: 'Hazel Cloud', median: 48, longest: 7860 },
    ]);
  });

  it('leaves out a load that ends before it starts, a failed, an old and an unfinished one', async () => {
    const id = await company('Iris Tech');
    await load(id, 2, 10);
    await load(id, 3, -100);
    await load(id, 4, 500, 'error');
    await load(id, 8 * 24, 500);
    await load(id, 1, null);
    await load(await company('Gone Co', false), 2, 900);
    expect(await listLoadTimes(db, NOW)).toEqual([
      { name: 'Iris Tech', median: 10, longest: 10 },
    ]);
  });

  it('gives the 5 highest medians', async () => {
    for (let i = 1; i <= 7; i++)
      await load(await company(`Co ${i}`), 1, i * 10);
    expect((await listLoadTimes(db, NOW)).map((t) => t.name)).toEqual([
      'Co 7',
      'Co 6',
      'Co 5',
      'Co 4',
      'Co 3',
    ]);
  });
});
