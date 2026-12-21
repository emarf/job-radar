import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import type { Posting } from './posting.ts';
import { syncCompany } from './sync.ts';

let db: pg.Client;
let companyId: number;

const DAY1 = new Date('2026-11-01T10:00:00Z');
const DAY2 = new Date('2026-11-02T10:00:00Z');
const DAY3 = new Date('2026-11-03T10:00:00Z');

function makePosting(
  atsJobId: string,
  overrides: Partial<Posting> = {},
): Posting {
  return {
    atsJobId,
    title: `Engineer ${atsJobId}`,
    location: 'Warsaw',
    remote: null,
    department: null,
    url: `https://example.com/jobs/${atsJobId}`,
    descriptionText: 'React and TypeScript',
    salaryText: null,
    publishedAt: null,
    ...overrides,
  };
}

async function postingRow(atsJobId: string) {
  const { rows } = await db.query(
    'SELECT first_seen_at, last_seen_at, closed_at FROM postings WHERE company_id = $1 AND ats_job_id = $2',
    [companyId, atsJobId],
  );
  return rows[0];
}

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  const { rows } = await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ('Test Co', 'greenhouse', 'test-co') RETURNING id",
  );
  companyId = rows[0].id;
});

afterEach(async () => {
  await db.query('ROLLBACK'); // each test leaves no data behind
  await db.end();
});

describe('syncCompany', () => {
  it('inserts everything as new on the first sync', async () => {
    const result = await syncCompany(
      db,
      companyId,
      [makePosting('a'), makePosting('b')],
      DAY1,
    );

    expect(result).toEqual({ new: 2, changed: 0, closed: 0 });
  });

  it('stores a posting listed twice in one fetch once', async () => {
    const result = await syncCompany(
      db,
      companyId,
      [makePosting('a'), makePosting('a', { title: 'Engineer a, edited' })],
      DAY1,
    );

    expect(result).toEqual({ new: 1, changed: 0, closed: 0 });
    const { rows } = await db.query(
      'SELECT title FROM postings WHERE company_id = $1',
      [companyId],
    );
    expect(rows).toEqual([{ title: 'Engineer a, edited' }]);
  });

  it('changes nothing on a resync with the same data, but updates last_seen_at', async () => {
    await syncCompany(db, companyId, [makePosting('a')], DAY1);

    const result = await syncCompany(db, companyId, [makePosting('a')], DAY2);

    expect(result).toEqual({ new: 0, changed: 0, closed: 0 });
    expect((await postingRow('a')).last_seen_at).toEqual(DAY2);
  });

  it('leaves an unchanged posting alone: a rewrite would leave its old copy as dead space', async () => {
    await syncCompany(db, companyId, [makePosting('a')], DAY1);
    // this transaction's own count, so other tests do not affect it
    const updates = async () =>
      (
        await db.query(
          "SELECT n_tup_upd::int AS n FROM pg_stat_xact_user_tables WHERE relname = 'postings'",
        )
      ).rows[0].n;
    const before = await updates();

    // the same time too, so last_seen_at has nothing to move either
    await syncCompany(db, companyId, [makePosting('a')], DAY1);

    expect((await updates()) - before).toBe(0);
  });

  it('counts an edited description as changed', async () => {
    await syncCompany(db, companyId, [makePosting('a')], DAY1);

    const edited = makePosting('a', {
      descriptionText: 'React, TypeScript and Node',
    });
    const result = await syncCompany(db, companyId, [edited], DAY2);

    expect(result).toEqual({ new: 0, changed: 1, closed: 0 });
  });

  it('closes a posting that is missing from the fetch', async () => {
    await syncCompany(
      db,
      companyId,
      [makePosting('a'), makePosting('b')],
      DAY1,
    );

    const result = await syncCompany(db, companyId, [makePosting('a')], DAY2);

    expect(result).toEqual({ new: 0, changed: 0, closed: 1 });
    expect((await postingRow('b')).closed_at).toEqual(DAY2);
  });

  it('stores the off-stack technologies a posting asks for', async () => {
    await syncCompany(
      db,
      companyId,
      [makePosting('ng', { descriptionText: 'Angular apps. Strong Angular.' })],
      DAY1,
    );

    const { rows } = await db.query(
      'SELECT needs FROM postings WHERE company_id = $1',
      [companyId],
    );
    expect(rows).toEqual([{ needs: ['Angular'] }]);
  });

  it('stores the role apart from the location, and drops by either', async () => {
    await syncCompany(
      db,
      companyId,
      [makePosting('pm', { title: 'Senior Product Manager' })],
      DAY1,
    );

    const { rows } = await db.query(
      `SELECT location_verdict, role_reason, verdict, verdict_reason FROM postings
       WHERE company_id = $1`,
      [companyId],
    );
    expect(rows).toEqual([
      {
        location_verdict: 'ok', // Warsaw: the location is still judged on its own
        role_reason: 'manager',
        verdict: 'drop',
        verdict_reason: 'role: manager',
      },
    ]);
  });

  it('stores the location verdict and reason', async () => {
    await syncCompany(
      db,
      companyId,
      [makePosting('a', { location: 'Remote - US', remote: true })],
      DAY1,
    );

    const { rows } = await db.query(
      'SELECT location_verdict, location_reason FROM postings WHERE company_id = $1',
      [companyId],
    );
    expect(rows[0]).toEqual({
      location_verdict: 'drop',
      location_reason: 'US location',
    });
  });

  it('counts a closed posting that reappears as new again', async () => {
    await syncCompany(db, companyId, [makePosting('a')], DAY1);
    await syncCompany(db, companyId, [], DAY2); // 'a' gets closed

    const result = await syncCompany(db, companyId, [makePosting('a')], DAY3);

    expect(result).toEqual({ new: 1, changed: 0, closed: 0 });
    const row = await postingRow('a');
    expect(row.closed_at).toBeNull();
    expect(row.first_seen_at).toEqual(DAY3);
  });

  it('makes a returning baseline posting new, so radar new shows it', async () => {
    await syncCompany(db, companyId, [makePosting('a')], DAY1);
    await db.query(
      'UPDATE postings SET baseline = true WHERE company_id = $1',
      [companyId],
    );
    await syncCompany(db, companyId, [], DAY2);

    await syncCompany(db, companyId, [makePosting('a')], DAY3);

    const { rows } = await db.query(
      'SELECT baseline FROM postings WHERE company_id = $1',
      [companyId],
    );
    expect(rows[0].baseline).toBe(false);
  });

  it('keeps an open baseline posting baseline on a resync', async () => {
    await syncCompany(db, companyId, [makePosting('a')], DAY1);
    await db.query(
      'UPDATE postings SET baseline = true WHERE company_id = $1',
      [companyId],
    );

    await syncCompany(db, companyId, [makePosting('a')], DAY2);

    const { rows } = await db.query(
      'SELECT baseline FROM postings WHERE company_id = $1',
      [companyId],
    );
    expect(rows[0].baseline).toBe(true);
  });

  it('updates the verdict when only the remote flag changes', async () => {
    const onsite = makePosting('a', { location: 'Kraków', remote: false });
    await syncCompany(db, companyId, [onsite], DAY1);

    const result = await syncCompany(
      db,
      companyId,
      [{ ...onsite, remote: true }],
      DAY2,
    );

    expect(result).toEqual({ new: 0, changed: 0, closed: 0 });
    const { rows } = await db.query(
      'SELECT remote, location_verdict FROM postings WHERE company_id = $1',
      [companyId],
    );
    expect(rows[0]).toEqual({ remote: true, location_verdict: 'ok' });
  });
  // spec 005-experience-fit D11: sync never writes the experience columns
  it('keeps the experience verdict, and the location rule stays above it', async () => {
    const pm = makePosting('pm', { title: 'Senior Product Manager' });
    await syncCompany(db, companyId, [pm], DAY1);
    await db.query(
      `UPDATE postings SET experience_verdict = 'fits', experience_reason = 'React',
         experience_at = $2, experience_source = 'check', experience_fingerprint = 'f'
       WHERE company_id = $1`,
      [companyId, DAY1],
    );
    const row = async () =>
      (
        await db.query(
          `SELECT experience_verdict, experience_reason, experience_at, experience_source,
                  experience_fingerprint, verdict
           FROM postings WHERE company_id = $1`,
          [companyId],
        )
      ).rows[0];
    const kept = {
      experience_verdict: 'fits',
      experience_reason: 'React',
      experience_at: DAY1,
      experience_source: 'check',
      experience_fingerprint: 'f',
    };
    expect(await row()).toEqual({ ...kept, verdict: 'ok' });

    await syncCompany(
      db,
      companyId,
      [{ ...pm, location: 'Remote - US', remote: true }],
      DAY2,
    );
    expect(await row()).toEqual({ ...kept, verdict: 'drop' });

    await syncCompany(db, companyId, [], DAY2);
    await syncCompany(db, companyId, [pm], DAY3);
    expect(await row()).toEqual({ ...kept, verdict: 'ok' });
  });
});
