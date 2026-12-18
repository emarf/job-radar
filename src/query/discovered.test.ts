import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { isBlocked, listActiveDiscovered } from './discovered.ts';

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
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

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
    [name, board, state, daysAgo(200), endedAt],
  );
}

async function hand(name: string, board: string, active = true) {
  await db.query(
    "INSERT INTO companies (name, ats, board, active) VALUES ($1, 'lever', $2, $3)",
    [name, board, active],
  );
}

const blocked = (name: string, board: string) =>
  isBlocked(db, { name, ats: 'lever', board }, NOW);

describe('listActiveDiscovered', () => {
  it('returns active rows only, with null notes', async () => {
    await discovered(db, 'Acme', 'acme', 'active');
    await discovered(db, 'Gone', 'gone', 'dropped', daysAgo(5));
    await discovered(db, 'Out', 'out', 'removed', daysAgo(5));
    await discovered(db, 'Yml', 'yml', 'listed', daysAgo(5));
    expect(await listActiveDiscovered(db)).toEqual([
      { name: 'Acme', ats: 'lever', board: 'acme', notes: null },
    ]);
  });
});

describe('listActiveDiscovered unsupported ats', () => {
  it('skips an active row whose ats has no adapter', async () => {
    await discovered(db, 'Acme', 'acme', 'active');
    await db.query(
      "UPDATE discovered_companies SET ats = 'nope' WHERE board = 'acme'",
    );
    await discovered(db, 'Ok', 'ok', 'active');
    expect((await listActiveDiscovered(db)).map((c) => c.board)).toEqual([
      'ok',
    ]);
  });
});

describe('isBlocked (spec 002-more-companies B4)', () => {
  it('blocks a hand-list company by board and by name in other case', async () => {
    await hand('Hand Co', 'hand-co');
    expect(await blocked('Other', 'hand-co')).toBe(true);
    expect(await blocked('  HAND co ', 'elsewhere')).toBe(true);
  });

  it('blocks a company once in companies.yaml (inactive row, no discovered row)', async () => {
    await hand('Old Co', 'old-co', false);
    expect(await blocked('Old Co', 'old-co')).toBe(true);
  });

  it('blocks removed, active and listed', async () => {
    await discovered(db, 'Rem', 'rem', 'removed', daysAgo(400));
    await discovered(db, 'Act', 'act', 'active');
    await discovered(db, 'Lis', 'lis', 'listed', daysAgo(400));
    expect(await blocked('Rem', 'rem')).toBe(true);
    expect(await blocked('act', 'x')).toBe(true);
    expect(await blocked('Lis', 'lis')).toBe(true);
  });

  it('blocks a drop 30 days ago, frees it 91 days ago', async () => {
    await discovered(db, 'Recent', 'recent', 'dropped', daysAgo(30));
    await discovered(db, 'Old', 'old', 'dropped', daysAgo(91));
    expect(await blocked('Recent', 'recent')).toBe(true);
    expect(await blocked('Old', 'old')).toBe(false);
  });

  it('does not block an unknown company', async () => {
    expect(await blocked('New', 'new')).toBe(false);
  });

  it('does not block a company whose companies row belongs to an old drop', async () => {
    // the fetched company of a dropped discovered row has a companies row; only the discovered row decides
    await discovered(db, 'Old', 'old', 'dropped', daysAgo(91));
    await hand('Old', 'old', false);
    expect(await blocked('Old', 'old')).toBe(false);
  });
});
