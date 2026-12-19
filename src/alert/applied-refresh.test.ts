import { mkdirSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listAppliedRows } from '../query/applied.ts';
import { connect } from '../db.ts';
import { refreshApplied, type RefreshDeps } from './applied-refresh.ts';
import { readState, writeState } from './state.ts';

const fx = (n: string) => readFileSync(`test/fixtures/${n}`, 'utf8');
const ENV = {
  NOTION_TOKEN: 'secret_abc',
  NOTION_DATA_SOURCE_ID: '11111111-2222-3333-4444-555566667777',
};
const T = new Date('2026-12-18T10:00:00Z');

let db: pg.Client;
let dir: string;
let calls: number;
let answer: (n: number) => Response;
const fetchFn = (async () => {
  calls++;
  return answer(calls);
}) as unknown as typeof fetch;
const happy = (n: number) =>
  new Response(
    fx(
      n === 1
        ? 'notion-schema.json'
        : n === 2
          ? 'notion-page-1.json'
          : 'notion-page-2.json',
    ),
  );
const deps = (o: Partial<RefreshDeps> = {}): RefreshDeps => ({
  env: ENV,
  fetch: fetchFn,
  now: () => T,
  folder: dir,
  withTransaction: (tx, fn) => fn(tx),
  ...o,
});
let errors: string[];

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  dir = mkdtempSync(join(tmpdir(), 'radar-refresh-'));
  calls = 0;
  answer = happy;
  errors = [];
  vi.spyOn(console, 'error').mockImplementation(
    (m) => void errors.push(String(m)),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db.query('ROLLBACK');
  await db.end();
});

describe('refreshApplied', () => {
  it('off: no request, state untouched', async () => {
    writeState(dir, { lastResult: 'ok' });
    expect(await refreshApplied(db, deps({ env: {} }))).toEqual({
      status: 'off',
    });
    expect(calls).toBe(0);
    expect(readState(dir)).toEqual({ lastResult: 'ok' });
  });

  it('ok: stores the copy and writes state', async () => {
    const r = await refreshApplied(db, deps());
    expect(r.status).toBe('ok');
    expect((await listAppliedRows(db)).length).toBe(4);
    expect(readState(dir).notion).toEqual({
      at: T.toISOString(),
      result: 'ok',
      lastOkAt: T.toISOString(),
      rows: 4,
    });
  });

  it('failed read: keeps old copy, lastOkAt and rows; fixed stderr line; no token anywhere', async () => {
    await refreshApplied(db, deps());
    answer = () => new Response('x', { status: 401 });
    const later = new Date('2026-12-18T11:00:00Z');
    expect(await refreshApplied(db, deps({ now: () => later }))).toEqual({
      status: 'failed',
    });
    expect(readState(dir).notion).toEqual({
      at: later.toISOString(),
      result: 'failed',
      lastOkAt: T.toISOString(),
      rows: 4,
      reason: 'http',
      httpStatus: 401,
    });
    expect((await listAppliedRows(db)).length).toBe(4);
    expect(errors).toEqual(['Notion read failed (http)']);
    for (const f of readdirSync(dir))
      expect(readFileSync(join(dir, f), 'utf8')).not.toContain('secret_abc');
  });

  it('failed first read: lastOkAt and rows are null', async () => {
    answer = () => new Response('not json');
    await refreshApplied(db, deps());
    expect(readState(dir).notion).toMatchObject({
      result: 'failed',
      lastOkAt: null,
      rows: null,
      reason: 'body',
    });
  });

  it('a failing store counts as a failed read and never throws', async () => {
    const r = await refreshApplied(
      db,
      deps({
        withTransaction: async () => Promise.reject(new Error('db secret_abc')),
      }),
    );
    expect(r).toEqual({ status: 'failed' });
    expect(readState(dir).notion).toMatchObject({
      result: 'failed',
      reason: 'store',
    });
    expect(errors).toEqual(['Notion read failed (store)']);
    expect(errors[0]).not.toContain('secret_abc');
  });

  it('a state write failure after a good read keeps the rows', async () => {
    mkdirSync(join(dir, 'state.json')); // the rename onto a folder throws
    const r = await refreshApplied(db, deps());
    expect(r.status).toBe('ok');
    expect(r.status === 'ok' && r.rows.length).toBe(4);
    expect((await listAppliedRows(db)).length).toBe(4);
    expect(errors).toEqual([]);
  });
});
