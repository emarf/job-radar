import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import {
  clockStart,
  daysLeft,
  listDiscoveredView,
  listDropDue,
  okPostingCount,
} from './discovered-health.ts';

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

// An auto-added company with a companies row; returns the discovered id.
export async function addCompany(
  db: pg.Client,
  name: string,
  addedDaysAgo: number,
) {
  await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ($1, 'lever', $2)",
    [name, name.toLowerCase()],
  );
  const { rows } = await db.query<{ id: number }>(
    `INSERT INTO discovered_companies (name, ats, board, source, post_title, post_url, open_postings, ok_postings, state, added_at)
     VALUES ($1, 'lever', $2, 'hn', 'Hiring', 'https://example.com/p', 0, 0, 'active', $3) RETURNING id`,
    [name, name.toLowerCase(), ago(addedDaysAgo)],
  );
  return rows[0].id;
}
export async function addPosting(
  db: pg.Client,
  board: string,
  jobId: string,
  seenDaysAgo: number,
  o: { baseline?: boolean; verdict?: 'ok' | 'drop'; closed?: boolean } = {},
) {
  await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location_verdict,
       first_seen_at, last_seen_at, closed_at, baseline)
     SELECT id, $2, 't', 'https://example.com/j', 'h', $3, $4, $4, $5, $6 FROM companies WHERE board = $1`,
    [
      board,
      jobId,
      o.verdict === 'drop' ? 'drop' : 'ok',
      ago(seenDaysAgo),
      o.closed ? ago(seenDaysAgo) : null,
      o.baseline ?? false,
    ],
  );
}
export async function addRun(
  db: pg.Client,
  board: string,
  daysAgo: number,
  notFound: boolean,
) {
  await db.query(
    `INSERT INTO fetch_runs (company_id, started_at, finished_at, status, error, not_found)
     SELECT id, $2, $2, 'error', 'e', $3 FROM companies WHERE board = $1`,
    [board, ago(daysAgo), notFound],
  );
}

describe('discovered health', () => {
  it('clock is the later of added_at and the latest non-baseline ok posting; baseline and drop do not count', async () => {
    const id = await addCompany(db, 'Globex', 100);
    await addPosting(db, 'globex', 'a', 20);
    await addPosting(db, 'globex', 'b', 5, { baseline: true });
    await addPosting(db, 'globex', 'c', 3, { verdict: 'drop' });
    expect(await clockStart(db, id)).toEqual(ago(20));
    expect(daysLeft(ago(20), NOW)).toBe(40);
    expect(daysLeft(ago(90), NOW)).toBe(0);
  });

  it('ok count counts open and closed', async () => {
    const id = await addCompany(db, 'Acme', 10);
    await addPosting(db, 'acme', 'a', 5);
    await addPosting(db, 'acme', 'b', 5, { closed: true });
    await addPosting(db, 'acme', 'c', 5, { baseline: true });
    expect(await okPostingCount(db, id)).toBe(2);
  });

  it('drop due: 61 days stale; 20 days since last ok stays; fresh ok restarts the clock', async () => {
    await addCompany(db, 'Acme', 61);
    await addCompany(db, 'Globex', 100);
    await addPosting(db, 'globex', 'a', 20);
    await addCompany(db, 'Hooli', 100);
    await addPosting(db, 'hooli', 'a', 70);
    await addPosting(db, 'hooli', 'b', 1);
    const due = await listDropDue(db, NOW);
    expect(due.map((d) => [d.reason])).toEqual([['no ok posting in 60 days']]);
  });

  it('drop due: three 404 runs drop with "board gone"; two do not; connection errors do not', async () => {
    await addCompany(db, 'Initech', 10);
    for (const d of [3, 2, 1]) await addRun(db, 'initech', d, true);
    await addCompany(db, 'Two', 10);
    for (const d of [2, 1]) await addRun(db, 'two', d, true);
    await addCompany(db, 'Net', 10);
    for (const d of [3, 2, 1]) await addRun(db, 'net', d, false);
    await addCompany(db, 'Mixed', 10);
    for (const [d, nf] of [
      [3, true],
      [2, true],
      [1, false],
    ] as const)
      await addRun(db, 'mixed', d, nf);
    expect((await listDropDue(db, NOW)).map((d) => d.reason)).toEqual([
      'board gone',
    ]);
  });

  it('view lists active rows with ok count and days left', async () => {
    await addCompany(db, 'Globex', 100);
    await addPosting(db, 'globex', 'a', 20);
    const [v] = await listDiscoveredView(db, NOW);
    expect(v).toMatchObject({
      name: 'Globex',
      ats: 'lever',
      board: 'globex',
      source: 'hn',
      postTitle: 'Hiring',
      postUrl: 'https://example.com/p',
      okCount: 1,
      daysLeft: 40,
    });
  });
});
