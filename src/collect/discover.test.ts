import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect, type Db } from '../db.ts';
import type { CompanyConfig } from './companies.ts';
import { runDiscovery, type DiscoveryDeps } from './discover.ts';
import type { BoardMatch } from './discover-match.ts';
import { readSettings } from './discover-settings.ts';

let db: pg.Client;
beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
});
afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

const NOW = new Date(2026, 11, 18, 10, 0, 0);
const load = (n: string) => readFileSync(`test/fixtures/${n}`, 'utf8');

type Job = {
  id: number;
  co: string;
  title?: string;
  geo?: string;
  at?: string;
  desc?: string;
};
const jobicy = (jobs: Job[]) =>
  JSON.stringify({
    jobs: jobs.map((j) => ({
      id: j.id,
      url: `https://example.com/jobs/${j.id}`,
      jobTitle: j.title ?? 'Frontend Engineer',
      companyName: j.co,
      jobGeo: j.geo ?? 'Europe',
      jobDescription: j.desc ?? '<p>Example text.</p>',
      pubDate: j.at ?? '2026-12-17T12:00:00+00:00',
    })),
  });

type Net = { hn?: boolean; jobicy?: string | number; wwr?: boolean };
function router(net: Net = {}) {
  const urls: string[] = [];
  const fetchFn = (async (url: string) => {
    urls.push(url);
    if (url.includes('hn.algolia.com')) {
      if (!net.hn) return new Response(JSON.stringify({ hits: [] }));
      return new Response(
        url.includes('tags=story,')
          ? load('hn-thread.json')
          : load('hn-comments.json'),
      );
    }
    if (url.includes('jobicy.com')) {
      if (typeof net.jobicy === 'number')
        return new Response('x', { status: net.jobicy });
      return new Response(net.jobicy ?? jobicy([]));
    }
    if (url.includes('weworkremotely')) return new Response(load('wwr.xml'));
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  return { fetchFn, urls };
}

type Boards = Record<string, { ok: number; open?: number; board?: string }>;
const fakeProbe =
  (boards: Boards, seen: string[] = []): DiscoveryDeps['probe'] =>
  async (item) => {
    seen.push(item.company);
    const b = boards[item.company];
    if (!b) return { kind: 'none' };
    return {
      kind: 'board',
      ats: 'lever',
      board: b.board ?? item.company.toLowerCase().replace(/\W/g, ''),
      open: b.open ?? b.ok + 1,
      ok: b.ok,
    } as BoardMatch;
  };

const tx: DiscoveryDeps['withTransaction'] = (d, fn) => fn(d);
function deps(
  over: Partial<DiscoveryDeps> & { net?: Net } = {},
): DiscoveryDeps {
  const { net, ...rest } = over;
  return {
    now: () => NOW,
    fetch: router(net).fetchFn,
    settings: readSettings({}),
    yaml: [],
    spokenLanguages: ['en'],
    deadline: new Date(NOW.getTime() + 20 * 60_000),
    withTransaction: tx,
    probe: fakeProbe({}),
    ...rest,
  };
}
const names = async () =>
  (
    await db.query<{ name: string }>(
      'SELECT name FROM discovered_companies ORDER BY name',
    )
  ).rows.map((r) => r.name);
const seenCount = async (source: string) =>
  Number(
    (
      await db.query(
        'SELECT count(*) n FROM discovery_seen WHERE source = $1',
        [source],
      )
    ).rows[0].n,
  );
const targetFile = (rows: string[]) => {
  const p = join(mkdtempSync(join(tmpdir(), 'disc-')), 't.md');
  writeFileSync(
    p,
    `| Company |\n| --- |\n${rows.map((r) => `| ${r} |`).join('\n')}\n`,
  );
  return p;
};

describe('runDiscovery story 1', () => {
  it('adds an HN company with source, title, link and date; nothing goes to postings (D2)', async () => {
    const before = (await db.query('SELECT count(*) n FROM postings')).rows[0]
      .n;
    const r = await runDiscovery(
      db,
      deps({
        net: { hn: true },
        probe: fakeProbe({ 'Acme Widgets': { ok: 5, board: 'acmewidgets' } }),
      }),
    );
    expect(r.added).toBe(1);
    expect(r.sources.hn?.result).toBe('ok');
    const row = (await db.query('SELECT * FROM discovered_companies')).rows[0];
    expect(row).toMatchObject({
      name: 'Acme Widgets',
      board: 'acmewidgets', // the fake probe sets ats and board; the link path is the next test
      source: 'hn',
      post_title: 'Senior Frontend Engineer | Remote (EU) | Full-time',
      post_url: 'https://news.ycombinator.com/item?id=9000101',
      state: 'active',
      open_postings: 6,
      ok_postings: 5,
    });
    expect(row.post_date).toEqual(new Date('2026-12-03T10:00:00Z'));
    expect((await db.query('SELECT count(*) n FROM postings')).rows[0].n).toBe(
      before,
    );
  });
  it('with the real matcher, the link in the HN text gives ats greenhouse (B3, FR-009)', async () => {
    const base = router({ hn: true }).fetchFn;
    const fetchFn = (async (url: string, init?: RequestInit) => {
      if (url.includes('boards-api.greenhouse.io/v1/boards/acmewidgets/'))
        return new Response(
          JSON.stringify({
            jobs: [
              {
                id: 1,
                title: 'Frontend Engineer',
                location: { name: 'Remote, Europe' },
                departments: [],
                offices: [],
                absolute_url: 'https://boards.greenhouse.io/acmewidgets/jobs/1',
                content: '',
                first_published: '2026-12-01T00:00:00Z',
                updated_at: '2026-12-01T00:00:00Z',
              },
            ],
          }),
        );
      return base(url, init);
    }) as unknown as typeof fetch;
    const r = await runDiscovery(
      db,
      deps({ fetch: fetchFn, probe: undefined }),
    );
    expect(r.added).toBe(1);
    expect(
      (
        await db.query(
          'SELECT ats, board, open_postings, ok_postings FROM discovered_companies',
        )
      ).rows,
    ).toEqual([
      {
        ats: 'greenhouse',
        board: 'acmewidgets',
        open_postings: 1,
        ok_postings: 1,
      },
    ]);
  });
  it('does not add a failed rule, an unmatched board; marks both seen (3, 4, 5)', async () => {
    const jobs = jobicy([
      { id: 1, co: 'Initech', title: 'Android Developer' },
      {
        id: 2,
        co: 'Hooli',
        geo: 'USA',
        desc: '<p>US only. Must live in the United States.</p>',
      },
      { id: 3, co: 'Nowhere' },
      { id: 4, co: 'Globex' },
    ]);
    const asked: string[] = [];
    const r = await runDiscovery(
      db,
      deps({
        net: { jobicy: jobs },
        probe: fakeProbe({ Globex: { ok: 40 } }, asked),
      }),
    );
    expect(await names()).toEqual(['Globex']);
    expect(asked).toEqual(['Nowhere', 'Globex']); // Initech and Hooli stop at the rules
    expect(r.added).toBe(1);
    expect(await seenCount('jobicy')).toBe(4);
  });
  it('WWR off: no request; on: adds (10)', async () => {
    const off = router();
    const r = await runDiscovery(db, deps({ fetch: off.fetchFn }));
    expect(off.urls.some((u) => u.includes('weworkremotely'))).toBe(false);
    expect(r.sources.wwr?.result).toBe('off');
    const on = await runDiscovery(
      db,
      deps({
        settings: readSettings({ DISCOVER_WWR: '1' }),
        probe: fakeProbe({ 'Stark Example': { ok: 2 } }),
      }),
    );
    expect(on.added).toBe(1);
    expect(on.sources.wwr?.result).toBe('ok');
  });
  it('adds the 20 with most ok postings; the other 15 the next day (9, B5)', async () => {
    const jobs = Array.from({ length: 35 }, (_, i) => ({
      id: i + 1,
      co: `Co${String(i).padStart(2, '0')}`,
    }));
    const boards: Boards = Object.fromEntries(
      jobs.map((j, i) => [j.co, { ok: i + 1 }]),
    );
    const net = { jobicy: jobicy(jobs) };
    const d = deps({ net, probe: fakeProbe(boards) });
    expect((await runDiscovery(db, d)).added).toBe(20);
    const first = await names();
    expect(first).toEqual(jobs.slice(15).map((j) => j.co));
    expect((await runDiscovery(db, d)).added).toBe(15);
    expect(await names()).toHaveLength(35);
  });
  it('the name tie-break ignores case', async () => {
    const jobs = [
      { id: 1, co: 'Bbb' },
      { id: 2, co: 'aaa' },
    ];
    await runDiscovery(
      db,
      deps({
        net: { jobicy: jobicy(jobs) },
        probe: fakeProbe({ Bbb: { ok: 1 }, aaa: { ok: 1 } }),
      }),
    );
    const rows = (
      await db.query<{ name: string }>(
        'SELECT name FROM discovered_companies ORDER BY id',
      )
    ).rows;
    expect(rows.map((r) => r.name)).toEqual(['aaa', 'Bbb']);
  });
  it('ties go to the newer post, then the name', async () => {
    const jobs = [
      { id: 1, co: 'Bbb', at: '2026-12-10T00:00:00Z' },
      { id: 2, co: 'Aaa', at: '2026-12-10T00:00:00Z' },
      { id: 3, co: 'Ccc', at: '2026-12-15T00:00:00Z' },
    ];
    const boards: Boards = { Aaa: { ok: 1 }, Bbb: { ok: 1 }, Ccc: { ok: 1 } };
    await runDiscovery(
      db,
      deps({ net: { jobicy: jobicy(jobs) }, probe: fakeProbe(boards) }),
    );
    const ids = (
      await db.query<{ name: string }>(
        'SELECT name FROM discovered_companies ORDER BY id',
      )
    ).rows;
    expect(ids.map((r) => r.name)).toEqual(['Ccc', 'Aaa', 'Bbb']);
  });
});

describe('runDiscovery edge cases', () => {
  it('same company in target list and HN: added once, first source stored', async () => {
    const path = targetFile(['Acme Widgets']);
    const r = await runDiscovery(
      db,
      deps({
        net: { hn: true },
        settings: { ...readSettings({}), targetPath: path },
        probe: fakeProbe({ 'Acme Widgets': { ok: 3 } }),
      }),
    );
    expect(r.added).toBe(1);
    const rows = (
      await db.query('SELECT source, post_title FROM discovered_companies')
    ).rows;
    expect(rows).toEqual([{ source: 'target', post_title: 'target list' }]);
    expect(await seenCount('hn')).toBeGreaterThan(0); // the HN item is marked seen
  });
  it('same company in HN and Jobicy: added once, HN stored', async () => {
    await runDiscovery(
      db,
      deps({
        net: { hn: true, jobicy: jobicy([{ id: 1, co: 'Acme Widgets' }]) },
        probe: fakeProbe({ 'Acme Widgets': { ok: 3 } }),
      }),
    );
    expect(
      (await db.query('SELECT source FROM discovered_companies')).rows,
    ).toEqual([{ source: 'hn' }]);
  });
  it('a network error leaves the item unseen; the next call tries again', async () => {
    const net = { jobicy: jobicy([{ id: 1, co: 'Flaky' }]) };
    let fail = true;
    const probe: DiscoveryDeps['probe'] = async (item, d) =>
      fail ? { kind: 'retry' } : fakeProbe({ Flaky: { ok: 1 } })!(item, d);
    expect((await runDiscovery(db, deps({ net, probe }))).added).toBe(0);
    expect(await seenCount('jobicy')).toBe(0);
    fail = false;
    expect((await runDiscovery(db, deps({ net, probe }))).added).toBe(1);
  });
  it('a throwing probe is a retry, not an exception', async () => {
    const probe: DiscoveryDeps['probe'] = async () => {
      throw new Error('boom');
    };
    const r = await runDiscovery(
      db,
      deps({ net: { jobicy: jobicy([{ id: 1, co: 'X' }]) }, probe }),
    );
    expect(r.added).toBe(0);
    expect(await seenCount('jobicy')).toBe(0);
  });
  it('a company dropped 91 days ago is added again; at 89 days it is blocked', async () => {
    const dropped = async (board: string, days: number) =>
      db.query(
        `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at, ended_at, end_reason)
         VALUES ($1, 'lever', $2, 'hn', 'old', 1, 0, 'dropped', $3, $3, 'board gone')`,
        [
          board === 'old' ? 'Old Co' : 'Recent Co',
          board,
          new Date(NOW.getTime() - days * 86_400_000),
        ],
      );
    await dropped('old', 91);
    await dropped('recent', 89);
    const jobs = jobicy([
      { id: 1, co: 'Old Co' },
      { id: 2, co: 'Recent Co' },
    ]);
    const asked: string[] = [];
    const r = await runDiscovery(
      db,
      deps({
        net: { jobicy: jobs },
        probe: fakeProbe(
          {
            'Old Co': { ok: 4, board: 'old' },
            'Recent Co': { ok: 4, board: 'recent' },
          },
          asked,
        ),
      }),
    );
    expect(r.added).toBe(1);
    expect(asked).toEqual(['Old Co']); // the 89-day drop is skipped before any probe
    const row = (
      await db.query(
        "SELECT state, ok_postings, ended_at, post_title FROM discovered_companies WHERE board = 'old'",
      )
    ).rows[0];
    expect(row).toMatchObject({
      state: 'active',
      ok_postings: 4,
      ended_at: null,
      post_title: 'Frontend Engineer',
    });
  });
  it('skips a company in companies.yaml, removed, or in companies, before any probe (B4)', async () => {
    const yaml: CompanyConfig[] = [
      { name: ' globex ', ats: 'lever', board: 'g', notes: null },
    ];
    await db.query(
      `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at)
       VALUES ('Removed Co', 'lever', 'removed-co', 'hn', 'x', 1, 0, 'removed', $1)`,
      [NOW],
    );
    await db.query(
      `INSERT INTO companies (name, ats, board) VALUES ('Existing Co', 'lever', 'existing-co')`,
    );
    const asked: string[] = [];
    const r = await runDiscovery(
      db,
      deps({
        yaml,
        net: {
          jobicy: jobicy(
            ['Globex', 'Removed Co', 'Existing Co'].map((co, i) => ({
              id: i + 1,
              co,
            })),
          ),
        },
        probe: fakeProbe(
          {
            Globex: { ok: 3 },
            'Removed Co': { ok: 3 },
            'Existing Co': { ok: 3 },
          },
          asked,
        ),
      }),
    );
    expect(r.added).toBe(0);
    expect(asked).toEqual([]);
    expect(await seenCount('jobicy')).toBe(3);
  });
  it('two names with the same board: added once, the other marked seen', async () => {
    const asked: string[] = [];
    const r = await runDiscovery(
      db,
      deps({
        net: {
          jobicy: jobicy([
            { id: 1, co: 'First' },
            { id: 2, co: 'Second' },
          ]),
        },
        probe: fakeProbe(
          {
            First: { ok: 1, board: 'shared' },
            Second: { ok: 1, board: 'shared' },
          },
          asked,
        ),
      }),
    );
    expect(r.added).toBe(1);
    expect(asked).toEqual(['First', 'Second']);
    expect(await seenCount('jobicy')).toBe(2);
  });
  it('a companies.yaml entry with the same ats and board but another name blocks the add', async () => {
    const yaml: CompanyConfig[] = [
      { name: 'Other Name', ats: 'lever', board: 'acme', notes: null },
    ];
    const r = await runDiscovery(
      db,
      deps({
        yaml,
        net: { jobicy: jobicy([{ id: 1, co: 'Acme' }]) },
        probe: fakeProbe({ Acme: { ok: 2, board: 'acme' } }),
      }),
    );
    expect(r.added).toBe(0);
    expect(await seenCount('jobicy')).toBe(1);
  });
  it('the deadline stops the step and leaves items unseen', async () => {
    let calls = 0;
    const jobs = jobicy([1, 2, 3].map((id) => ({ id, co: `Co${id}` })));
    const r = await runDiscovery(
      db,
      deps({
        net: { jobicy: jobs },
        // the clock jumps past the deadline after a few reads
        now: () => new Date(NOW.getTime() + (calls++ > 6 ? 3_600_000 : 0)),
        probe: fakeProbe({ Co1: { ok: 1 }, Co2: { ok: 1 }, Co3: { ok: 1 } }),
      }),
    );
    expect(r.added).toBeGreaterThanOrEqual(1); // the partial result is kept
    expect(r.added).toBeLessThan(3);
    expect(await seenCount('jobicy')).toBeLessThan(3);
  });
  it('a comment edited or deleted later is not read again (seen by id)', async () => {
    const d = deps({ net: { hn: true }, probe: fakeProbe({}) });
    await runDiscovery(db, d);
    const asked: string[] = [];
    await runDiscovery(db, { ...d, probe: fakeProbe({}, asked) });
    expect(asked).toEqual([]);
  });
});

describe('runDiscovery story 2: target list', () => {
  const settings = (p: string) => ({ ...readSettings({}), targetPath: p });
  const hash = async () =>
    (
      await db.query(
        "SELECT value FROM discovery_meta WHERE key = 'target_hash'",
      )
    ).rows[0]?.value;
  it('adds a name with no rule check, stores the hash, then skips an unchanged file (1, 2)', async () => {
    const p = targetFile(['Umbrella Example']);
    const asked: string[] = [];
    const d = deps({
      settings: settings(p),
      probe: fakeProbe({ 'Umbrella Example': { ok: 0, open: 2 } }, asked),
    });
    const r = await runDiscovery(db, d);
    expect(r.added).toBe(1);
    expect(r.sources.target?.result).toBe('ok');
    expect(await hash()).toMatch(/^[0-9a-f]{64}$/);
    const again = await runDiscovery(db, d);
    expect(again.sources.target?.result).toBe('none');
    expect(asked).toEqual(['Umbrella Example']);
  });
  it('skips a name that is in companies.yaml (3)', async () => {
    const p = targetFile(['Acme Example']);
    const yaml: CompanyConfig[] = [
      { name: 'Acme Example', ats: 'ashby', board: 'acme', notes: null },
    ];
    const r = await runDiscovery(
      db,
      deps({
        settings: settings(p),
        yaml,
        probe: fakeProbe({ 'Acme Example': { ok: 1 } }),
      }),
    );
    expect(r.added).toBe(0);
    expect(await hash()).toBeDefined();
  });
  it('a DB error on the hash read throws; it is not a failed source', async () => {
    const bad = {
      query: (sql: string, ...rest: unknown[]) =>
        sql.includes('discovery_meta')
          ? Promise.reject(new Error('db down'))
          : (db.query as (...a: unknown[]) => Promise<unknown>)(sql, ...rest),
    } as unknown as Db;
    await expect(
      runDiscovery(bad, deps({ settings: settings(targetFile(['Acme'])) })),
    ).rejects.toThrow('db down');
  });
  it('empty setting is off, a missing file is missing, others still run (4)', async () => {
    const off = await runDiscovery(db, deps());
    expect(off.sources.target).toMatchObject({ result: 'off', failedDays: 0 });
    const miss = await runDiscovery(
      db,
      deps({
        settings: settings('/nonexistent/t.md'),
        net: { jobicy: jobicy([{ id: 1, co: 'Globex' }]) },
        probe: fakeProbe({ Globex: { ok: 1 } }),
      }),
    );
    expect(miss.sources.target).toMatchObject({
      result: 'missing',
      failedDays: 1,
    });
    expect(miss.added).toBe(1);
  });
  it('25 names: 20 added, hash not stored, next call reads the file again (5)', async () => {
    const list = Array.from(
      { length: 25 },
      (_, i) => `Target ${String(i).padStart(2, '0')}`,
    );
    const boards: Boards = Object.fromEntries(
      list.map((n, i) => [n, { ok: i }]),
    );
    const d = deps({
      settings: settings(targetFile(list)),
      probe: fakeProbe(boards),
    });
    expect((await runDiscovery(db, d)).added).toBe(20);
    expect(await hash()).toBeUndefined();
    const next = await runDiscovery(db, d);
    expect(next.sources.target?.result).toBe('ok');
    expect(next.added).toBe(5);
    expect(await hash()).toBeDefined();
  });
});

describe('runDiscovery story 5', () => {
  it('Jobicy answers 500: the others still add, result says failed', async () => {
    const r = await runDiscovery(
      db,
      deps({
        net: { hn: true, jobicy: 500 },
        probe: fakeProbe({ 'Acme Widgets': { ok: 2 } }),
      }),
    );
    expect(r.sources.jobicy).toMatchObject({ result: 'failed', failedDays: 1 });
    expect(r.sources.hn?.result).toBe('ok');
    expect(r.added).toBe(1);
  });
});

// spec 002-more-companies D7 (amended 2026-12-21): the retry attempts of a day
describe('runDiscovery retry attempts', () => {
  it('skip: a skipped source is not read and has no result', async () => {
    const { fetchFn, urls } = router({ hn: true, jobicy: jobicy([]) });
    const r = await runDiscovery(
      db,
      deps({ fetch: fetchFn, skip: ['hn', 'jobicy'] }),
    );
    expect(urls.some((u) => u.includes('hn.algolia.com'))).toBe(false);
    expect(urls.some((u) => u.includes('jobicy.com'))).toBe(false);
    expect(r.sources.hn).toBeUndefined();
    expect(r.sources.jobicy).toBeUndefined();
    expect(r.sources.wwr).toBeDefined();
  });
  it('limit: the cap of this attempt replaces the 20', async () => {
    const jobs = Array.from({ length: 5 }, (_, i) => ({
      id: i + 1,
      co: `Co${i}`,
    }));
    const boards: Boards = Object.fromEntries(
      jobs.map((j, i) => [j.co, { ok: i + 1 }]),
    );
    const d = deps({
      net: { jobicy: jobicy(jobs) },
      probe: fakeProbe(boards),
      limit: 3,
    });
    expect((await runDiscovery(db, d)).added).toBe(3);
  });
  it('a target probe with no answer marks the target result retry', async () => {
    const p = targetFile(['Acme Example', 'Beta Example']);
    const probe: DiscoveryDeps['probe'] = async (item) =>
      item.company === 'Beta Example' ? { kind: 'retry' } : { kind: 'none' };
    const r = await runDiscovery(
      db,
      deps({ settings: { ...readSettings({}), targetPath: p }, probe }),
    );
    expect(r.sources.target).toMatchObject({ result: 'ok', retry: true });
  });
  it('target probes all answered: no retry mark', async () => {
    const p = targetFile(['Acme Example']);
    const r = await runDiscovery(
      db,
      deps({ settings: { ...readSettings({}), targetPath: p } }),
    );
    expect(r.sources.target?.retry).toBeUndefined();
  });
});

// T68: the step runs in short wake windows of a sleeping Mac, so it must make progress across attempts.
describe('runDiscovery target list progress', () => {
  const list = (rows: string[]) => ({
    ...readSettings({}),
    targetPath: targetFile(rows),
  });
  const asked =
    (order: string[], kind: 'retry' | 'none'): DiscoveryDeps['probe'] =>
    async (item) => {
      order.push(item.company);
      return { kind };
    };

  it('a step cut by the deadline runs again the same day', async () => {
    let time = NOW;
    const r = await runDiscovery(
      db,
      deps({
        settings: list(['Aaa', 'Bbb']),
        now: () => time,
        probe: async () => {
          time = new Date(NOW.getTime() + 3_600_000); // the Mac slept here
          return { kind: 'none' };
        },
      }),
    );
    expect(r.sources.target).toMatchObject({
      retry: true,
      tried: 1,
      total: 2,
    });
  });

  it('a name with no answer waits behind the names not tried yet', async () => {
    const settings = list(['Aaa', 'Bbb', 'Ccc']);
    let time = NOW;
    const first: string[] = [];
    await runDiscovery(
      db,
      deps({
        settings,
        now: () => time,
        probe: async (item) => {
          first.push(item.company);
          time = new Date(NOW.getTime() + 3_600_000);
          return { kind: 'retry' };
        },
      }),
    );
    const second: string[] = [];
    await runDiscovery(db, deps({ settings, probe: asked(second, 'retry') }));
    expect(first).toEqual(['Aaa']);
    expect(second).toEqual(['Bbb', 'Ccc', 'Aaa']);
  });

  it('with the network down no name counts as tried and all are retried', async () => {
    const down = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const r = await runDiscovery(
      db,
      deps({ settings: list(['Aaa']), fetch: down, probe: undefined }),
    );
    expect(r.sources.target).toMatchObject({
      retry: true,
      tried: 0,
      total: 1,
    });
    expect(await seenCount('target')).toBe(0);
  });

  it('asks a host that answered 429 no more in this step', async () => {
    const urls: string[] = [];
    const fetchFn = (async (url: string) => {
      urls.push(url);
      return new Response('x', {
        status: url.includes('workable') ? 429 : 404,
      });
    }) as unknown as typeof fetch;
    await runDiscovery(
      db,
      deps({
        settings: list(['Aaa', 'Bbb']),
        fetch: fetchFn,
        probe: undefined,
      }),
    );
    expect(urls.filter((u) => u.includes('workable'))).toHaveLength(1);
  });

  it('asks for no retry when the daily limit is reached', async () => {
    const r = await runDiscovery(
      db,
      deps({
        settings: list(['Aaa', 'Bbb']),
        limit: 1,
        probe: async (item) =>
          item.company === 'Aaa'
            ? { kind: 'board', ats: 'lever', board: 'aaa', open: 1, ok: 1 }
            : { kind: 'retry' },
      }),
    );
    expect(r.added).toBe(1);
    expect(r.sources.target?.retry).toBeUndefined();
  });
});
