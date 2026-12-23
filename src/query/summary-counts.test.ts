import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import { listNewPostings } from './new-postings.ts';
import { countWindow, listWindowFit } from './summary-counts.ts';

const START = new Date('2026-12-21T10:00:00Z');
const END = new Date('2026-12-21T11:00:00Z');
const INSIDE = new Date('2026-12-21T10:30:00Z');

describe('summary-counts (spec 004-hourly-summary D5, FR-005, SC-003)', () => {
  let db: pg.Client;
  let companyId: number;

  async function add(
    job: string,
    o: {
      loc?: string;
      role?: string | null;
      seen?: Date;
      closed?: Date | null;
      baseline?: boolean;
      company?: number;
    } = {},
  ) {
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash,
         location_verdict, role_reason, first_seen_at, last_seen_at, closed_at, baseline)
       VALUES ($1, $2, $3, $4, 'h', $5, $6, $7, $7, $8, $9)`,
      [
        o.company ?? companyId,
        job,
        `Title ${job}`,
        `https://x/${job}`,
        o.loc ?? 'ok',
        o.role ?? null,
        o.seen ?? INSIDE,
        o.closed ?? null,
        o.baseline ?? false,
      ],
    );
  }

  beforeEach(async () => {
    db = await connect();
    await db.query('BEGIN');
    const { rows } = await db.query(
      "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'lever', 'test-co') RETURNING id",
    );
    companyId = rows[0].id;
  });

  afterEach(async () => {
    await db.query('ROLLBACK');
    await db.end();
  });

  // spec 001-apply-early FR-001 (2026-12-23)
  it('leaves out the postings over 30 days, so "fit" promises none of them', async () => {
    const limit = END.getTime() - 30 * 86_400_000;
    await add('in');
    await add('over');
    await db.query(
      "UPDATE postings SET published_at = CASE ats_job_id WHEN 'in' THEN $1::timestamptz ELSE $2::timestamptz END WHERE company_id = $3",
      [new Date(limit), new Date(limit - 60_000), companyId],
    );

    expect(await countWindow(db, START, END)).toMatchObject({
      total: 1,
      fit: 1,
    });
    expect(
      (await listWindowFit(db, START, END)).map((p) => p.atsJobId),
    ).toEqual(['in']);
  });

  it('is all zeros for an empty window', async () => {
    expect(await countWindow(db, START, END)).toEqual({
      total: 0,
      location: 0,
      role: 0,
      experience: 0,
      unclear: 0,
      fit: 0,
    });
  });

  it('buckets by verdict; a posting dropped by both rules counts once, as role', async () => {
    await add('fit');
    await add('unclear', { loc: 'unclear' });
    await add('loc', { loc: 'drop' });
    await add('role', { role: 'manager' });
    await add('both', { loc: 'drop', role: 'manager' });

    expect(await countWindow(db, START, END)).toEqual({
      total: 5,
      location: 1,
      role: 2,
      experience: 0,
      unclear: 1,
      fit: 1,
    });
  });

  // spec 005-experience-fit D21
  it('counts a posting that the check rejected as experience only', async () => {
    await add('rejected');
    await add('rejectedRole', { role: 'manager' });
    await add('loc', { loc: 'drop' });
    await add('found', { role: 'manager' });
    await db.query(
      `UPDATE postings SET experience_verdict = CASE ats_job_id WHEN 'found' THEN 'fits' ELSE 'no' END,
         experience_reason = 'why', experience_at = now(), experience_source = 'owner'
       WHERE company_id = $1`,
      [companyId],
    );

    expect(await countWindow(db, START, END)).toEqual({
      total: 4,
      location: 1,
      role: 0,
      experience: 2,
      unclear: 0,
      fit: 1,
    });
  });

  it('skips baseline, closed and inactive-company postings', async () => {
    const other = await db.query(
      "INSERT INTO companies (name, ats, board, active) VALUES ('Gone Co', 'lever', 'gone', false) RETURNING id",
    );
    await add('base', { baseline: true });
    await add('closed', { closed: INSIDE });
    await add('inactive', { company: other.rows[0].id });

    expect((await countWindow(db, START, END)).total).toBe(0);
    expect(await listWindowFit(db, START, END)).toEqual([]);
  });

  it('excludes first_seen_at = start, includes first_seen_at = end', async () => {
    await add('atStart', { seen: START });
    await add('atEnd', { seen: END });
    await add('after', { seen: new Date(END.getTime() + 1) });

    expect((await countWindow(db, START, END)).total).toBe(1);
    expect(
      (await listWindowFit(db, START, END)).map((p) => p.atsJobId),
    ).toEqual(['atEnd']);
  });

  it('counts a closed posting that came back in the window of its return', async () => {
    await add('back', { seen: new Date('2026-12-01T00:00:00Z') });
    await db.query(
      "UPDATE postings SET first_seen_at = $1, closed_at = NULL WHERE ats_job_id = 'back'",
      [INSIDE],
    );

    expect((await countWindow(db, START, END)).fit).toBe(1);
  });

  it('listWindowFit returns the fit postings with the matchApplied fields', async () => {
    await add('fit');
    await add('loc', { loc: 'drop' });
    await add('unclear', { loc: 'unclear' });

    expect(await listWindowFit(db, START, END)).toEqual([
      {
        company: 'Test Co',
        title: 'Title fit',
        url: 'https://x/fit',
        ats: 'lever',
        board: 'test-co',
        atsJobId: 'fit',
      },
    ]);
  });

  it('agrees with listNewPostings (parity, SC-003)', async () => {
    await add('fit1');
    await add('fit2', { seen: END });
    await add('unclear', { loc: 'unclear' });
    await add('loc', { loc: 'drop' });
    await add('role', { role: 'manager' });
    await add('both', { loc: 'drop', role: 'manager' });
    await add('atStart', { seen: START });
    await add('base', { baseline: true });
    await add('closed', { closed: INSIDE });

    const counts = await countWindow(db, START, END);
    const listed = (await listNewPostings(db, START, true)).filter(
      (p) => p.firstSeenAt.getTime() > START.getTime(),
    );
    const n = (v: string, r?: boolean) =>
      listed.filter(
        (p) =>
          p.verdict === v &&
          (r === undefined || p.reason.startsWith('role: ') === r),
      ).length;

    expect(counts).toEqual({
      total: listed.length,
      experience: 0,
      fit: n('ok'),
      unclear: n('unclear'),
      role: n('drop', true),
      location: n('drop', false),
    });
    expect(counts.total).toBe(
      counts.location + counts.role + counts.unclear + counts.fit,
    );
  });
});
