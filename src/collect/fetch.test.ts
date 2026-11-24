import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CompanyConfig } from './companies.ts';
import { connect } from '../db.ts';
import { markActiveCompanies, runFetch } from './fetch.ts';

let db: pg.Client;

const DAY1 = new Date('2026-11-01T10:00:00Z');
const DAY2 = new Date('2026-11-02T10:00:00Z');

const boardA: CompanyConfig = {
  name: 'A',
  ats: 'greenhouse',
  board: 'board-a',
  notes: null,
};
const boardB: CompanyConfig = {
  name: 'B',
  ats: 'greenhouse',
  board: 'board-b',
  notes: null,
};
const fixture = JSON.parse(
  readFileSync('test/fixtures/greenhouse.json', 'utf8'),
);

// A fake fetch: boards listed in `failing` answer 500, the rest answer with the Greenhouse fixture
function fakeFetch(failing: string[], body = fixture): typeof fetch {
  return (async (url: string | URL | Request) => {
    const board = String(url).split('/boards/')[1].split('/')[0];
    return failing.includes(board)
      ? new Response('server error', { status: 500 })
      : Response.json(body);
  }) as typeof fetch;
}

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});

afterEach(async () => {
  await db.query('ROLLBACK'); // each test leaves no data behind
  await db.end();
});

describe('runFetch', () => {
  it('continues after one board fails and records both runs', async () => {
    const outcomes = [
      await runFetch(db, boardA, fakeFetch(['board-a']), DAY1),
      await runFetch(db, boardB, fakeFetch(['board-a']), DAY1),
    ];

    expect(outcomes.map((o) => o.ok)).toEqual([false, true]);
    expect(outcomes[0].error).toContain('HTTP 500');
    expect(outcomes[1].result?.new).toBe(3);

    const { rows } = await db.query(
      `SELECT c.board, r.status, r.new_count, r.error FROM fetch_runs r
       JOIN companies c ON c.id = r.company_id ORDER BY c.board`,
    );
    expect(rows).toEqual([
      {
        board: 'board-a',
        status: 'error',
        new_count: 0,
        error: expect.stringContaining('HTTP 500'),
      },
      { board: 'board-b', status: 'ok', new_count: 3, error: null },
    ]);
  });

  it('does not close postings when a later fetch of the same board fails', async () => {
    await runFetch(db, boardA, fakeFetch([]), DAY1);

    await runFetch(db, boardA, fakeFetch(['board-a']), DAY2);

    const { rows } = await db.query(
      `SELECT count(*)::int AS open FROM postings p JOIN companies c ON c.id = p.company_id
       WHERE c.board = 'board-a' AND p.closed_at IS NULL`,
    );
    expect(rows[0].open).toBe(3);
  });

  it('stores the first fetch as baseline, later postings as new', async () => {
    const firstTwo = { jobs: fixture.jobs.slice(0, 2) };
    const first = await runFetch(db, boardA, fakeFetch([], firstTwo), DAY1);
    const second = await runFetch(db, boardA, fakeFetch([]), DAY2);

    expect([first.baseline, second.baseline]).toEqual([true, false]);
    const { rows } = await db.query(
      `SELECT p.baseline, count(*)::int AS n FROM postings p
       JOIN companies c ON c.id = p.company_id
       WHERE c.board = 'board-a' GROUP BY p.baseline ORDER BY p.baseline`,
    );
    expect(rows).toEqual([
      { baseline: false, n: 1 },
      { baseline: true, n: 2 },
    ]);
  });

  it('makes the first successful fetch the baseline, even after a failed one', async () => {
    await runFetch(db, boardA, fakeFetch(['board-a']), DAY1);
    const outcome = await runFetch(db, boardA, fakeFetch([]), DAY2);

    expect(outcome.baseline).toBe(true);
  });

  it('reuses the company row on the next run', async () => {
    await runFetch(db, boardA, fakeFetch([]), DAY1);
    await runFetch(db, boardA, fakeFetch([]), DAY2);

    const { rows } = await db.query(
      "SELECT count(*)::int AS n FROM companies WHERE board = 'board-a'",
    );
    expect(rows[0].n).toBe(1);
  });

  it('marks companies missing from the file inactive, listed ones active', async () => {
    await runFetch(db, boardA, fakeFetch([]), DAY1);
    await runFetch(db, boardB, fakeFetch([]), DAY1);

    await markActiveCompanies(db, [boardB]);
    await markActiveCompanies(db, [boardB]);

    const { rows } = await db.query(
      "SELECT board, active FROM companies WHERE board LIKE 'board-%' ORDER BY board",
    );
    expect(rows).toEqual([
      { board: 'board-a', active: false },
      { board: 'board-b', active: true },
    ]);
  });
});
