import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CompanyConfig } from './companies.ts';
import { connect } from '../db.ts';
import { HttpError } from './adapters/http.ts';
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

// spec 002-more-companies D6, D11, D13, B6
describe('runFetch: auto-added companies', () => {
  const NOW = new Date('2026-12-18T12:00:00Z');
  const day = (n: number) =>
    new Date(NOW.getTime() - n * 86_400_000).toISOString();
  const job = (id: number, first_published: string | null) => ({
    id,
    title: `Engineer ${id}`,
    location: { name: 'Remote' },
    departments: [],
    offices: [],
    absolute_url: `https://example.com/jobs/${id}`,
    content: '',
    first_published,
    updated_at: day(0),
  });
  const board = (jobs: ReturnType<typeof job>[]) =>
    (async () => Response.json({ jobs })) as unknown as typeof fetch;
  const auto: CompanyConfig = {
    name: 'Auto',
    ats: 'greenhouse',
    board: 'auto-co',
    notes: null,
  };
  const addAuto = (addedAt = new Date('2026-12-01T00:00:00Z')) =>
    db.query(
      `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at)
       VALUES ('Auto', 'greenhouse', 'auto-co', 'hn', 't', 0, 0, 'active', $1)`,
      [addedAt],
    );
  const flags = async () =>
    (
      await db.query<{ ats_job_id: string; baseline: boolean }>(
        'SELECT ats_job_id, baseline FROM postings ORDER BY ats_job_id',
      )
    ).rows.map((r) => [r.ats_job_id, r.baseline]);

  it('first fetch: 3 days and no date are new, 40 days is baseline, future is new', async () => {
    await addAuto();
    const future = new Date(NOW.getTime() + 5 * 86_400_000).toISOString();
    const outcome = await runFetch(
      db,
      auto,
      board([job(1, day(3)), job(2, day(40)), job(3, null), job(4, future)]),
      NOW,
    );
    expect(outcome.baseline).toBe(false);
    expect(await flags()).toEqual([
      ['1', false],
      ['2', true],
      ['3', false],
      ['4', false],
    ]);
  });

  it('a failed first fetch sets no baseline; the next successful one uses the rule', async () => {
    await addAuto();
    const bad = (async () =>
      new Response('x', { status: 500 })) as unknown as typeof fetch;
    await runFetch(db, auto, bad, NOW);
    expect(await flags()).toEqual([]);
    await runFetch(db, auto, board([job(1, day(3)), job(2, day(40))]), NOW);
    expect(await flags()).toEqual([
      ['1', false],
      ['2', true],
    ]);
  });

  it('re-add: known postings keep their flags, new old ones are baseline', async () => {
    await addAuto(new Date('2026-09-01T00:00:00Z'));
    await runFetch(
      db,
      auto,
      board([job(1, day(100))]),
      new Date('2026-09-02T00:00:00Z'),
    );
    await db.query(
      "UPDATE postings SET baseline = false WHERE ats_job_id = '1'",
    );
    // dropped, then added again; the earlier ok run is before the new added_at
    // finished_at is the real clock; put the earlier ok run before the new added_at
    await db.query(
      "UPDATE fetch_runs SET finished_at = '2026-09-02T00:00:00Z'",
    );
    await db.query(
      "UPDATE discovered_companies SET added_at = '2026-12-17T00:00:00Z'",
    );
    await runFetch(
      db,
      auto,
      board([job(1, day(100)), job(2, day(100)), job(3, day(2))]),
      NOW,
    );
    expect(await flags()).toEqual([
      ['1', false],
      ['2', true],
      ['3', false],
    ]);
  });

  it('a hand-added company still gets all-baseline on its first fetch', async () => {
    const outcome = await runFetch(
      db,
      boardA,
      board([job(1, day(3)), job(2, null)]),
      NOW,
    );
    expect(outcome.baseline).toBe(true);
    expect(await flags()).toEqual([
      ['1', true],
      ['2', true],
    ]);
  });

  it('records not_found for 404 and 410 only', async () => {
    const status = (n: number) =>
      (async () => new Response('', { status: n })) as unknown as typeof fetch;
    await runFetch(db, boardA, status(404), NOW);
    await runFetch(db, boardA, status(410), NOW);
    await runFetch(db, boardA, status(500), NOW);
    await runFetch(
      db,
      boardA,
      (async () => {
        throw new TypeError('fetch failed');
      }) as unknown as typeof fetch,
      NOW,
    );
    const { rows } = await db.query(
      'SELECT not_found FROM fetch_runs ORDER BY id',
    );
    expect(rows.map((r) => r.not_found)).toEqual([true, true, false, false]);
    expect(new HttpError('u', 404).status).toBe(404);
  });
});
