import type pg from 'pg';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { connect } from './db.ts';

let db: pg.Client;

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});

afterEach(async () => {
  await db.query('ROLLBACK'); // each test leaves no data behind
  await db.end();
});

it('has the core tables', async () => {
  const { rows } = await db.query<{ table_name: string }>(
    "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'",
  );
  const names = rows.map((r) => r.table_name);
  expect(names).toEqual(
    expect.arrayContaining(['companies', 'postings', 'fetch_runs']),
  );
});

it('survives the loss of an idle connection; the next query rejects', async () => {
  const lost = await connect();
  const { rows } = await lost.query('SELECT pg_backend_pid() AS pid');
  // not events.once: it adds an 'error' listener and would hide the fault
  const ended = new Promise((resolve) => lost.once('end', resolve));
  await db.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
  await ended;
  await expect(lost.query('SELECT 1')).rejects.toThrow('not queryable');
  await lost.end();
});
