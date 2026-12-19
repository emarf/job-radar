import type pg from 'pg';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { replaceAppliedRows } from '../collect/applied-store.ts';
import { connect } from '../db.ts';
import { listAppliedRows } from './applied.ts';

let db: pg.Client;

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

// spec 003-applied-filter D8: `position` order breaks ties, so the list keeps the read order.
it('lists rows in read order with the date as YYYY-MM-DD text', async () => {
  const rows = ['Z', 'A', 'M'].map((company) => ({
    company,
    role: 'r',
    postingUrl: '',
    status: null,
    appliedOn: '2026-01-05',
  }));
  await replaceAppliedRows(db, rows, new Date('2026-12-18T12:00:00Z'));
  expect(await listAppliedRows(db)).toEqual(rows);
});
