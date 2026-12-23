import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import {
  countUnchecked,
  getExperience,
  listEvalItems,
  listHardCases,
  listLabelCandidates,
  listNewToCheck,
  listOpenQuestions,
  listRecheck,
  readCheckRecord,
} from './experience.ts';

let db: pg.Client;
let companyId: number;

// local times: "14 days before" is a calendar statement
const NOW = new Date(2026, 11, 22, 10, 0);
const day = (d: number, h = 12) => new Date(2026, 11, d, h, 0);

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  // session copies: selections see only this test's rows, and writes and migration DDL lock nothing shared
  for (const t of ['companies', 'postings', 'labels', 'check_record'])
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
  companyId = await company('Acme');
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

async function company(name: string, active = true): Promise<number> {
  const { rows } = await db.query(
    "INSERT INTO companies (name, ats, board, active) VALUES ($1, 'lever', $1, $2) RETURNING id",
    [name, active],
  );
  return rows[0].id;
}

type Opts = {
  company?: number;
  seen?: Date;
  closed?: boolean;
  baseline?: boolean;
  location?: string;
  role?: string | null;
  experience?: 'fits' | 'no' | 'unsure';
  source?: 'check' | 'owner';
  fingerprint?: string | null;
  at?: Date;
  marked?: boolean; // by migration 0010: alerted_at and alert_baseline
};

async function posting(key: string, o: Opts = {}): Promise<number> {
  const seen = o.seen ?? day(20);
  const source = o.experience ? (o.source ?? 'check') : null;
  const { rows } = await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location, location_verdict,
       role_reason, first_seen_at, last_seen_at, closed_at, baseline,
       experience_verdict, experience_reason, experience_at, experience_source, experience_fingerprint)
     VALUES ($1, $2, $2, 'https://x/' || $2, 'h', 'Warsaw', $3, $4, $5, $5, $6, $7, $8, $9, $10, $11, $12)
     RETURNING id`,
    [
      o.company ?? companyId,
      key,
      o.location ?? 'ok',
      o.role ?? null,
      seen,
      o.closed ? seen : null,
      o.baseline ?? false,
      o.experience ?? null,
      o.experience ? `why ${key}` : null,
      o.experience ? (o.at ?? NOW) : null,
      source,
      source === 'check' ? (o.fingerprint ?? 'old') : null,
    ],
  );
  if (o.marked)
    await db.query(
      'UPDATE postings SET alerted_at = $2, alert_baseline = true WHERE id = $1',
      [rows[0].id, day(18)],
    );
  return rows[0].id;
}

async function label(
  id: number,
  value: 'fit' | 'no',
  origin: string | null,
  created = day(21),
) {
  await db.query(
    'INSERT INTO labels (posting_id, label, origin, created_at) VALUES ($1, $2, $3, $4)',
    [id, value, origin, created],
  );
}

const titles = (rows: { title: string }[]) => rows.map((r) => r.title);

// one posting of each kind that no open selection takes
async function excluded(o: Opts = {}) {
  const off = await company('Off', false);
  await posting('loc-drop', { ...o, location: 'drop' });
  await posting('closed', { ...o, closed: true });
  await posting('inactive', { ...o, company: off });
}

describe('listNewToCheck', () => {
  it('takes unchecked ok and unclear postings of the last 14 days, newest first', async () => {
    await posting('old', { seen: day(8, 9) });
    await posting('edge', { seen: day(8, 10) });
    await posting('new', { seen: day(21), role: 'platform' });
    await excluded();
    await posting('unclear', { location: 'unclear', seen: day(19) });
    await posting('checked', { experience: 'no' });

    const rows = await listNewToCheck(db, NOW);

    expect(titles(rows)).toEqual(['new', 'unclear', 'edge']);
    expect(rows[0]).toEqual({
      id: expect.any(Number),
      company: 'Acme',
      title: 'new',
      location: 'Warsaw',
      department: null,
      salary: null,
      description: '',
      url: 'https://x/new',
      roleReason: 'platform',
    });
    expect(await countUnchecked(db, NOW)).toBe(rows.length);
  });

  // spec 005-experience-fit D12 (2026-12-22)
  it('also takes the never-sent backlog, baseline or not, of any age', async () => {
    const old = { seen: day(1), marked: true };
    await posting('old', old);
    await posting('old-baseline', { ...old, baseline: true });
    await excluded(old);
    await posting('title', { ...old, baseline: true, role: 'manager' });
    await posting('unclear', { ...old, location: 'unclear' });
    await posting('checked', { ...old, experience: 'fits' });

    const rows = await listNewToCheck(db, NOW);

    expect(titles(rows).sort()).toEqual(['old', 'old-baseline', 'unclear']);
    expect(await countUnchecked(db, NOW)).toBe(rows.length);
  });

  // spec 005-experience-fit D12 (2026-12-23): a standing rule, for every company
  it('takes the never-sent baseline postings of any age, without a title reason', async () => {
    const old = { seen: day(1), baseline: true };
    await posting('ok', old);
    await posting('unclear', { ...old, location: 'unclear' });
    await excluded(old);
    await posting('title', { ...old, role: 'manager' });
    await posting('checked', { ...old, experience: 'fits' });
    const sent = await posting('sent', old);
    await db.query('UPDATE postings SET alerted_at = $2 WHERE id = $1', [
      sent,
      day(2),
    ]);

    const rows = await listNewToCheck(db, NOW);

    expect(titles(rows).sort()).toEqual(['ok', 'unclear']);
    expect(await countUnchecked(db, NOW)).toBe(rows.length);
    // the label session keeps the location "ok" set
    expect(titles(await listLabelCandidates(db, NOW))).toEqual(['ok']);
  });

  it('keeps the start of the backlog at the first check', async () => {
    await db.query('INSERT INTO check_record (first_check_at) VALUES ($1)', [
      NOW,
    ]);
    await posting('a', { seen: day(9) });
    const later = new Date(2027, 0, 30, 10, 0);

    expect(titles(await listNewToCheck(db, later))).toEqual(['a']);
    expect(await countUnchecked(db, later)).toBe(1);
  });
});

// spec 001-apply-early FR-001 (2026-12-23)
describe('the age limit of 90 days', () => {
  const limit = NOW.getTime() - 90 * 86_400_000;
  const edge = new Date(limit);
  const over = new Date(limit - 60_000);

  // a publish date decides over first seen
  async function borders(o: Opts = {}) {
    const add = async (key: string, seen: Date, published: Date | null) => {
      const id = await posting(key, { ...o, seen });
      await db.query('UPDATE postings SET published_at = $2 WHERE id = $1', [
        id,
        published,
      ]);
    };
    await add('published-in', day(1), edge);
    await add('published-over', day(1), over);
    await add('seen-in', edge, null);
    await add('seen-over', over, null);
  }
  const within = ['published-in', 'seen-in'];

  it('holds for new postings and their count; the label session takes all', async () => {
    await borders({ baseline: true });

    expect(titles(await listNewToCheck(db, NOW)).sort()).toEqual(within);
    expect(await countUnchecked(db, NOW)).toBe(2);
    expect(await countUnchecked(db, NOW, true)).toBe(2);
    expect(await listLabelCandidates(db, NOW)).toHaveLength(4);
  });

  it('holds for the re-check offer', async () => {
    await borders({ experience: 'no' });

    expect(titles(await listRecheck(db, 'now', NOW)).sort()).toEqual(within);
  });

  it('holds for the open questions', async () => {
    await borders({ experience: 'unsure' });

    expect(titles(await listOpenQuestions(db, NOW)).sort()).toEqual(within);
  });
});

describe('listRecheck', () => {
  it('takes postings the check rejected with another fingerprint', async () => {
    await posting('old-facts', { experience: 'no' });
    await posting('same-facts', { experience: 'no', fingerprint: 'now' });
    await posting('owner', { experience: 'no', source: 'owner' });
    await posting('fits', { experience: 'fits' });
    await posting('unsure', { experience: 'unsure' });
    await posting('unclear', {
      experience: 'no',
      location: 'unclear',
      seen: day(19),
    });
    await posting('baseline', {
      experience: 'no',
      baseline: true,
      seen: day(1),
    });
    await excluded({ experience: 'no' });

    expect(titles(await listRecheck(db, 'now', NOW))).toEqual([
      'old-facts',
      'unclear',
      'baseline',
    ]);
  });
});

describe('listOpenQuestions', () => {
  it('takes unsure postings that are open, with their reason', async () => {
    await posting('q', { experience: 'unsure' });
    await posting('no', { experience: 'no' });
    const off = await company('Off', false);
    await posting('closed', { experience: 'unsure', closed: true });
    await posting('inactive', { experience: 'unsure', company: off });

    const rows = await listOpenQuestions(db, NOW);

    expect(rows).toMatchObject([
      { title: 'q', reason: 'why q', locationDoubt: null },
    ]);
  });

  // spec 005-experience-fit D19 (2026-12-23)
  it('also takes a check "fits" with an unclear location', async () => {
    const unclear = { location: 'unclear' };
    await posting('fits', { ...unclear, experience: 'fits', seen: day(21) });
    await posting('unsure', { ...unclear, experience: 'unsure' });
    await posting('no', { ...unclear, experience: 'no' });
    await posting('yes', { ...unclear, experience: 'fits', source: 'owner' });
    await posting('ok-fits', { experience: 'fits' });
    await posting('drop-fits', { location: 'drop', experience: 'fits' });
    await db.query("UPDATE postings SET location_reason = 'no location'");

    expect(await listOpenQuestions(db, NOW)).toMatchObject([
      { title: 'fits', locationDoubt: 'no location' },
      { title: 'unsure', locationDoubt: 'no location' },
    ]);
  });
});

describe('listLabelCandidates', () => {
  it('is the New selection without labels, in md5 order', async () => {
    const ids: number[] = [];
    for (const key of ['a', 'b', 'c']) ids.push(await posting(key));
    await label(await posting('labeled'), 'fit', null);
    await posting('unclear', { location: 'unclear' });
    await excluded();

    const got = (await listLabelCandidates(db, NOW)).map((r) => r.id);

    const { rows } = await db.query(
      'SELECT id FROM postings WHERE id = ANY($1) ORDER BY md5(id::text)',
      [ids],
    );
    expect(got).toEqual(rows.map((r) => r.id));
  });
});

describe('listEvalItems', () => {
  it('takes check-label labels from the given date on, closed postings too', async () => {
    await label(await posting('open'), 'fit', 'check-label', day(15));
    await label(
      await posting('closed', { closed: true, role: 'manager' }),
      'no',
      'check-label',
    );
    await label(await posting('before'), 'no', 'check-label', day(14));
    await label(await posting('answer'), 'no', 'check-answer');
    await label(await posting('plain'), 'no', null);

    const rows = await listEvalItems(db, day(15));

    expect(rows).toMatchObject([
      { title: 'open', label: 'fit', roleReason: null },
      { title: 'closed', label: 'no', roleReason: 'manager' },
    ]);
    expect(rows[0].labeledAt).toEqual(day(15));
  });
});

describe('listHardCases', () => {
  it('takes the newest check-answer labels by experience_at', async () => {
    for (let n = 1; n <= 32; n++) {
      const id = await posting(`p${n}`, {
        experience: 'fits',
        source: 'owner',
        at: new Date(2026, 11, 1, 0, n),
        closed: n === 32,
      });
      await label(id, 'fit', 'check-answer');
    }
    await label(await posting('blind'), 'fit', 'check-label');
    const unclear = await posting('unclear', {
      location: 'unclear',
      experience: 'fits',
      source: 'owner',
      at: new Date(2026, 11, 2),
    });
    await label(unclear, 'fit', 'check-answer');

    const rows = await listHardCases(db);

    expect(rows).toHaveLength(30);
    expect(rows[0].title).toBe('p32');
    expect(rows[29].title).toBe('p3');
  });
});

describe('readCheckRecord and getExperience', () => {
  it('gives nulls before the first check and eval', async () => {
    expect(await readCheckRecord(db)).toEqual({
      firstCheckAt: null,
      eval: null,
    });
  });

  it('gives the verdict and reason, or null for an unchecked posting', async () => {
    const checked = await posting('a', { experience: 'fits' });
    const unchecked = await posting('b');

    expect(await getExperience(db, checked)).toEqual({
      verdict: 'fits',
      reason: 'why a',
    });
    expect(await getExperience(db, unchecked)).toBeNull();
  });
});

// spec 005-experience-fit D11
describe('migration 0013', () => {
  const sql = readFileSync(
    new URL('../../db/migrations/0013_experience.sql', import.meta.url),
    'utf8',
  );
  const [up, down] = sql.split('-- Down Migration');

  it.each([
    // location, experience, role, verdict, reason
    ['drop', 'fits', 'manager', 'drop', 'role: manager'],
    ['drop', 'no', null, 'drop', 'loc'],
    ['ok', 'no', null, 'drop', 'experience: why a'],
    ['unclear', 'no', 'manager', 'drop', 'experience: why a'],
    ['ok', 'fits', 'manager', 'ok', 'loc'],
    ['unclear', 'fits', 'manager', 'unclear', 'loc'],
    ['ok', 'unsure', 'manager', 'drop', 'role: manager'],
    ['ok', 'unsure', null, 'ok', 'loc'],
    ['ok', undefined, 'manager', 'drop', 'role: manager'],
    ['ok', undefined, null, 'ok', 'loc'],
  ] as const)(
    'location %s, experience %s, role %s gives %s',
    async (location, experience, role, verdict, reason) => {
      const id = await posting('a', { location, experience, role });
      await db.query(
        "UPDATE postings SET location_reason = 'loc' WHERE id = $1",
        [id],
      );

      const { rows } = await db.query(
        'SELECT verdict, verdict_reason FROM postings WHERE id = $1',
        [id],
      );
      expect(rows).toEqual([{ verdict, verdict_reason: reason }]);
    },
  );

  const columns = async () =>
    (
      await db.query(
        `SELECT table_name || '.' || column_name AS c FROM information_schema.columns
         WHERE table_name IN ('postings', 'labels', 'check_record')
           AND table_schema = (SELECT nspname FROM pg_namespace WHERE oid = pg_my_temp_schema())
         ORDER BY 1`,
      )
    ).rows.map((r) => r.c);

  it('goes down to the 0008 verdict and up again', async () => {
    const before = await columns();

    await db.query(down);
    const lower = await columns();
    expect(lower).not.toContain('postings.experience_verdict');
    expect(lower).not.toContain('labels.origin');
    expect(lower).not.toContain('check_record.id');
    expect(lower).toContain('postings.verdict_reason');

    await db.query(up);
    expect(await columns()).toEqual(before);
  });

  // spec 005-experience-fit D23
  it('clears the 0010 alert mark only on open title-dropped postings with an ok location', async () => {
    await db.query(down);
    const add = async (
      key: string,
      o: {
        role?: string;
        location?: string;
        closed?: boolean;
        baseline?: boolean;
        marked?: boolean;
      } = {},
    ) => {
      await db.query(
        `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location_verdict,
           role_reason, first_seen_at, last_seen_at, closed_at, baseline, alerted_at, alert_baseline)
         VALUES ($1, $2, $2, 'https://x/' || $2, 'h', $3, $4, $5, $5, $6, $7, $5, $8)`,
        [
          companyId,
          key,
          o.location ?? 'ok',
          o.role ?? null,
          day(12),
          o.closed ? day(13) : null,
          o.baseline ?? false,
          o.marked ?? true,
        ],
      );
    };
    await add('cleared', { role: 'platform' });
    await add('rule-ok');
    await add('closed', { role: 'platform', closed: true });
    await add('baseline', { role: 'platform', baseline: true });
    await add('loc-drop', { role: 'platform', location: 'drop' });
    await add('sent', { role: 'platform', marked: false });

    await db.query(up);

    const { rows } = await db.query(
      `SELECT ats_job_id, alert_baseline FROM postings
       WHERE company_id = $1 AND alerted_at IS NULL`,
      [companyId],
    );
    expect(rows).toEqual([{ ats_job_id: 'cleared', alert_baseline: false }]);
  });
});

// spec 005-experience-fit D11 (2026-12-23)
describe('migration 0014', () => {
  const [up, down] = readFileSync(
    new URL('../../db/migrations/0014_owner_location.sql', import.meta.url),
    'utf8',
  ).split('-- Down Migration');

  const read = async () =>
    (
      await db.query(
        'SELECT ats_job_id AS k, verdict, verdict_reason AS r FROM postings ORDER BY id',
      )
    ).rows;

  it('makes an owner "fits" on an unclear location ok, and goes down and up', async () => {
    const yes = { experience: 'fits', source: 'owner' } as const;
    await posting('unclear', { ...yes, location: 'unclear', role: 'manager' });
    await posting('ok', yes);
    await posting('drop', { ...yes, location: 'drop' });
    await posting('check', { location: 'unclear', experience: 'fits' });
    await db.query("UPDATE postings SET location_reason = 'loc'");
    const after = [
      {
        k: 'unclear',
        verdict: 'ok',
        r: 'you said yes, location was unclear: loc',
      },
      { k: 'ok', verdict: 'ok', r: 'loc' },
      { k: 'drop', verdict: 'drop', r: 'loc' },
      { k: 'check', verdict: 'unclear', r: 'loc' },
    ];
    expect(await read()).toEqual(after);

    await db.query(down);
    expect((await read())[0]).toEqual({
      k: 'unclear',
      verdict: 'unclear',
      r: 'loc',
    });

    await db.query(up);
    expect(await read()).toEqual(after);
  });
});
