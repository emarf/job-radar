import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './api.ts';
import { connect } from '../db.ts';

describe('postings API', () => {
  let db: pg.Client;
  let app: FastifyInstance;

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    // 25 open postings in groups that share a first_seen_at (n / 5 → 4, 5, 5, 5, 5, 1), so the cursor must break ties by id
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash,
         location_verdict, first_seen_at, last_seen_at)
       SELECT $1, 'job-' || n, 'Job ' || n, 'https://x/' || n, 'h', 'ok',
              timestamptz '2026-11-01' + (n / 5) * interval '1 hour',
              timestamptz '2026-11-01'
       FROM generate_series(1, 25) n`,
      [rows[0].id],
    );
    app = buildApp(db);
  });

  afterEach(async () => {
    await app.close();
    await db.query('ROLLBACK');
    await db.end();
  });

  it('pages through every posting once, newest first', async () => {
    const first = await app.inject('/postings');
    expect(first.statusCode).toBe(200);
    const page1 = first.json();
    expect(page1.items).toHaveLength(20);
    expect(page1.nextCursor).toEqual(expect.any(String));

    const second = await app.inject(`/postings?cursor=${page1.nextCursor}`);
    const page2 = second.json();
    expect(page2.items).toHaveLength(5);
    expect(page2.nextCursor).toBeNull();

    const ids = [...page1.items, ...page2.items].map((p) => p.id);
    expect(new Set(ids).size).toBe(25);
    const seen = [...page1.items, ...page2.items].map((p) => p.firstSeenAt);
    expect(seen).toEqual([...seen].sort().reverse());
  });

  it('returns one posting by id, 404 for an unknown one', async () => {
    const { items } = (await app.inject('/postings?limit=1')).json();
    const found = await app.inject(`/postings/${items[0].id}`);
    expect(found.statusCode).toBe(200);
    expect(found.json()).toMatchObject({ id: items[0].id, company: 'Test Co' });

    const missing = await app.inject('/postings/999999999');
    expect(missing.statusCode).toBe(404);
  });

  it('lists scored postings best first at /matches', async () => {
    await db.query(
      `INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
       SELECT id, 'v1', random(), '{}' FROM postings WHERE company_id =
         (SELECT id FROM companies WHERE board = 'test-co')`,
    );

    const res = await app.inject('/matches?version=v1&limit=5');
    expect(res.statusCode).toBe(200);
    const scores = res.json().items.map((m: { score: number }) => m.score);
    expect(scores).toHaveLength(5);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('lists no postings of inactive companies', async () => {
    await db.query(
      "UPDATE companies SET active = false WHERE board = 'test-co'",
    );

    expect((await app.inject('/postings')).json().items).toEqual([]);
  });

  it.each([
    '/postings?limit=101',
    '/postings?limit=0',
    '/postings?cursor=garbage',
    `/postings?cursor=${Buffer.from('["not a date",1]').toString('base64url')}`,
    '/postings?since=2days',
    '/postings?since=99999999999w',
    '/postings/99999999999',
  ])('rejects %s with 400', async (url) => {
    const res = await app.inject(url);
    expect(res.statusCode).toBe(400);
  });
});
