import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listNewPostings, parseSince } from './new-postings.ts';

const NOW = new Date('2026-11-10T12:00:00Z');

describe('parseSince', () => {
  it.each([
    ['12h', '2026-11-10T00:00:00.000Z'],
    ['2d', '2026-11-08T12:00:00.000Z'],
    ['1w', '2026-11-03T12:00:00.000Z'],
  ])('%s → %s', (value, expected) => {
    expect(parseSince(value, NOW).toISOString()).toBe(expected);
  });

  it('rejects anything else', () => {
    expect(() => parseSince('2 days', NOW)).toThrow('--since must look like');
  });
});

describe('listNewPostings', () => {
  let db: pg.Client;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    // ok and drop seen yesterday, unclear seen a week ago, one ok already closed, one ok from a first fetch
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash,
         location_verdict, first_seen_at, last_seen_at, closed_at, baseline)
       VALUES ($1, 'ok', 'OK job', 'https://x/1', 'h', 'ok', $2, $2, NULL, false),
              ($1, 'drop', 'Dropped job', 'https://x/2', 'h', 'drop', $2, $2, NULL, false),
              ($1, 'old', 'Old job', 'https://x/3', 'h', 'unclear', $3, $3, NULL, false),
              ($1, 'closed', 'Closed job', 'https://x/4', 'h', 'ok', $2, $2, $2, false),
              ($1, 'base', 'Baseline job', 'https://x/5', 'h', 'ok', $2, $2, NULL, true)`,
      [
        rows[0].id,
        new Date('2026-11-09T12:00:00Z'),
        new Date('2026-11-03T12:00:00Z'),
      ],
    );
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  it('hides drop, closed, baseline and older postings by default', async () => {
    const postings = await listNewPostings(db, parseSince('2d', NOW), false);

    expect(postings.map((p) => p.title)).toEqual(['OK job']);
  });

  it('returns ats, board and atsJobId for the applied match', async () => {
    const [p] = await listNewPostings(db, parseSince('2d', NOW), false);

    expect([p.ats, p.board, p.atsJobId]).toEqual(['lever', 'test-co', 'ok']);
  });

  it('shows drop with includeDropped, ok first', async () => {
    const postings = await listNewPostings(db, parseSince('2d', NOW), true);

    expect(postings.map((p) => p.title)).toEqual(['OK job', 'Dropped job']);
  });

  it('hides postings of inactive companies', async () => {
    await db.query(
      "UPDATE companies SET active = false WHERE board = 'test-co'",
    );

    expect(await listNewPostings(db, parseSince('2d', NOW), true)).toEqual([]);
  });

  it('puts the best score first with sortByScoreOf, unscored last', async () => {
    const { rows } = await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash,
         location_verdict, first_seen_at, last_seen_at, baseline)
       SELECT company_id, 'ok2', 'Second OK job', 'https://x/6', 'h', 'unclear',
              first_seen_at, last_seen_at, false
       FROM postings WHERE ats_job_id = 'ok' RETURNING id`,
    );
    await db.query(
      `INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
       VALUES ($1, 'v1', 0.9, '{}')`,
      [rows[0].id],
    );

    const postings = await listNewPostings(
      db,
      parseSince('2d', NOW),
      false,
      'v1',
    );
    expect(postings.map((p) => [p.title, p.score])).toEqual([
      ['Second OK job', 0.9],
      ['OK job', null],
    ]);
  });
});
