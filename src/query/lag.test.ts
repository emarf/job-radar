import type pg from 'pg';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { lagStats } from './lag.ts';

let db: pg.Client;
let n = 0;

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

const T = (m: number) => new Date(Date.UTC(2026, 11, 10, 12, m)); // minutes after 12:00
const SINCE = T(-60);

// published/seen/alerted in minutes after 12:00; null published: the ATS gave no date
async function posting(
  published: number | null,
  seen: number,
  alerted: number,
  o: { baseline?: boolean; ats?: string } = {},
) {
  n += 1;
  const ats = o.ats ?? 'lever';
  const { rows } = await db.query(
    `INSERT INTO companies (name, ats, board) VALUES ($1, $2, $1)
     ON CONFLICT (ats, board) DO UPDATE SET name = excluded.name RETURNING id`,
    [`c${n}`, ats],
  );
  await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, first_seen_at,
       last_seen_at, published_at, alerted_at, alert_baseline)
     VALUES ($1, 'j', 't', 'u', 'h', $2, $2, $3, $4, $5)`,
    [
      rows[0].id,
      T(seen),
      published === null ? null : T(published),
      T(alerted),
      o.baseline ?? false,
    ],
  );
}

it('gives median and worst for the three intervals (seconds)', async () => {
  await posting(0, 10, 20); // 10 min, 10 min, 20 min
  await posting(0, 30, 40); // 30, 10, 40
  await posting(0, 60, 130); // 60, 70, 130

  const s = await lagStats(db, SINCE);

  expect(s.count).toBe(3);
  expect(s.publishedToSeen).toEqual({ median: 30 * 60, max: 60 * 60 });
  expect(s.seenToAlerted).toEqual({ median: 10 * 60, max: 70 * 60 });
  expect(s.publishedToAlerted).toEqual({ median: 40 * 60, max: 130 * 60 });
  expect(s.futurePublished).toBe(0);
  expect(s.noPublishedAt).toEqual([]);
});

it('counts a posting without published_at only in first seen → alerted, and lists its ATS', async () => {
  await posting(0, 10, 20, { ats: 'lever' });
  await posting(null, 10, 50, { ats: 'bamboo' });
  await posting(null, 10, 50, { ats: 'bamboo' });

  const s = await lagStats(db, SINCE);

  expect(s.count).toBe(3);
  expect(s.publishedToSeen).toEqual({ median: 600, max: 600 });
  expect(s.seenToAlerted?.max).toBe(40 * 60);
  expect(s.noPublishedAt).toEqual([{ ats: 'bamboo', count: 2 }]);
});

it('leaves a future published_at out of the two publication intervals and counts it', async () => {
  await posting(0, 10, 20);
  await posting(30, 10, 20); // published after first seen

  const s = await lagStats(db, SINCE);

  expect(s.count).toBe(2);
  expect(s.futurePublished).toBe(1);
  expect(s.publishedToSeen).toEqual({ median: 600, max: 600 });
  expect(s.publishedToAlerted).toEqual({ median: 1200, max: 1200 });
  expect(s.seenToAlerted).toEqual({ median: 600, max: 600 });
  expect(s.noPublishedAt).toEqual([]);
});

it('leaves out D9 rows and rows alerted before the window', async () => {
  await posting(0, 10, 20);
  await posting(0, 10, 500, { baseline: true });
  await posting(-200, -190, -100); // alerted before SINCE

  const s = await lagStats(db, SINCE);

  expect(s.count).toBe(1);
  expect(s.seenToAlerted?.max).toBe(600);
});

it('leaves out a sent baseline posting of the backlog, which no longer has the D9 mark', async () => {
  await posting(0, 10, 20);
  await posting(0, 10, 50_000);
  await posting(null, 10, 50_000, { ats: 'bamboo' });
  await db.query('UPDATE postings SET baseline = true WHERE alerted_at = $1', [
    T(50_000),
  ]);

  const s = await lagStats(db, SINCE);

  expect(s.count).toBe(1);
  expect(s.seenToAlerted).toEqual({ median: 600, max: 600 });
  expect(s.noPublishedAt).toEqual([]);
});

it('gives zero and null when nothing was alerted', async () => {
  const s = await lagStats(db, SINCE);

  expect(s).toEqual({
    count: 0,
    publishedToSeen: null,
    seenToAlerted: null,
    publishedToAlerted: null,
    futurePublished: 0,
    noPublishedAt: [],
  });
});
