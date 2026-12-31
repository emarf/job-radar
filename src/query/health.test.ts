import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import {
  entryText,
  listCompanyHealth,
  problemsOf,
  stamp,
  type CompanyHealth,
} from './health.ts';

const NOW = new Date('2026-12-31T12:00:00Z');
const H = 3_600_000;
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * H);

let db: pg.Client;
beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  // other rows of the test database must not show up; the rollback restores them
  await db.query('UPDATE companies SET active = false');
});
afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

async function company(name: string, active = true): Promise<number> {
  const { rows } = await db.query<{ id: number }>(
    "INSERT INTO companies (name, ats, board, active) VALUES ($1, 'lever', $1, $2) RETURNING id",
    [name, active],
  );
  return rows[0].id;
}

// `ended`: hours ago that the load finished, when that is not the start
type Load = {
  added?: number;
  closed?: number;
  error?: string;
  ended?: number;
};
async function load(id: number, h: number, o: Load = {}) {
  await db.query(
    `INSERT INTO fetch_runs (company_id, started_at, finished_at, status, new_count, closed_count, error)
     VALUES ($1, $2, $7, $3, $4, $5, $6)`,
    [
      id,
      hoursAgo(h),
      o.error ? 'error' : 'ok',
      o.added ?? 0,
      o.closed ?? 0,
      o.error ?? null,
      hoursAgo(o.ended ?? h),
    ],
  );
}
async function errors(id: number, ...hours: number[]) {
  for (const h of hours) await load(id, h, { error: 'HTTP 500' });
}
async function posting(id: number, jobId: string, h: number) {
  await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, first_seen_at, last_seen_at)
     VALUES ($1, $2, 't', 'https://example.com/j', 'h', $3, $3)`,
    [id, jobId, hoursAgo(h)],
  );
}

const list = () => listCompanyHealth(db, NOW);
const only = async (): Promise<CompanyHealth | undefined> => (await list())[0];
const kind = async () => (await only())?.kind;

// `from` open postings, all closed `h` hours ago, then a good load `later` hours after that
async function drop(from: number, h = 48, later = 24, name = 'Blue Yak') {
  const id = await company(name);
  await load(id, h + 24, { added: from });
  await load(id, h, { closed: from });
  await load(id, h - later);
  return id;
}

describe('failing (D1)', () => {
  it('3 errors and a good load 25 hours ago: failing (S1.1)', async () => {
    const id = await company('Acme Robotics');
    await load(id, 25);
    await errors(id, 3, 2);
    await load(id, 1, { error: 'HTTP 503' });
    expect(await list()).toEqual([
      {
        companyId: id,
        name: 'Acme Robotics',
        kind: 'failing',
        since: hoursAgo(25),
        everGood: true,
        errors: 3,
        lastError: 'HTTP 503',
      },
    ]);
  });

  it('2 errors: not failing', async () => {
    const id = await company('Acme Robotics');
    await load(id, 25);
    await errors(id, 2, 1);
    expect(await only()).toMatchObject({ kind: 'last-failed', errors: 2 });
  });

  it('only the errors since the last good load count', async () => {
    const id = await company('Acme Robotics');
    await errors(id, 60, 59, 58);
    await load(id, 25);
    await errors(id, 2, 1);
    expect(await only()).toMatchObject({ kind: 'last-failed', errors: 2 });
  });

  it('the 24 hours count from the start of a load, not its end', async () => {
    const id = await company('Acme Robotics');
    await load(id, 25, { ended: 1 });
    await errors(id, 3, 2, 1);
    expect(await only()).toMatchObject({
      kind: 'failing',
      since: hoursAgo(25),
    });
  });

  it('good load 24 hours ago: failing; 23 hours ago: not', async () => {
    const id = await company('Acme Robotics');
    await load(id, 24);
    await errors(id, 3, 2, 1);
    expect(await kind()).toBe('failing');
    await db.query('DELETE FROM fetch_runs WHERE company_id = $1', [id]);
    await load(id, 23);
    await errors(id, 3, 2, 1);
    expect(await only()).toMatchObject({
      kind: 'last-failed',
      errors: 3,
      lastGood: hoursAgo(23),
    });
  });

  it('no good load: the 24 hours start at the first load', async () => {
    const id = await company('Acme Robotics');
    await errors(id, 24, 2, 1);
    expect(await only()).toMatchObject({
      kind: 'failing',
      since: hoursAgo(24),
      everGood: false,
      errors: 3,
    });
    const young = await company('Cedar Labs');
    await errors(young, 23, 2, 1);
    expect((await list())[1]).toMatchObject({
      kind: 'last-failed',
      lastGood: null,
    });
  });

  it('one good load ends a failure, and the 24 hours start again', async () => {
    const id = await company('Acme Robotics');
    await errors(id, 60, 59, 58);
    await load(id, 10, { added: 1 });
    await posting(id, 'a', 10);
    expect(await list()).toEqual([]);
    await errors(id, 3, 2, 1);
    expect(await kind()).toBe('last-failed');
  });
});

describe('silent (D2)', () => {
  it('40 to 0 and a good load 24 hours later (S1.2)', async () => {
    const id = await drop(40);
    expect(await list()).toEqual([
      {
        companyId: id,
        name: 'Blue Yak',
        kind: 'silent',
        since: hoursAgo(48),
        before: 40,
      },
    ]);
  });

  it('the good load 23 hours after the start: not silent (S1.2)', async () => {
    await drop(40, 48, 23);
    expect(await only()).toMatchObject({
      kind: 'no-open',
      since: hoursAgo(48),
    });
  });

  it('a failed load 24 hours after the start does not confirm it', async () => {
    const id = await drop(40, 48, 23);
    await errors(id, 20);
    expect(await kind()).toBe('last-failed');
  });

  it('the 24 hours of a silence also count between load starts', async () => {
    const id = await company('Blue Yak');
    await load(id, 72, { added: 40 });
    await load(id, 48, { closed: 40, ended: 47 });
    await load(id, 25, { ended: 23 }); // starts 23 hours after, ends 25 hours after
    expect(await only()).toMatchObject({
      kind: 'no-open',
      since: hoursAgo(48),
    });
  });

  it('the open count adds the loads in id order, not in start order', async () => {
    const id = await company('Blue Yak');
    await load(id, 200, { added: 3 });
    await load(id, 60, { closed: 3 });
    await load(id, 70, { added: 3 }); // a later row with an earlier start
    await load(id, 48, { closed: 3 });
    await load(id, 1);
    expect(await kind()).toBe('no-open'); // 3 before; in start order it is 6
  });

  it('5 before: silent; 4 before: not (S1.3)', async () => {
    await drop(5, 48, 24, 'Blue Yak');
    await drop(4, 48, 24, 'Cedar Labs');
    expect((await list()).map((e) => e.kind)).toEqual(['silent', 'no-open']);
  });

  it('always 0: never had one (S1.3)', async () => {
    const id = await company('Elm Data');
    await load(id, 100);
    await load(id, 1);
    expect(await only()).toMatchObject({ kind: 'no-open', since: null });
  });

  it('40 to 5 is no problem (D3, S1.3)', async () => {
    const id = await company('Blue Yak');
    await load(id, 72, { added: 40 });
    await load(id, 48, { closed: 35 });
    await load(id, 1);
    await posting(id, 'a', 72);
    expect(await list()).toEqual([]);
  });

  it('40 to 3 to 0 in one day: 40 before', async () => {
    const id = await company('Blue Yak');
    await load(id, 200, { added: 40 });
    await load(id, 50, { closed: 37 });
    await load(id, 40, { closed: 3 });
    await load(id, 1);
    expect(await only()).toMatchObject({
      kind: 'silent',
      since: hoursAgo(40),
      before: 40,
    });
  });

  // the 40 ends `gap` hours before the start of the silence
  it.each([
    [7 * 24 - 1, 'silent'],
    [7 * 24, 'silent'], // exactly when the 7 days begin: the 40 still counts
    [7 * 24 + 1, 'no-open'],
  ])('40 to 3, %i hours before 0: %s', async (gap, expected) => {
    const id = await company('Blue Yak');
    await load(id, 400, { added: 40 });
    await load(id, 48 + gap, { closed: 37 });
    await load(id, 48, { closed: 3 });
    await load(id, 1);
    expect(await kind()).toBe(expected);
  });

  it('5 to 0 with one posting closed every 10 days: not silent', async () => {
    const id = await company('Blue Yak');
    await load(id, 2000, { added: 5 });
    for (let day = 50; day >= 10; day -= 10)
      await load(id, day * 24, { closed: 1 });
    await load(id, 1);
    expect(await kind()).toBe('no-open');
  });

  it('a posting that closes and comes back counts once', async () => {
    const id = await company('Blue Yak');
    await load(id, 100, { added: 4 });
    await load(id, 90, { closed: 1 });
    await load(id, 80, { added: 1 }); // the same posting again
    await load(id, 48, { closed: 4 });
    await load(id, 1);
    expect(await kind()).toBe('no-open'); // 4 before, not 5
  });

  it('errors after 0 keep the start; if they go on, failing', async () => {
    const id = await drop(40, 72);
    await errors(id, 3, 2);
    expect(await only()).toMatchObject({
      kind: 'silent',
      since: hoursAgo(72),
    });
    await errors(id, 1);
    expect(await kind()).toBe('failing');
  });

  it('one open posting ends a silence, and the 24 hours start again', async () => {
    const id = await drop(40, 100);
    await load(id, 20, { added: 6 });
    await posting(id, 'a', 20);
    expect(await list()).toEqual([]);
    await load(id, 10, { closed: 6 });
    await load(id, 1);
    expect(await only()).toMatchObject({
      kind: 'no-open',
      since: hoursAgo(10),
    });
  });
});

describe('no new posting', () => {
  it.each([
    [30 * 24, []],
    [30 * 24 + 1, ['no-new']],
  ])('newest first seen %i hours ago: %j', async (h, expected) => {
    const id = await company('Fig Systems');
    await load(id, 1000, { added: 2 });
    await load(id, 1);
    await posting(id, 'a', 2000);
    await posting(id, 'b', h);
    const found = await list();
    expect(found.map((e) => e.kind)).toEqual(expected);
    if (found[0]) expect(found[0]).toMatchObject({ newest: hoursAgo(h) });
  });
});

describe('one entry for each active company (D4)', () => {
  it('a company that fits three lists is in the first one', async () => {
    const id = await company('Acme Robotics');
    await load(id, 25); // no open postings
    await errors(id, 3, 2, 1); // failing, and the last load failed
    expect((await list()).map((e) => e.kind)).toEqual(['failing']);
  });

  it('a company without a finished load is in no list', async () => {
    const id = await company('Dune Soft');
    await db.query(
      "INSERT INTO fetch_runs (company_id, started_at, status) VALUES ($1, $2, 'error')",
      [id, hoursAgo(1)],
    );
    expect(await list()).toEqual([]);
  });

  it('an inactive company is in no list; when it comes back, its old loads count', async () => {
    const id = await company('Gull Works', false);
    await load(id, 100);
    await errors(id, 90, 89);
    expect(await list()).toEqual([]);
    await db.query('UPDATE companies SET active = true WHERE id = $1', [id]);
    await errors(id, 1);
    expect(await kind()).toBe('failing');
  });
});

describe('problems and their text', () => {
  const since = new Date(2026, 11, 30, 9, 2);
  const base = { companyId: 1, name: 'Acme Robotics', since };
  const failing = {
    ...base,
    kind: 'failing' as const,
    everGood: true,
    errors: 30,
    lastError: 'HTTP 500',
  };

  it('problemsOf keeps failing and silent only', () => {
    const silent = { ...base, kind: 'silent' as const, before: 40 };
    const other = { ...base, kind: 'no-open' as const };
    expect(problemsOf([failing, other, silent])).toEqual([failing, silent]);
  });

  it('local time and the three entries (FR-003, FR-004)', () => {
    expect(stamp(new Date(2026, 0, 2, 3, 4))).toBe('2026-01-02 03:04');
    expect(entryText(failing)).toBe(
      'no good load since 2026-12-30 09:02 (30 errors)',
    );
    expect(entryText({ ...failing, everGood: false, errors: 3 })).toBe(
      'no good load yet, first try 2026-12-30 09:02 (3 errors)',
    );
    expect(entryText({ ...base, kind: 'silent', before: 40 })).toBe(
      '0 open postings since 2026-12-30 09:02, 40 before',
    );
  });
});
