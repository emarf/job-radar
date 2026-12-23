import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listDigestCandidates, listFailingCompanies } from './digest.ts';

const NOW = new Date('2026-12-12T12:00:00Z');

let db: pg.Client;

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  // session copy: a test sees only its own check record
  await db.query(
    'CREATE TEMP TABLE check_record (LIKE public.check_record INCLUDING ALL)',
  );
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

async function company(name: string, active = true): Promise<number> {
  const { rows } = await db.query(
    'INSERT INTO companies (name, ats, board, active) VALUES ($1, $2, $1, $3) RETURNING id',
    [name, 'lever', active],
  );
  return rows[0].id;
}

async function posting(
  companyId: number,
  id: string,
  o: {
    verdict?: string;
    closed?: boolean;
    baseline?: boolean;
    alerted?: boolean;
    score?: number | null;
    seen?: string;
    hash?: string;
  } = {},
): Promise<number> {
  const seen = new Date(o.seen ?? '2026-12-10T12:00:00Z');
  const { rows } = await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location_verdict,
       first_seen_at, last_seen_at, closed_at, baseline, alerted_at)
     VALUES ($1, $2, $2, 'https://x/' || $2, $3, $4, $5, $5, $6, $7, $8) RETURNING id`,
    [
      companyId,
      id,
      o.hash ?? 'h',
      o.verdict ?? 'ok',
      seen,
      o.closed ? seen : null,
      o.baseline ?? false,
      o.alerted ? seen : null,
    ],
  );
  if (o.score != null)
    await db.query(
      "INSERT INTO matches (posting_id, profile_version, score, top_fact_ids) VALUES ($1, 'v1', $2, '{}')",
      [rows[0].id, o.score],
    );
  return rows[0].id;
}

const titles = async () =>
  (await listDigestCandidates(db, 'v1', NOW)).map((p) => p.title);

describe('listDigestCandidates', () => {
  it('holds an ok posting and returns its fields', async () => {
    const c = await company('Acme');
    const id = await posting(c, 'a', { score: 0.8 });

    const [p] = await listDigestCandidates(db, 'v1', NOW);

    expect(p).toMatchObject({
      id,
      company: 'Acme',
      title: 'a',
      url: 'https://x/a',
      score: 0.8,
      publishedAt: null,
      ats: 'lever',
      board: 'Acme',
      atsJobId: 'a',
    });
    expect(p.firstSeenAt).toEqual(new Date('2026-12-10T12:00:00Z'));
  });

  it('leaves out unclear, drop, baseline, closed and alerted postings', async () => {
    const c = await company('Acme');
    await posting(c, 'unclear', { verdict: 'unclear' });
    await posting(c, 'drop', { verdict: 'drop' });
    await posting(c, 'base', { baseline: true });
    await posting(c, 'closed', { closed: true });
    await posting(c, 'alerted', { alerted: true });
    await posting(c, 'fine');

    expect(await titles()).toEqual(['fine']);
  });

  it('leaves out postings of an inactive company', async () => {
    await posting(await company('Off', false), 'a');

    expect(await titles()).toEqual([]);
  });

  it('keeps an alerted posting out after its hash changes', async () => {
    const id = await posting(await company('Acme'), 'a', { alerted: true });
    await db.query("UPDATE postings SET content_hash = 'new' WHERE id = $1", [
      id,
    ]);

    expect(await titles()).toEqual([]);
  });

  it('lists a posting without a score last', async () => {
    const c = await company('Acme');
    await posting(c, 'none', { seen: '2026-12-12T12:00:00Z' });
    await posting(c, 'low', { score: 0.2 });
    await posting(c, 'high', { score: 0.9 });

    expect(await titles()).toEqual(['high', 'low', 'none']);
  });

  it('breaks score ties by newest first seen, then id', async () => {
    const c = await company('Acme');
    await posting(c, 'old', { score: 0.5, seen: '2026-12-09T00:00:00Z' });
    await posting(c, 'new1', { score: 0.5, seen: '2026-12-11T00:00:00Z' });
    await posting(c, 'new2', { score: 0.5, seen: '2026-12-11T00:00:00Z' });

    expect(await titles()).toEqual(['new1', 'new2', 'old']);
  });

  // spec 001-apply-early FR-001 (2026-12-23)
  it('puts 14 days first, then the rest, then the rest; by score inside', async () => {
    const c = await company('Acme');
    const DAY = 86_400_000;
    const add = async (
      title: string,
      score: number,
      days: number,
      published = true,
    ) => {
      const at = new Date(NOW.getTime() - days * DAY);
      const id = await posting(c, title, { score, seen: at.toISOString() });
      if (published)
        await db.query('UPDATE postings SET published_at = $2 WHERE id = $1', [
          id,
          at,
        ]);
    };
    await add('mid90', 0.6, 90);
    await add('mid15', 0.7, 15);
    await add('new14', 0.2, 14);
    await add('new1', 0.3, 1);
    await add('seenNew', 0.1, 2, false);
    await add('seenLongAgo', 0.5, 80, false);

    expect(await titles()).toEqual([
      'new1',
      'new14',
      'seenNew',
      'mid15',
      'mid90',
      'seenLongAgo',
    ]);
  });

  // spec 001-apply-early FR-001 (2026-12-23)
  it.each([
    ['before the first check', false],
    ['after the first check', true],
  ])('holds nothing over 90 days, %s', async (_, checked) => {
    if (checked)
      await db.query('INSERT INTO check_record (first_check_at) VALUES ($1)', [
        NOW,
      ]);
    const c = await company('Acme');
    const limit = NOW.getTime() - 90 * 86_400_000;
    const edge = new Date(limit);
    const over = new Date(limit - 60_000);
    const add = async (
      title: string,
      seen: Date,
      published: Date | null,
      baseline = false,
    ) => {
      const id = await posting(c, title, {
        seen: seen.toISOString(),
        baseline,
      });
      await db.query(
        `UPDATE postings SET published_at = $2, experience_verdict = 'fits', experience_reason = 'you said yes',
           experience_at = now(), experience_source = 'owner' WHERE id = $1`,
        [id, published],
      );
    };
    await add('published-in', NOW, edge);
    await add('published-over', NOW, over);
    await add('seen-in', edge, null);
    await add('seen-over', over, null);
    await add('backlog-in', NOW, edge, true);
    await add('backlog-over', NOW, over, true);

    expect((await titles()).sort()).toEqual([
      'backlog-in',
      'published-in',
      'seen-in',
    ]);
  });

  it('ignores scores of another profile version', async () => {
    const id = await posting(await company('Acme'), 'a');
    await db.query(
      "INSERT INTO matches (posting_id, profile_version, score, top_fact_ids) VALUES ($1, 'v0', 0.9, '{}')",
      [id],
    );

    expect((await listDigestCandidates(db, 'v1', NOW))[0].score).toBeNull();
  });
});

// spec 005-experience-fit D4, D19 (2026-12-23)
describe('send only after the check', () => {
  const seed = async () => {
    const c = await company('Acme');
    for (const [key, verdict] of [
      ['fits', 'fits'],
      ['unsure', 'unsure'],
      ['unchecked', null],
    ] as const) {
      const id = await posting(c, key);
      if (verdict)
        await db.query(
          `UPDATE postings SET experience_verdict = $2, experience_reason = 'why',
             experience_at = now(), experience_source = 'check' WHERE id = $1`,
          [id, verdict],
        );
    }
  };

  it('works as before while no first check is recorded', async () => {
    await seed();
    await db.query("INSERT INTO check_record (eval) VALUES ('{}')");

    expect((await titles()).sort()).toEqual(['fits', 'unchecked', 'unsure']);
  });

  it('holds only "fits" after the first check', async () => {
    await seed();
    await db.query('INSERT INTO check_record (first_check_at) VALUES (now())');

    expect(await titles()).toEqual(['fits']);
  });
});

describe('listFailingCompanies', () => {
  let t = 0;
  async function run(companyId: number, status: 'ok' | 'error') {
    t += 1;
    await db.query(
      `INSERT INTO fetch_runs (company_id, started_at, finished_at, status)
       VALUES ($1, $2, $2, $3)`,
      [companyId, new Date(Date.UTC(2026, 11, 1, 0, t)), status],
    );
  }

  it('is absent with 2 failures and present with 3', async () => {
    const c = await company('Acme');
    await run(c, 'error');
    await run(c, 'error');
    expect(await listFailingCompanies(db)).toEqual([]);

    await run(c, 'error');
    expect(await listFailingCompanies(db)).toEqual([
      { name: 'Acme', failures: 3 },
    ]);
  });

  it('resets on an ok run and counts only errors after it', async () => {
    const c = await company('Acme');
    for (let i = 0; i < 4; i++) await run(c, 'error');
    await run(c, 'ok');
    await run(c, 'error');
    await run(c, 'error');
    expect(await listFailingCompanies(db)).toEqual([]);

    await run(c, 'error');
    expect(await listFailingCompanies(db)).toEqual([
      { name: 'Acme', failures: 3 },
    ]);
  });

  it('leaves out an inactive company', async () => {
    const c = await company('Off', false);
    for (let i = 0; i < 3; i++) await run(c, 'error');

    expect(await listFailingCompanies(db)).toEqual([]);
  });

  it('counts manual runs (same table, same rows) and sorts most failures first', async () => {
    const a = await company('A');
    const b = await company('B');
    for (let i = 0; i < 3; i++) await run(a, 'error');
    for (let i = 0; i < 5; i++) await run(b, 'error');

    expect(await listFailingCompanies(db)).toEqual([
      { name: 'B', failures: 5 },
      { name: 'A', failures: 3 },
    ]);
  });
});

describe('migration 0010', () => {
  it('marks every existing posting as alerted baseline', async () => {
    const sql = readFileSync(
      new URL('../../db/migrations/0010_alerted_at.sql', import.meta.url),
      'utf8',
    );
    const [up, down] = sql
      .split('-- Down Migration')
      .map((s) => s.replace('-- Up Migration', ''));
    // Session copy: Down/Up run on pg_temp.postings, so the shared table takes no DDL lock.
    await db.query(
      'CREATE TEMP TABLE postings (LIKE public.postings INCLUDING ALL)',
    );
    await db.query(down);
    const c = await company('migration-0010-test');
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash,
         first_seen_at, last_seen_at)
       VALUES ($1, 'a', 'a', 'u', 'h', now(), now()), ($1, 'b', 'b', 'u', 'h', now(), now())`,
      [c],
    );

    await db.query(up);

    const { rows } = await db.query(
      'SELECT alerted_at IS NOT NULL AS alerted, alert_baseline FROM postings',
    );
    expect(rows).toEqual([
      { alerted: true, alert_baseline: true },
      { alerted: true, alert_baseline: true },
    ]);
  });
});

// spec 005-experience-fit D20, FR-008
describe('fitReason', () => {
  const check = (id: number, verdict: string) =>
    db.query(
      `UPDATE postings SET experience_verdict = $2, experience_reason = 'why',
         experience_at = now(), experience_source = 'owner' WHERE id = $1`,
      [id, verdict],
    );

  it('is the reason of a "fits" verdict only', async () => {
    const c = await company('Acme');
    await check(await posting(c, 'fits'), 'fits');
    await check(await posting(c, 'unsure'), 'unsure');
    await check(await posting(c, 'no'), 'no');
    await posting(c, 'unchecked');

    const got = (await listDigestCandidates(db, 'v1', NOW))
      .map((p) => [p.title, p.fitReason])
      .sort();

    expect(got).toEqual([
      ['fits', 'why'],
      ['unchecked', null],
      ['unsure', null],
    ]);
  });
});
