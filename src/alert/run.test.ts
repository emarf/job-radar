import {
  chmodSync,
  mkdtempSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {
  countUnchecked,
  listNewToCheck,
  listOpenQuestions,
} from '../query/experience.ts';
import {
  deleteSwitch,
  localDay,
  readCount,
  writeCount,
  writeSwitch,
} from '../match/auto-state.ts';
import { loadCheckInput } from '../match/check.ts';
import { CHECK_VERSION, fingerprint } from '../match/check-input.ts';
import type { ProcessRunner } from '../match/claude-runner.ts';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCompanies } from '../collect/companies.ts';
import { runFetch } from '../collect/fetch.ts';
import { connect } from '../db.ts';
import { dropDueCompanies } from '../collect/autodrop.ts';
import { runDiscovery } from '../collect/discover.ts';
import { matchAll } from '../match/match.ts';
import {
  markFirstCheck,
  saveCheckVerdict,
  saveEval,
  saveOwnerAnswer,
} from '../match/experience-store.ts';
import { listNewPostings } from '../query/new-postings.ts';
import { stamp } from '../query/health.ts';
import { guardManualFetch, runScheduled, type RunDeps } from './run.ts';

vi.mock('../enrich/embed.ts', () => ({ embedPending: vi.fn(async () => 0) }));
vi.mock('../collect/discover.ts', () => ({ runDiscovery: vi.fn() }));
vi.mock('../collect/autodrop.ts', async (orig) => ({
  ...(await orig<typeof import('../collect/autodrop.ts')>()),
  dropDueCompanies: vi.fn(async () => ({ count: 0, reasons: [] })),
}));
vi.mock('../match/match.ts', () => ({ matchAll: vi.fn() }));

const BOT = '123456:abc-fake-bot-key';
const H = 3600_000;
const T0 = new Date('2026-12-18T10:00:00Z');

let db: pg.Client;
let dir: string;
let now: Date;
let boards: Record<string, string[]>; // board -> titles ("U" prefix = unclear, trailing number = score)
let failBoards: Set<string>;
let telegramStatus: number;
let macFails: boolean;
let alive: boolean;
let telegramSent: string[];
let macSent: string[];
let atsCalls: number;
type NRow = {
  company?: string;
  role?: string;
  url?: string;
  status?: string;
  on?: string;
};
// the fake Notion: rows, or a failure mode (spec 003-applied-filter story 4)
let notion: { rows: NRow[] } | { fail: string };
let blockStateWrite = false; // the Notion call makes the state folder read-only until the next Telegram send
let notionCalls: string[];

// the fake Claude Code: the titles it was asked about, and its answer per title
let asked: string[];
let answers: Record<string, string>; // title -> verdict or 'failed'; '*' for the others
let takes: number; // how long one call takes
let during: () => void;
const claude: ProcessRunner = async (_file, _args, opts) => {
  const title = /"title":"([^"]+)"/.exec(opts.input)![1]!;
  asked.push(title);
  during();
  now = new Date(now.getTime() + takes);
  const verdict = answers[title] ?? answers['*'] ?? 'fits';
  if (verdict === 'failed') throw new Error('not signed in');
  return {
    code: 0,
    stdout: JSON.stringify({
      subtype: 'success',
      structured_output: { verdict, reason: `why ${title}` },
    }),
  };
};

const lever = (titles: string[]) =>
  titles.map((t) => ({
    id: t,
    text: t,
    categories: { location: 'Remote' },
    hostedUrl: `https://jobs.example/${encodeURIComponent(t)}`,
    createdAt: T0.getTime(),
    description: `<p>${t}</p>`,
    descriptionPlain: t,
    lists: [],
  }));

const SCHEMA = JSON.parse(
  readFileSync('test/fixtures/notion-schema.json', 'utf8'),
);
const txt = (s: string) => [{ plain_text: s }];
const reply = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
});
function fakeNotion(
  url: string,
  init?: { body?: string; signal?: AbortSignal },
) {
  notionCalls.push(url);
  if ('fail' in notion) {
    const f = notion.fail;
    if (f === 'hang')
      return new Promise((_, reject) =>
        init!.signal!.addEventListener('abort', () =>
          reject(new Error('abort')),
        ),
      );
    if (f === '401') return reply({}, 401);
    if (f === '500') return reply({}, 500);
    if (f === 'body')
      return {
        ok: true,
        status: 200,
        json: async () => Promise.reject(new Error('bad')),
      };
    if (f === 'schema') {
      if (!url.includes('/query')) {
        const props = { ...SCHEMA.properties, Role: { type: 'number' } };
        return reply({ ...SCHEMA, properties: props });
      }
    }
    if (f === 'page2') {
      if (!url.includes('/query')) return reply(SCHEMA);
      return init?.body && JSON.parse(init.body).start_cursor
        ? reply({}, 500)
        : reply({
            has_more: true,
            next_cursor: 'c',
            request_status: { type: 'complete' },
            results: [],
          });
    }
  }
  if (!url.includes('/query')) return reply(SCHEMA);
  const rows = 'rows' in notion ? notion.rows : [];
  return reply({
    has_more: false,
    next_cursor: null,
    request_status: { type: 'complete' },
    results: rows.map((r) => ({
      properties: {
        Company: { type: 'title', title: txt(r.company ?? '') },
        Role: { type: 'rich_text', rich_text: txt(r.role ?? '') },
        'Posting URL': { type: 'url', url: r.url ?? null },
        Status: {
          type: 'status',
          status: r.status ? { name: r.status } : null,
        },
        Applied: { type: 'date', date: r.on ? { start: r.on } : null },
      },
    })),
  });
}

const fakeFetch = (async (url: string, init?: { body?: string }) => {
  if (url.startsWith('https://api.telegram.org/')) {
    chmodSync(dir, 0o700);
    telegramSent.push(JSON.parse(init!.body!).text);
    return { status: telegramStatus, json: async () => ({ ok: true }) };
  }
  if (url.startsWith('https://api.notion.com/')) {
    if (blockStateWrite) chmodSync(dir, 0o500);
    return fakeNotion(url, init);
  }
  atsCalls++;
  const board = /postings\/([^?]+)/.exec(url)![1]!;
  if (failBoards.has(board))
    return { ok: false, status: 500, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => lever(boards[board]!) };
}) as unknown as typeof fetch;

const deps = (o: Partial<RunDeps> = {}): RunDeps => ({
  now: () => now,
  folder: dir,
  openDb: async () => ({
    query: ((...a: unknown[]) =>
      (db.query as (...x: unknown[]) => unknown)(...a)) as never,
    end: async () => {},
  }),
  withTransaction: (tx, fn) => fn(tx),
  fetch: fakeFetch,
  isAlive: () => alive,
  runner: (async (file: string, args: string[]) => {
    if (macFails) throw new Error('mac down');
    macSent.push([file, ...args].join(' '));
  }) as never,
  // the hourly summary is off here: the tests of features 1 to 3 keep their expectations (spec 004 SC-006)
  env: { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42', HOURLY_SUMMARY: '0' },
  companiesPath: join(dir, 'companies.yaml'),
  profilePath: join(dir, 'profile.yaml'),
  claude,
  rubricPath: join(dir, 'rubric.md'),
  ...o,
});
const run = (o?: Partial<RunDeps>) => runScheduled(deps(o));
const state = () => JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
const alerted = async () =>
  (
    await db.query(
      'SELECT title FROM postings WHERE alerted_at IS NOT NULL AND NOT alert_baseline ORDER BY title',
    )
  ).rows.map((r) => r.title);
// stores a "fits" verdict on one posting that an earlier run fetched
const setFits = async (title: string) => {
  const { rows } = await db.query('SELECT id FROM postings WHERE title = $1', [
    title,
  ]);
  await saveCheckVerdict(
    db,
    rows[0].id,
    { verdict: 'fits', reason: 'React work matches', fingerprint: 'f' },
    now,
  );
};
const later = (h: number) => (now = new Date(T0.getTime() + h * H));
// a load that an earlier run wrote, `h` hours after T0
const load = async (name: string, h: number, status: 'ok' | 'error') => {
  await db.query(
    `INSERT INTO fetch_runs (company_id, started_at, finished_at, status, error)
     SELECT id, $2, $2, $3, $4 FROM companies WHERE name = $1`,
    [
      name,
      new Date(T0.getTime() + h * H),
      status,
      status === 'error' ? 'HTTP 500 secret-detail' : null,
    ],
  );
};
// with the failed load of the next run these are the 3 errors of a failing company
const twoErrors = async (name: string) => {
  await load(name, 1, 'error');
  await load(name, 2, 'error');
};
const companyId = async (name: string): Promise<number> =>
  (await db.query('SELECT id FROM companies WHERE name = $1', [name])).rows[0]
    .id;
// runFetch stamps its loads with the system clock, so it must show the time of the run
const onFakeClock = (o: Partial<RunDeps> = {}) => {
  vi.setSystemTime(now);
  return run(o);
};
const fakeClock = async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  await db.query('UPDATE fetch_runs SET started_at = $1', [T0]);
};
// the only good load of these tests is the first run, at T0
const failingEntry = (name: string, errors: number) =>
  `${name}: no good load since ${stamp(T0)} (${errors} errors).`;
const listFiles = () =>
  readdirSync(join(dir, 'digests'))
    .filter((f) => f.endsWith('.html'))
    .sort()
    .map((f) => readFileSync(join(dir, 'digests', f), 'utf8'));

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  // session copy: no first check, unless the test records one
  await db.query(
    'CREATE TEMP TABLE check_record (LIKE public.check_record INCLUDING ALL)',
  );
  dir = mkdtempSync(join(tmpdir(), 'radar-run-'));
  now = T0;
  boards = { acme: ['Base 0.1'], beta: ['Base 0.1'] };
  failBoards = new Set();
  telegramStatus = 200;
  macFails = false;
  alive = true;
  telegramSent = [];
  macSent = [];
  atsCalls = 0;
  notion = { rows: [] };
  notionCalls = [];
  asked = [];
  answers = {};
  takes = 0;
  during = () => {};
  writeFileSync(
    join(dir, 'companies.yaml'),
    '- {name: Acme, ats: lever, board: acme}\n- {name: Beta, ats: lever, board: beta}\n',
  );
  writeFileSync(
    join(dir, 'profile.yaml'),
    'version: v1\ntarget: x\nspokenLanguages: [english]\nfactSources:\n  - {path: f.md, split: h3}\n',
  );
  // stands in for embedding and scoring: verdict and score come from the title
  vi.mocked(matchAll).mockImplementation(async (d) => {
    await d.query(
      "UPDATE postings SET role_reason = CASE WHEN title LIKE 'R%' THEN 'r' END, location_verdict = CASE WHEN title LIKE 'U%' THEN 'unclear' WHEN title LIKE 'L%' THEN 'drop' ELSE 'ok' END WHERE true",
    );
    await d.query(
      `INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
       SELECT id, 'v1', substring(title from '[0-9.]+$')::float8, '{}' FROM postings WHERE closed_at IS NULL
       ON CONFLICT (posting_id, profile_version) DO NOTHING`,
    );
    return 0;
  });
  vi.mocked(runDiscovery).mockReset();
  vi.mocked(runDiscovery).mockResolvedValue({ added: 0, sources: {} });
  await run(); // first fetch stores the baseline
  // the baseline run may have run discovery, depending on the machine's time zone
  const st = state();
  delete st.discovery;
  writeFileSync(join(dir, 'state.json'), JSON.stringify(st));
  vi.mocked(runDiscovery).mockClear();
  telegramSent = [];
  macSent = [];
});
afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

describe('digest', () => {
  it('sends the ok postings by score, marks only them, then sends nothing', async () => {
    boards.acme = ['Base 0.1', 'B 0.8', 'A 0.9', 'C 0.7', 'U 0.95'];
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent).toHaveLength(1);
    const t = telegramSent[0]!;
    expect(t).toContain('3 new postings');
    expect(t.indexOf('A 0.9')).toBeLessThan(t.indexOf('B 0.8'));
    expect(t.indexOf('B 0.8')).toBeLessThan(t.indexOf('C 0.7'));
    expect(t).not.toContain('U 0.95');
    expect(await alerted()).toEqual(['A 0.9', 'B 0.8', 'C 0.7']);
    expect(existsSync(join(dir, 'run.lock'))).toBe(false);

    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(1);
    expect(macSent).toHaveLength(1);
    expect(state().lastResult).toBe('nothing-new');
  });

  // spec 001-apply-early FR-001 (2026-12-23)
  it('a posting over 30 days is not sent or marked, keeps its verdict and stays listed', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    now = new Date(T0.getTime() + 30 * 24 * H + 60_000);
    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toEqual([]);
    expect(macSent).toEqual([]);
    expect(await alerted()).toEqual([]);
    const found = await listNewPostings(db, new Date(0), false);
    expect(found.map((p) => p.title)).toContain('A 0.9');
    const { rows } = await db.query(
      "SELECT verdict FROM postings WHERE title = 'A 0.9'",
    );
    expect(rows[0].verdict).toBe('ok');
  });

  // spec 005-experience-fit story 1 scenario 1, story 3 scenario 6, B5
  it('a title-dropped posting that fits is sent once with its reason', async () => {
    boards.acme = ['Base 0.1', 'R 0.9'];
    await run();
    expect(telegramSent).toHaveLength(0);
    await setFits('R 0.9');
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('R 0.9');
    expect(telegramSent[0]).toContain('fits: React work matches');
    expect(telegramSent[0]).not.toContain('not checked');
    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(1);
  });

  it('a changed hash does not list an alerted posting again; a manual sync leaves alerted_at null', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    await run();
    telegramSent = [];
    await db.query(
      "UPDATE postings SET content_hash = 'old' WHERE title = 'A 0.9'",
    );
    boards.acme = ['Base 0.1', 'A 0.9', 'Z 0.5'];

    // manual-style sync: stores Z and the changed A, never touches alerted_at
    const [acme] = loadCompanies(join(dir, 'companies.yaml'));
    await runFetch(db, acme!, fakeFetch, now);
    const { rows } = await db.query(
      "SELECT alerted_at FROM postings WHERE title = 'Z 0.5'",
    );
    expect(rows[0].alerted_at).toBeNull();

    await run();
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('Z 0.5');
    expect(telegramSent[0]).not.toContain('A 0.9');
  });

  it('both channels fail: alerted_at stays null and the next run sends again', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    macFails = true;
    telegramStatus = 500;
    expect(await run()).toEqual({ result: 'failed', kind: 'delivery' });
    expect(await alerted()).toEqual([]);
    expect(state().lastResult).toBe('failed');

    macFails = false;
    telegramStatus = 200;
    expect(await run()).toEqual({ result: 'ok' });
    expect(await alerted()).toEqual(['A 0.9']);
  });

  it('one channel fails: alerted_at is set and the error is in state', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    telegramStatus = 500;
    expect(await run()).toEqual({ result: 'ok' });
    expect(await alerted()).toEqual(['A 0.9']);
    expect(state().delivery.telegram.error).toContain('500');
    expect(state().delivery.mac.error).toBeNull();
  });

  // spec 007-radar-health D8
  it('3 errors in 3 hours give no name and no alert; no digest without news', async () => {
    failBoards.add('beta');
    await run();
    await run();
    expect(telegramSent).toHaveLength(0);
    boards.acme = ['Base 0.1', 'A 0.9'];
    await run(); // third failure
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).not.toContain('Beta');
    await run(); // nothing new: nothing is sent
    expect(telegramSent).toHaveLength(1);
    expect(state().lastFailureAlertAt).toBeUndefined();
  });
});

describe('whole-run failures', () => {
  const failureAlerts = () =>
    telegramSent.filter((t) => t.includes('job-radar:'));
  const down =
    (msg = 'down') =>
    async () => {
      throw new Error(msg);
    };

  it('database down: one alert per 6 h on both channels, no Docker call', async () => {
    const openDb = down('connect ECONNREFUSED');
    expect(await run({ openDb })).toEqual({
      result: 'failed',
      kind: 'database',
    });
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('pnpm run db:up');
    expect(macSent).toHaveLength(1);
    expect(macSent.every((c) => c.startsWith('terminal-notifier'))).toBe(true);

    later(3);
    await run({ openDb });
    expect(failureAlerts()).toHaveLength(1);
    later(6);
    await run({ openDb });
    expect(failureAlerts()).toHaveLength(2);
    expect(macSent).toHaveLength(2);
    expect(existsSync(join(dir, 'run.lock'))).toBe(false);
  });

  it('keeps the bot key out of state, result and alerts (FR-014)', async () => {
    const r = await run({
      openDb: down(`boom ${BOT} ${encodeURIComponent(BOT)}`),
    });
    const all =
      JSON.stringify(r) + readFileSync(join(dir, 'state.json'), 'utf8');
    expect(all).not.toContain('abc-fake');
    expect(state().lastError).toContain('[removed]');
    expect(macSent.join('\n') + telegramSent.join('\n')).not.toContain(
      'abc-fake',
    );
  });

  it('a token across the 200-char cut leaves no prefix in lastError (FR-014)', async () => {
    await run({ openDb: down('x'.repeat(190) + BOT) });
    expect(state().lastError).not.toContain('123456');
    expect(state().lastError).not.toContain(BOT.slice(0, 8));
  });

  it('the failure alert has no click target', async () => {
    await run({ openDb: down() });
    expect(macSent).toHaveLength(1);
    expect(macSent[0]).not.toContain('-open');
  });

  it('a failing db.end after an ok run keeps ok and sends no crash alert', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    const open = deps().openDb;
    const openDb = async () => ({
      ...(await open()),
      end: async () => {
        throw new Error(`close ${BOT}`);
      },
    });
    expect(await run({ openDb })).toEqual({ result: 'ok' });
    expect(state().lastResult).toBe('ok');
    expect(telegramSent).toHaveLength(1); // the digest only
    expect(macSent).toHaveLength(1);
  });

  it('a throw outside the steps is kind crash', async () => {
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({ pid: 99999, startedAt: T0.toISOString() }),
    );
    const isAlive = () => {
      throw new Error('probe broke');
    };
    expect(await run({ isAlive })).toEqual({ result: 'failed', kind: 'crash' });
    expect(state().failureKind).toBe('crash');
    expect(failureAlerts()).toHaveLength(1);
  });

  it('a failure alert that no channel delivered is not recorded', async () => {
    macFails = true;
    telegramStatus = 500;
    await run({ openDb: down() });
    expect(state().lastFailureAlertAt).toBeUndefined();
    macFails = false;
    telegramStatus = 200;
    await run({ openDb: down() });
    expect(failureAlerts()).toHaveLength(2); // the failed try and the retry
    expect(macSent).toHaveLength(1);
    expect(state().lastFailureAlertAt).toBe(T0.toISOString());
  });

  it('every company fails: failure alert', async () => {
    failBoards.add('acme').add('beta');
    expect(await run()).toEqual({
      result: 'failed',
      kind: 'all-fetches-failed',
    });
    expect(failureAlerts()).toHaveLength(1);
  });

  it('missing profile or no facts: scoring', async () => {
    expect(await run({ profilePath: join(dir, 'none.yaml') })).toEqual({
      result: 'failed',
      kind: 'scoring',
    });
    vi.mocked(matchAll).mockRejectedValue(new Error('no facts'));
    later(7);
    expect(await run()).toEqual({ result: 'failed', kind: 'scoring' });
    expect(state().failureKind).toBe('scoring');
  });

  it('empty or missing companies.yaml: config, no fetch', async () => {
    atsCalls = 0;
    writeFileSync(join(dir, 'companies.yaml'), '[]\n');
    expect(await run()).toEqual({ result: 'failed', kind: 'config' });
    later(7);
    expect(await run({ companiesPath: join(dir, 'none.yaml') })).toEqual({
      result: 'failed',
      kind: 'config',
    });
    expect(atsCalls).toBe(0);
  });

  it('a failed alerted_at write sends a failure alert, writes nothing, frees the lock', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    let calls = 0;
    const withTransaction: RunDeps['withTransaction'] = async (tx, fn) => {
      if (++calls > 2) throw new Error('write failed'); // 2 companies pass, markAlerted fails
      return fn(tx);
    };
    expect(await run({ withTransaction })).toEqual({
      result: 'failed',
      kind: 'database',
    });
    expect(await alerted()).toEqual([]); // a duplicate later, never a miss
    expect(existsSync(join(dir, 'run.lock'))).toBe(false);
  });
});

// spec 005-experience-fit D12, D23 (2026-12-22): postings that migration 0010 marked and no digest ever sent
describe('never-sent backlog', () => {
  // all start with the mark; the first run after the change must see them that way
  const backlog = async (titles: string[], baseline: string[] = []) => {
    boards.acme = ['Base 0.1', ...titles];
    const [acme] = loadCompanies(join(dir, 'companies.yaml'));
    await runFetch(db, acme!, fakeFetch, now);
    await db.query(
      `UPDATE postings SET alerted_at = $1, alert_baseline = true, baseline = (title = ANY($3))
       WHERE title = ANY($2)`,
      [now, titles, baseline],
    );
  };
  const decide = async (title: string, verdict: 'fits' | 'no' | 'unsure') => {
    const { rows } = await db.query(
      'SELECT id FROM postings WHERE title = $1',
      [title],
    );
    await saveCheckVerdict(
      db,
      rows[0].id,
      { verdict, reason: `why ${title}`, fingerprint: 'f' },
      now,
    );
  };

  it('sends nothing until it fits, then each fit once', async () => {
    const titles = Array.from({ length: 60 }, (_, i) => `P${i} 0.5`);
    await backlog(titles, titles.slice(0, 50));
    expect(
      await run({
        env: { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' },
      }),
    ).toEqual({ result: 'nothing-new' });
    // the summary line counts them as the check does
    const unchecked = await countUnchecked(db, now);
    expect(unchecked).toBeGreaterThanOrEqual(60);
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain(
      `not checked by experience: ${unchecked}`,
    );
    expect(telegramSent[0]).not.toMatch(/P\d+ 0\.5/);
    expect(macSent).toEqual([]);

    telegramSent = [];
    await decide('P0 0.5', 'fits'); // baseline
    await decide('P59 0.5', 'fits'); // not baseline
    await decide('P1 0.5', 'no');
    await decide('P2 0.5', 'unsure');
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('2 new postings');
    expect(telegramSent[0]).toContain('P0 0.5');
    expect(telegramSent[0]).toContain('fits: why P59 0.5');
    expect(await alerted()).toEqual(['P0 0.5', 'P59 0.5']);
    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(1);
  });

  it('a fit obeys the Notion filter', async () => {
    const notionEnv = {
      TELEGRAM_BOT_TOKEN: BOT,
      TELEGRAM_CHAT_ID: '42',
      HOURLY_SUMMARY: '0',
      NOTION_TOKEN: 'secret_abc',
      NOTION_DATA_SOURCE_ID: '11111111-2222-3333-4444-555566667777',
    };
    await backlog(['A 0.9', 'B 0.8'], ['A 0.9', 'B 0.8']);
    await decide('A 0.9', 'fits');
    await decide('B 0.8', 'fits');
    const row = (role: string, status: string) => ({
      company: 'Acme',
      role,
      status,
      on: '2026-12-10',
    });
    notion = {
      rows: [row('A 0.9', 'In progress'), row('B 0.8', 'Rejected')],
    };
    await run({ env: notionEnv });
    expect(telegramSent[0]).not.toContain('A 0.9');
    expect(telegramSent[0]).toContain('B 0.8');
    expect(telegramSent[0]).toContain('already applied');
    expect(await alerted()).toEqual(['B 0.8']);
  });

  // spec 005-experience-fit D12, D23 (2026-12-23): the postings a company had open when it was added
  it('a new company: its baseline waits for a check fit or a yes, then goes once', async () => {
    const open = Array.from({ length: 50 }, (_, i) => `G${i} 0.5`);
    boards.gamma = [...open, 'U1 0.5', 'R1 0.5'];
    writeFileSync(
      join(dir, 'companies.yaml'),
      '- {name: Gamma, ats: lever, board: gamma}\n',
    );
    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(telegramSent.concat(macSent)).toEqual([]);
    // 50 rule-ok and 1 unclear; the title-dropped one stays out, and Acme and Beta left companies.yaml
    const taken = await listNewToCheck(db, now);
    expect(taken.filter((p) => p.company === 'Gamma')).toHaveLength(51);
    expect(await countUnchecked(db, now)).toBe(taken.length);

    await decide('G0 0.5', 'fits');
    await decide('U1 0.5', 'fits'); // unclear location: a question, not a send
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('1 new posting');
    expect(telegramSent[0]).toContain('fits: why G0 0.5');
    expect(telegramSent[0]).not.toContain('U1 0.5');

    const { rows } = await db.query(
      "SELECT id FROM postings WHERE title = 'U1 0.5'",
    );
    await saveOwnerAnswer(db, rows[0].id, 'fit', 'check-answer', now);
    telegramSent = [];
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('1 new posting');
    expect(telegramSent[0]).toContain('U1 0.5');
    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(1);
    expect(await alerted()).toEqual(['G0 0.5', 'U1 0.5']);
  });
});

// spec 005-experience-fit D4, D19, D21 (2026-12-23): after the first check, only a "fits" is sent
describe('send only after the check', () => {
  const env = { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' };
  const idOf = async (title: string): Promise<number> =>
    (await db.query('SELECT id FROM postings WHERE title = $1', [title]))
      .rows[0].id;
  const lists = () =>
    existsSync(join(dir, 'digests'))
      ? readdirSync(join(dir, 'digests'))
          .map((f) => readFileSync(join(dir, 'digests', f), 'utf8'))
          .join('')
      : '';

  it('waiting postings get the summary only, and a fit goes once, however late', async () => {
    await markFirstCheck(db, now);
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8', 'R 0.7'];
    expect(await run({ env })).toEqual({ result: 'nothing-new' });
    const all = await countUnchecked(db, now);
    const fitting = await countUnchecked(db, now, true);
    expect(all - fitting).toBe(1); // R 0.7
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('nothing new since');
    expect(telegramSent[0]).toContain(
      `not checked by experience: ${all} (${fitting} with a fitting title)`,
    );
    expect(telegramSent[0]).not.toMatch(/[ABR] 0\.|Acme/);
    expect(macSent).toEqual([]);
    expect(await alerted()).toEqual([]);
    // radar new still lists them
    const listed = await listNewPostings(db, new Date(0), false);
    expect(listed.map((p) => p.title)).toEqual(
      expect.arrayContaining(['A 0.9', 'B 0.8']),
    );

    later(24 * 29);
    telegramSent = [];
    await setFits('A 0.9');
    await saveCheckVerdict(
      db,
      await idOf('B 0.8'),
      { verdict: 'unsure', reason: 'not sure', fingerprint: 'f' },
      now,
    );
    expect(await run({ env })).toEqual({ result: 'ok' });
    for (const text of [telegramSent[0]!, lists()]) {
      expect(text).toContain('A 0.9');
      expect(text).toContain('fits: React work matches');
      expect(text).not.toContain('B 0.8');
    }
    expect(macSent).toHaveLength(1);
    expect(macSent[0]).toContain('1 new posting');
    expect(await alerted()).toEqual(['A 0.9']);

    telegramSent = [];
    await saveOwnerAnswer(db, await idOf('B 0.8'), 'fit', 'check-answer', now);
    expect(await run({ env })).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('B 0.8');
    expect(telegramSent[0]).toContain('fits: you said yes');
    expect(telegramSent[0]).not.toContain('A 0.9');
    expect(await run({ env })).toEqual({ result: 'nothing-new' });
    expect(macSent).toHaveLength(2);
  });
});

describe('spoken languages', () => {
  const reason = async () =>
    (
      await db.query(
        "SELECT location_reason FROM postings WHERE title LIKE 'Fluent German%'",
      )
    ).rows[0]?.location_reason;

  it('come from profile.yaml like a manual fetch', async () => {
    boards.acme = ['Base 0.1', 'Fluent German 0.9'];
    writeFileSync(
      join(dir, 'profile.yaml'),
      'version: v1\ntarget: x\nspokenLanguages: [english, german]\nfactSources:\n  - {path: f.md, split: h3}\n',
    );
    await run();
    expect(await reason()).not.toMatch(/German required/);
  });

  it('English only still drops a German requirement', async () => {
    boards.acme = ['Base 0.1', 'Fluent German 0.9'];
    await run();
    expect(await reason()).toMatch(/German required/);
  });
});

describe('lost database connection', () => {
  it('ends the run as failed, sends the failure alert and releases the lock', async () => {
    const openDb = async () => {
      const lost = await connect();
      const { rows } = await lost.query('SELECT pg_backend_pid() AS pid');
      const ended = new Promise((resolve) => lost.once('end', resolve));
      await db.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
      await ended; // lost while idle
      return lost;
    };
    expect(await run({ openDb })).toEqual({
      result: 'failed',
      kind: 'database',
    });
    expect(telegramSent).toHaveLength(1);
    expect(macSent).toHaveLength(1);
    expect(state().failureKind).toBe('database');
    expect(existsSync(join(dir, 'run.lock'))).toBe(false);
  });
});

describe('lock', () => {
  const lock = (ageMs: number) =>
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({
        pid: 99999,
        startedAt: new Date(T0.getTime() - ageMs).toISOString(),
      }),
    );

  it('busy: no fetch, no send, no state change', async () => {
    lock(10 * 60_000);
    const before = readFileSync(join(dir, 'state.json'), 'utf8');
    atsCalls = 0;
    expect(await run()).toEqual({ result: 'busy' });
    expect(atsCalls).toBe(0);
    expect(telegramSent.concat(macSent)).toEqual([]);
    expect(readFileSync(join(dir, 'state.json'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'run.lock'))).toBe(true);
  });

  it('stuck: alert once per 6 hours, lock stays', async () => {
    lock(3 * H);
    expect(await run()).toEqual({ result: 'failed', kind: 'stuck' });
    expect(telegramSent[0]).toContain('stuck since');
    later(1);
    await run();
    expect(telegramSent).toHaveLength(1);
    later(6);
    await run();
    expect(telegramSent).toHaveLength(2);
    expect(existsSync(join(dir, 'run.lock'))).toBe(true);
  });

  it('dead holder: the run goes on', async () => {
    lock(3 * H);
    alive = false;
    boards.acme = ['Base 0.1', 'A 0.9'];
    expect(await run()).toEqual({ result: 'ok' });
  });
});

describe('guardManualFetch', () => {
  const lock = (ageMs: number) =>
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({
        pid: 99999,
        startedAt: new Date(T0.getTime() - ageMs).toISOString(),
      }),
    );
  it('proceeds on a free lock and holds it', async () => {
    expect(await guardManualFetch(dir, T0, () => true)).toEqual({
      proceed: true,
    });
    expect(existsSync(join(dir, 'run.lock'))).toBe(true);
  });
  it('refuses on a busy lock', async () => {
    lock(60_000);
    expect(await guardManualFetch(dir, T0, () => true)).toEqual({
      proceed: false,
      reason: 'another run is in progress (scheduled run or radar fetch)',
    });
  });
  it('refuses on a stuck lock with the start time', async () => {
    lock(3 * H);
    const r = await guardManualFetch(dir, T0, () => true);
    expect(r).toMatchObject({ proceed: false });
    expect((r as { reason: string }).reason).toMatch(/stuck since \d\d:\d\d$/);
  });
  it('takes over a dead holder', async () => {
    lock(3 * H);
    expect(await guardManualFetch(dir, T0, () => false)).toEqual({
      proceed: true,
    });
  });
});

// spec 002-more-companies D7, D10, B9, FR-001..FR-005
describe('discovery in the scheduled run', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 18, h, m);
  const ok = (failedDays = 0) => ({
    at: 'x',
    result: failedDays ? ('failed' as const) : ('ok' as const),
    failedDays,
  });
  const discoverOnce = (added = 0, hn = ok()) =>
    vi.mocked(runDiscovery).mockResolvedValueOnce({ added, sources: { hn } });

  it('runs once a day from 09:00: 09:05 yes, 10:00 and 11:00 no', async () => {
    now = at(8, 30);
    await run();
    expect(runDiscovery).not.toHaveBeenCalled();
    now = at(9, 5);
    await run();
    now = at(10);
    await run();
    now = at(11);
    await run();
    expect(runDiscovery).toHaveBeenCalledTimes(1);
    expect(state().discovery.day).toBe('2026-12-18');
    now = new Date(2026, 11, 19, 9, 0);
    await run();
    expect(runDiscovery).toHaveBeenCalledTimes(2);
  });

  it('runs at 11:30 after a sleep, with the lock held and the 20 and 50 minute limit', async () => {
    now = at(11, 30);
    vi.mocked(runDiscovery).mockImplementationOnce(async (_db, d) => {
      expect(existsSync(join(dir, 'run.lock'))).toBe(true);
      expect(d.deadline).toEqual(at(11, 50));
      expect(d.yaml.map((c) => c.name)).toEqual(['Acme', 'Beta']);
      return { added: 0, sources: {} };
    });
    await run();
    expect(runDiscovery).toHaveBeenCalledTimes(1);
  });

  it('runs on the nothing-new and the failed-delivery paths', async () => {
    now = at(9, 5);
    expect(await run()).toEqual({ result: 'nothing-new' });
    expect(runDiscovery).toHaveBeenCalledTimes(1);
    now = new Date(2026, 11, 19, 9, 5);
    boards.acme = ['Base 0.1', 'A 0.9'];
    macFails = true;
    telegramStatus = 500;
    expect(await run()).toEqual({ result: 'failed', kind: 'delivery' });
    expect(runDiscovery).toHaveBeenCalledTimes(2);
  });

  it('a whole-run failure runs no discovery', async () => {
    now = at(9, 5);
    writeFileSync(join(dir, 'companies.yaml'), '[]\n');
    expect(await run()).toEqual({ result: 'failed', kind: 'config' });
    expect(runDiscovery).not.toHaveBeenCalled();
  });

  it('a throwing discovery changes no result and sends no alert (SC-004)', async () => {
    now = at(9, 5);
    vi.mocked(runDiscovery).mockRejectedValueOnce(new Error(`boom ${BOT}`));
    boards.acme = ['Base 0.1', 'A 0.9'];
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).not.toContain('boom');
    expect(state().discovery.day).toBe('2026-12-18');
    expect(state().discovery.stepFailed).toBe('2026-12-18');
    expect(state().lastResult).toBe('ok');
    await run(); // the day is done: no retry every hour
    expect(runDiscovery).toHaveBeenCalledTimes(1);
  });

  it('a throwing auto-drop does not stop the run', async () => {
    vi.mocked(dropDueCompanies).mockRejectedValueOnce(new Error(`x ${BOT}`));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    boards.acme = ['Base 0.1', 'A 0.9'];
    expect(await run()).toEqual({ result: 'ok' });
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).not.toContain('failed');
    expect(console.error).toHaveBeenCalledWith(
      'auto-drop failed; the run goes on',
    );
  });

  it('fetches the auto-added companies too (D8)', async () => {
    await db.query(
      `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at)
       VALUES ('Gamma', 'lever', 'gamma', 'hn', 'x', 1, 1, 'active', now())`,
    );
    boards.gamma = ['Base 0.1'];
    atsCalls = 0;
    await run();
    expect(atsCalls).toBe(3);
  });

  it('footer: "3 companies added" shows once; the count survives a run without digest', async () => {
    now = at(9, 5);
    discoverOnce(3);
    await run(); // nothing-new: added counted, nothing sent
    expect(telegramSent).toHaveLength(0);
    expect(state().discovery.addedUnshown).toBe(3);
    now = at(10);
    boards.acme = ['Base 0.1', 'A 0.9'];
    await run();
    expect(telegramSent[0]).toContain('\n3 companies added');
    expect(state().discovery.addedUnshown).toBe(0);
    now = at(11);
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8'];
    await run();
    expect(telegramSent[1]).not.toContain('added');
  });

  it('a failed delivery keeps the added count; new additions of the same step come after the digest', async () => {
    now = at(10);
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({
        discovery: { day: '2026-12-18', addedUnshown: 2, sources: {} },
      }),
    );
    boards.acme = ['Base 0.1', 'A 0.9'];
    macFails = true;
    telegramStatus = 500;
    await run();
    expect(state().discovery.addedUnshown).toBe(2);
    macFails = false;
    telegramStatus = 200;
    await run();
    expect(telegramSent.at(-1)).toContain('2 companies added');
  });

  it('footer: a source failed 3 days in a row shows, 2 does not; no foreign text; fits the limit', async () => {
    const failed = (n: number) => ({
      at: 'x',
      result: 'failed' as const,
      failedDays: n,
    });
    const put = (n: number) =>
      writeFileSync(
        join(dir, 'state.json'),
        JSON.stringify({
          discovery: {
            day: '2026-12-18',
            addedUnshown: 1,
            sources: { hn: failed(n), target: failed(n) },
          },
        }),
      );
    now = at(10);
    put(2);
    boards.acme = ['Base 0.1', 'A 0.9'];
    await run();
    expect(telegramSent[0]).not.toContain('discovery:');
    put(3);
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8'];
    await run();
    expect(telegramSent[1]).toContain(
      'discovery: target list failed 3 days in a row\ndiscovery: HN failed 3 days in a row\n1 company added',
    );

    const titles = Array.from(
      { length: 40 },
      (_, i) => `Job ${'x'.repeat(100)} ${i} 0.5`,
    );
    put(3);
    boards.acme = ['Base 0.1', ...titles];
    await run();
    const t = telegramSent[2]!;
    expect(t.length).toBeLessThanOrEqual(4096);
    expect(t).toContain('discovery: HN failed 3 days in a row');
    expect(t).toContain('1 company added');
  });

  it('failedDays adds up on a failed day and resets on a good one', async () => {
    const res = (result: 'failed' | 'ok') => ({
      added: 0,
      sources: {
        hn: { at: 'x', result, failedDays: result === 'failed' ? 1 : 0 },
      },
    });
    vi.mocked(runDiscovery).mockResolvedValueOnce(res('failed'));
    now = at(9, 5);
    await run();
    vi.mocked(runDiscovery).mockResolvedValueOnce(res('failed'));
    now = new Date(2026, 11, 19, 9, 5);
    await run();
    expect(state().discovery.sources.hn.failedDays).toBe(2);
    vi.mocked(runDiscovery).mockResolvedValueOnce(res('ok'));
    now = new Date(2026, 11, 20, 9, 5);
    await run();
    expect(state().discovery.sources.hn.failedDays).toBe(0);
  });

  // spec 002-more-companies D7 (amended 2026-12-21): a step with a failed source is retried the same day
  describe('retry of a failed step the same day', () => {
    const res = (
      hn: 'failed' | 'ok',
      added = 0,
      extra: Record<string, unknown> = {},
    ) => ({
      added,
      sources: {
        hn: { at: 'x', result: hn, failedDays: hn === 'failed' ? 1 : 0 },
        ...extra,
      },
    });
    const jobicyOk = { at: 'x', result: 'ok' as const, failedDays: 0 };

    it('a failed first attempt and an ok second attempt end the day as ok, no failed day', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('failed', 0, { jobicy: jobicyOk }),
      );
      now = at(9, 5);
      await run();
      expect(state().discovery.sources.hn.failedDays).toBe(1);
      vi.mocked(runDiscovery).mockResolvedValueOnce(res('ok', 4) as never);
      now = at(10, 5);
      await run();
      expect(runDiscovery).toHaveBeenCalledTimes(2);
      const second = vi.mocked(runDiscovery).mock.calls[1][1];
      expect(second.skip).toEqual(['jobicy']); // the ok source is not read again
      expect(second.limit).toBe(20);
      expect(state().discovery.sources.hn).toMatchObject({
        result: 'ok',
        failedDays: 0,
      });
      expect(state().discovery.sources.jobicy.result).toBe('ok');
      expect(state().discovery.addedUnshown).toBe(4);
      now = at(11, 5);
      await run();
      expect(runDiscovery).toHaveBeenCalledTimes(2); // all ok: no third attempt
    });

    it('a fully ok first attempt has no second attempt', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(res('ok'));
      now = at(9, 5);
      await run();
      now = at(10, 5);
      await run();
      expect(runDiscovery).toHaveBeenCalledTimes(1);
    });

    it('the 20 per day cap counts across attempts', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(res('failed', 12));
      now = at(9, 5);
      await run();
      vi.mocked(runDiscovery).mockResolvedValueOnce(res('ok', 5));
      now = at(10, 5);
      await run();
      expect(vi.mocked(runDiscovery).mock.calls[1][1].limit).toBe(8);
      expect(state().discovery.addedUnshown).toBe(17);
    });

    it('a failure on every attempt of the day counts as one failed day', async () => {
      vi.mocked(runDiscovery).mockResolvedValue(res('failed'));
      for (const h of [9, 10, 11]) {
        now = at(h, 5);
        await run();
      }
      expect(state().discovery.sources.hn.failedDays).toBe(1);
      now = new Date(2026, 11, 19, 9, 5);
      await run();
      expect(state().discovery.sources.hn.failedDays).toBe(2);
    });

    it('the next day starts fresh: all sources read, full cap', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('failed', 12, { jobicy: jobicyOk }),
      );
      now = at(9, 5);
      await run();
      vi.mocked(runDiscovery).mockResolvedValueOnce(res('ok'));
      now = new Date(2026, 11, 19, 9, 5);
      await run();
      const d = vi.mocked(runDiscovery).mock.calls[1][1];
      expect(d.skip).toEqual([]);
      expect(d.limit).toBe(20);
    });

    it('target probes with no answer are retried the same day', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('ok', 0, {
          target: { at: 'x', result: 'ok', failedDays: 0, retry: true },
        }),
      );
      now = at(9, 5);
      await run();
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('ok', 0, { target: { at: 'x', result: 'ok', failedDays: 0 } }),
      );
      now = at(10, 5);
      await run();
      expect(vi.mocked(runDiscovery).mock.calls[1][1].skip).toEqual(['hn']);
      expect(state().discovery.sources.target.retry).toBeUndefined();
      now = at(11, 5);
      await run();
      expect(runDiscovery).toHaveBeenCalledTimes(2);
    });

    it('a target source that ended ok with retry and then fails counts one failed day', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('ok', 0, {
          target: { at: 'x', result: 'ok', failedDays: 0, retry: true },
        }),
      );
      now = at(9, 5);
      await run();
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('ok', 0, {
          target: { at: 'x', result: 'failed', failedDays: 1 },
        }),
      );
      now = at(10, 5);
      await run();
      expect(state().discovery.sources.target.failedDays).toBe(1);
    });

    it('a first attempt of a new day that throws does not carry yesterday as today', async () => {
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('failed', 0, { jobicy: jobicyOk }),
      );
      now = at(9, 5);
      await run();
      vi.mocked(runDiscovery).mockRejectedValueOnce(new Error('db'));
      now = new Date(2026, 11, 19, 9, 5);
      await run();
      expect(state().discovery.stepFailed).toBe('2026-12-19');
      vi.mocked(runDiscovery).mockResolvedValueOnce(
        res('failed', 0, { jobicy: jobicyOk }),
      );
      now = new Date(2026, 11, 19, 10, 5);
      await run();
      expect(vi.mocked(runDiscovery).mock.calls[2][1].skip).toEqual([]); // jobicy was not read today
      expect(state().discovery.sources.hn.failedDays).toBe(2); // yesterday's and today's
    });
  });

  it('a company dropped in this run is not in the digest or the health line (D10)', async () => {
    await fakeClock();
    failBoards.add('beta');
    await twoErrors('Beta');
    later(25);
    vi.mocked(dropDueCompanies).mockImplementationOnce(async (d) => {
      await d.query("UPDATE companies SET active = false WHERE name = 'Beta'");
      return { count: 1, reasons: ['board gone'] };
    });
    boards.acme = ['Base 0.1', 'A 0.9'];
    await onFakeClock(); // Beta would be failing, but it is dropped first
    vi.useRealTimers();
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).not.toContain('Beta');
    expect(telegramSent[0]).not.toContain('health:');
  });
});

// spec 003-applied-filter story 1, 2, 4: the Notion filter in the scheduled run
describe('applied filter in the scheduled run', () => {
  const NOTION_ENV = {
    TELEGRAM_BOT_TOKEN: BOT,
    TELEGRAM_CHAT_ID: '42',
    NOTION_TOKEN: 'secret_abc',
    NOTION_DATA_SOURCE_ID: '11111111-2222-3333-4444-555566667777',
    HOURLY_SUMMARY: '0',
  };
  const runN = (o: Partial<RunDeps> = {}) => run({ env: NOTION_ENV, ...o });
  const row = (role: string, status: string, on = '2026-12-10'): NRow => ({
    company: 'Acme',
    role,
    status,
    on,
  });
  const html = () => listFiles().join('');
  const FOOTER = 'Notion failed: applied postings not hidden';
  let errors: string[];
  beforeEach(() => {
    errors = [];
    vi.spyOn(console, 'error').mockImplementation(
      (m) => void errors.push(String(m)),
    );
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8'];
  });
  afterEach(() => vi.restoreAllMocks());

  it('hides an In progress posting by company and title, keeps alerted_at null, shows the others', async () => {
    notion = { rows: [row('A 0.9', 'In progress')] };
    expect(await runN()).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('B 0.8');
    expect(telegramSent[0]).not.toContain('A 0.9');
    expect(telegramSent[0]).toContain('1 new posting');
    expect(await alerted()).toEqual(['B 0.8']);
  });

  // spec 005-experience-fit story 1 scenario 7, B6
  it('a posting that fits stays hidden while its row is In progress', async () => {
    boards.acme = ['Base 0.1', 'R 0.9'];
    await runN();
    await setFits('R 0.9');
    notion = { rows: [row('R 0.9', 'In progress')] };
    expect(await runN()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(0);
    expect(await alerted()).toEqual([]);
  });

  it('hides by Posting URL, and the board is part of the match (scenario 11)', async () => {
    boards.beta = ['Base 0.1', 'S 0.7'];
    boards.acme = ['Base 0.1', 'P 0.9'];
    const id = '11111111-aaaa-bbbb-cccc-111111111111';
    notion = {
      rows: [
        {
          url: `https://jobs.lever.co/acme/${id}/apply`,
          status: 'In progress',
        },
      ],
    };
    vi.mocked(matchAll).mockImplementationOnce(async (d) => {
      await d.query(
        "UPDATE postings SET ats_job_id = $1 WHERE title IN ('P 0.9', 'S 0.7')",
        [id],
      );
      await d.query(
        "UPDATE postings SET role_reason = NULL, location_verdict = 'ok' WHERE true",
      );
      await d.query(
        `INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
         SELECT id, 'v1', substring(title from '[0-9.]+$')::float8, '{}' FROM postings WHERE closed_at IS NULL
         ON CONFLICT (posting_id, profile_version) DO NOTHING`,
      );
      return 0;
    });
    await runN();
    expect(telegramSent[0]).toContain('S 0.7');
    expect(telegramSent[0]).not.toContain('P 0.9');
  });

  it('every other status shows with a note in Telegram, HTML and the notification; marked alerted', async () => {
    notion = { rows: [row('A 0.9', 'Rejected', '2026-12-10')] };
    await runN();
    expect(telegramSent[0]).toContain('A 0.9');
    expect(telegramSent[0]).toContain('already applied 2026-12-10, Rejected');
    expect(html()).toContain('already applied 2026-12-10, Rejected');
    expect(macSent[0]).toContain('already applied 2026-12-10, Rejected');
    expect(telegramSent[0]).not.toContain(FOOTER);
    expect(await alerted()).toEqual(['A 0.9', 'B 0.8']);
  });

  it('only hidden candidates: nothing-new, no send', async () => {
    notion = {
      rows: [row('A 0.9', 'In progress'), row('B 0.8', 'in progress')],
    };
    expect(await runN()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(0);
    expect(macSent).toHaveLength(0);
    expect(state().lastResult).toBe('nothing-new');
    expect(await alerted()).toEqual([]);
  });

  it('a posting hidden twice shows once, without a note, after its row is deleted (D6)', async () => {
    notion = { rows: [row('A 0.9', 'In progress')] };
    await runN();
    await runN();
    notion = { rows: [] };
    await runN();
    expect(telegramSent).toHaveLength(2); // B first, A later
    expect(telegramSent[1]).toContain('A 0.9');
    expect(telegramSent[1]).not.toContain('already applied');
    expect(await alerted()).toEqual(['A 0.9', 'B 0.8']);
    expect(await runN()).toEqual({ result: 'nothing-new' });
  });

  it('a posting hidden earlier shows with a note when the status changes', async () => {
    notion = { rows: [row('A 0.9', 'In progress')] };
    await runN();
    notion = { rows: [row('A 0.9', 'Rejected')] };
    await runN();
    expect(telegramSent[1]).toContain('A 0.9');
    expect(telegramSent[1]).toContain('Rejected');
  });

  it('settings empty or half set: no request to Notion, same digest', async () => {
    notion = { rows: [row('A 0.9', 'In progress')] };
    await run();
    expect(notionCalls).toEqual([]);
    expect(telegramSent[0]).toContain('A 0.9');
    expect(telegramSent[0]).not.toContain(FOOTER);
    expect(state().notion).toBeUndefined();
    await runN({ env: { ...NOTION_ENV, NOTION_DATA_SOURCE_ID: '' } });
    expect(notionCalls).toEqual([]);
  });

  it.each(['401', '500', 'body', 'schema', 'page2'])(
    'a failed read (%s): same result, no failure alert, all shown, footer line, copy unchanged, no token',
    async (fail) => {
      notion = { rows: [row('A 0.9', 'In progress')] };
      await runN(); // A hidden, B shown, copy stored
      const copy = (await db.query('SELECT * FROM applied_rows')).rows;
      expect(copy).toHaveLength(1);
      telegramSent = [];
      boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8', 'C 0.7'];
      notion = { fail };
      expect(await runN()).toEqual({ result: 'ok' });
      expect(telegramSent).toHaveLength(1);
      expect(telegramSent[0]).toContain('A 0.9'); // not hidden after a failed read
      expect(telegramSent[0]).toContain('C 0.7');
      expect(telegramSent[0]).toContain(FOOTER);
      expect(telegramSent[0]).not.toContain('already applied');
      expect(state().notion.result).toBe('failed');
      expect(state().lastFailureAlertAt).toBeUndefined();
      expect(errors.some((e) => e.startsWith('Notion read failed ('))).toBe(
        true,
      );
      expect((await db.query('SELECT * FROM applied_rows')).rows).toEqual(copy);
      expect(readFileSync(join(dir, 'state.json'), 'utf8')).not.toContain(
        'secret_abc',
      );
      expect(errors.join() + telegramSent.join() + html()).not.toContain(
        'secret_abc',
      );
    },
  );

  it('a timed-out read (fake timers) fails after 60 s and the run goes on', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      notion = { fail: 'hang' };
      const p = runN();
      await vi.waitFor(() => expect(notionCalls).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(await p).toEqual({ result: 'ok' });
      expect(state().notion.reason).toBe('timeout');
      expect(telegramSent[0]).toContain(FOOTER);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a failed read whose state write fails still gets the footer line (D11)', async () => {
    blockStateWrite = true;
    try {
      notion = { fail: '500' };
      expect(await runN()).toEqual({ result: 'ok' });
      expect(telegramSent[0]).toContain(FOOTER);
    } finally {
      blockStateWrite = false;
      chmodSync(dir, 0o700);
    }
  });

  it('a failed read and no candidate: no digest', async () => {
    boards.acme = ['Base 0.1'];
    notion = { fail: '500' };
    expect(await runN()).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toHaveLength(0);
  });

  it('the footer order is health, Notion, discovery (T501 wiring)', async () => {
    await fakeClock();
    failBoards.add('beta');
    await twoErrors('Beta');
    later(25);
    boards.acme = ['Base 0.1', 'A 0.9'];
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({
        ...state(),
        discovery: { day: '2026-12-18', addedUnshown: 2, sources: {} },
      }),
    );
    notion = { fail: '500' };
    vi.setSystemTime(now);
    await runN();
    vi.useRealTimers();
    const t = telegramSent.at(-1)!;
    expect(t).toContain('health: 1 problem. Beta:');
    expect(t.indexOf('health:')).toBeLessThan(t.indexOf(FOOTER));
    expect(t.indexOf(FOOTER)).toBeLessThan(t.indexOf('2 companies added'));
  });

  it('a failing store does not fail the run; the digest has no filter and the footer line', async () => {
    notion = { rows: [row('A 0.9', 'In progress')] };
    expect(
      await runN({
        withTransaction: (tx, fn) =>
          fn({
            query: ((sql: string, ...a: unknown[]) =>
              /applied_rows/.test(sql)
                ? Promise.reject(new Error('store'))
                : (tx.query as (...x: unknown[]) => unknown)(
                    sql,
                    ...a,
                  )) as never,
          }),
      }),
    ).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('A 0.9');
    expect(telegramSent[0]).toContain(FOOTER);
  });

  it('lock held: no request to Notion', async () => {
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({ pid: process.pid, startedAt: now.toISOString() }),
    );
    expect(await runN()).toEqual({ result: 'busy' });
    expect(notionCalls).toEqual([]);
  });
});

// spec 004-hourly-summary: the summary in the scheduled run
describe('hourly summary', () => {
  const at = (h: number, m = 0, d = 21) => new Date(2026, 11, d, h, m);
  const ON = { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' };
  const runS = (env: Record<string, string | undefined> = ON, o = {}) =>
    run({ env, ...o });
  const setState = (patch: object) =>
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ ...state(), ...patch }),
    );
  const NOTION = {
    ...ON,
    NOTION_TOKEN: 'secret_abc',
    NOTION_DATA_SOURCE_ID: '11111111-2222-3333-4444-555566667777',
  };
  let errors: string[];
  beforeEach(() => {
    errors = [];
    vi.spyOn(console, 'error').mockImplementation(
      (m) => void errors.push(String(m)),
    );
    now = at(14);
    setState({ reportWindowEnd: at(13).toISOString() });
  });
  const failCounts = () =>
    ({
      openDb: async () => ({
        query: ((sql: string, ...a: unknown[]) =>
          /first_seen_at > \$1/.test(sql)
            ? Promise.reject(new Error('count boom'))
            : (db.query as (...x: unknown[]) => unknown)(sql, ...a)) as never,
        end: async () => {},
      }),
    }) as Partial<RunDeps>;

  it('no candidate: one Telegram message with the numbers, no macOS call, window moves', async () => {
    boards.acme = ['Base 0.1', 'L1 0.1', 'L2 0.1', 'R1 0.1', 'U1 0.1', 'F 0.9'];
    notion = {
      rows: [
        {
          company: 'Acme',
          role: 'F 0.9',
          status: 'In progress',
          on: '2026-12-10',
        },
      ],
    };
    expect(await runS(NOTION)).toEqual({ result: 'nothing-new' });
    const unchecked = await countUnchecked(db, now);
    expect(telegramSent).toEqual([
      [
        'job-radar 14:00: nothing new since 13:00',
        'companies: 2 ok, 0 failed',
        'new postings: 5 (location 2, role 1, unclear 1, fit 1)',
        'fit, hidden as applied: 1',
        `not checked by experience: ${unchecked} (${await countUnchecked(db, now, true)} with a fitting title)`,
        'Notion: ok',
        'discovery today: not run yet',
      ].join('\n'),
    ]);
    expect(macSent).toEqual([]);
    expect(state().reportWindowEnd).toBe(now.toISOString());
    expect(state().delivery.telegram.error).toBeNull();
    expect(state().delivery.mac).toBeUndefined();
  });

  // spec 005-experience-fit D4, D21: the count is every posting a check would take, not only the window's
  it('counts the unchecked postings, also title-dropped and older than the window', async () => {
    const before = await countUnchecked(db, now);
    boards.acme = ['Base 0.1', 'A 0.9', 'R1 0.1', 'L1 0.1'];
    await runS();
    expect(telegramSent[0]).toContain(
      `not checked by experience: ${before + 2}`,
    );
    now = at(15);
    telegramSent = [];
    await runS();
    expect(telegramSent[0]).toContain(
      `not checked by experience: ${before + 2}`,
    );
  });

  it('a failing unchecked count: no summary, same run result', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    const openDb = async () => ({
      query: ((sql: string, ...a: unknown[]) =>
        /AS n FROM postings/.test(sql)
          ? Promise.reject(new Error('count boom'))
          : (db.query as (...x: unknown[]) => unknown)(sql, ...a)) as never,
      end: async () => {},
    });
    expect(await runS(ON, { openDb })).toEqual({ result: 'ok' });
    expect(telegramSent[0]).not.toContain('summary since');
    expect(errors).toEqual(['hourly summary failed; the run goes on']);
  });

  it('no footer line in a summary-only message', async () => {
    failBoards.add('beta');
    await run(); // failure counts build up under the old setting
    await run();
    // companies added and not shown yet: the digest footer would show them (scenario 16)
    setState({
      discovery: { day: '2026-12-21', addedUnshown: 2, sources: {} },
    });
    telegramSent = [];
    await runS();
    expect(telegramSent[0]).not.toContain('health:');
    expect(telegramSent[0]).not.toContain('companies added');
    expect(state().discovery.addedUnshown).toBe(2);
    expect(telegramSent[0]).toContain('companies: 1 ok, 1 failed');
  });

  it('manual fetch and the 14:00 run: each posting counts once', async () => {
    const [acme] = loadCompanies(join(dir, 'companies.yaml'));
    boards.acme = ['Base 0.1', 'O 0.9']; // first seen at 13:00: the window starts there, not counted again
    await runFetch(db, acme!, fakeFetch, at(13));
    boards.acme = ['Base 0.1', 'O 0.9', 'P 0.9'];
    await runFetch(db, acme!, fakeFetch, at(13, 30));
    boards.acme = ['Base 0.1', 'O 0.9', 'P 0.9', 'Q 0.8'];
    await runS();
    expect(telegramSent[0]).toContain(
      'new postings: 2 (location 0, role 0, unclear 0, fit 2)',
    );
  });

  it('a failing count query: nothing sent, no failure alert, window stays', async () => {
    expect(await runS(ON, failCounts())).toEqual({ result: 'nothing-new' });
    expect(telegramSent).toEqual([]);
    expect(state().reportWindowEnd).toBe(at(13).toISOString());
    expect(errors).toEqual(['hourly summary failed; the run goes on']);
  });

  it('a failing count query: the digest goes out without the summary, window stays', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    expect(await runS(ON, failCounts())).toEqual({ result: 'ok' });
    expect(telegramSent[0]).toContain('A 0.9');
    expect(telegramSent[0]).not.toContain('summary since');
    expect(state().reportWindowEnd).toBe(at(13).toISOString());
  });

  it('summary-only: a failed Telegram send adds no alert and keeps the window', async () => {
    telegramStatus = 500;
    expect(await runS()).toEqual({ result: 'nothing-new' });
    expect(state().reportWindowEnd).toBe(at(13).toISOString());
    expect(state().delivery.telegram.error).toContain('500');
    expect(state().lastFailureAlertAt).toBeUndefined();
    expect(macSent).toEqual([]);
  });

  it('a failed 23:00 send, then 08:00 reports since 22:00 with the whole night', async () => {
    setState({ reportWindowEnd: at(22, 0, 20).toISOString() });
    now = at(23, 0, 20);
    boards.acme = ['Base 0.1', 'N1 0.9'];
    const fit = 'new postings: 1 (location 0, role 0, unclear 0, fit 1)';
    // hidden by a Notion row, so the run has no candidate and stays summary-only
    notion = {
      rows: [
        {
          company: 'Acme',
          role: 'N1 0.9',
          status: 'In progress',
          on: '2026-12-10',
        },
      ],
    };
    telegramStatus = 500;
    await runS(NOTION);
    expect(state().reportWindowEnd).toBe(at(22, 0, 20).toISOString());
    telegramStatus = 200;
    telegramSent = [];
    now = at(8, 0);
    await runS(NOTION);
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('nothing new since 2026-12-20 22:00');
    expect(telegramSent[0]).toContain(fit);
  });

  it('with a digest: one message with the tail; mac text and list file are as without the summary', async () => {
    boards.acme = ['Base 0.1', 'A 0.9', 'L1 0.1'];
    expect(await runS()).toEqual({ result: 'ok' });
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('summary since 13:00');
    expect(telegramSent[0]).toContain(
      'new postings: 2 (location 1, role 0, unclear 0, fit 1)',
    );
    expect(macSent[0]).not.toContain('summary');
    expect(state().reportWindowEnd).toBe(now.toISOString());
  });

  it('digest: Telegram fails, mac works: postings alerted, window stays', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    telegramStatus = 500;
    expect(await runS()).toEqual({ result: 'ok' });
    expect(await alerted()).toEqual(['A 0.9']);
    expect(state().reportWindowEnd).toBe(at(13).toISOString());
  });

  it('a candidate first seen before the window is a line, not a count', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    now = at(11);
    await run(); // alerted before the window under the old setting; reset to simulate a re-listed posting
    now = at(14);
    await db.query(
      "UPDATE postings SET alerted_at = NULL WHERE title = 'A 0.9'",
    );
    telegramSent = [];
    await runS();
    expect(telegramSent[0]).toContain('A 0.9');
    expect(telegramSent[0]).toContain(
      'new postings: 0 (location 0, role 0, unclear 0, fit 0)',
    );
  });

  it('no stored window: the last hour', async () => {
    const st = state();
    delete st.reportWindowEnd;
    writeFileSync(join(dir, 'state.json'), JSON.stringify(st));
    await runS();
    expect(telegramSent[0]).toContain('nothing new since 13:00');
  });

  it.each(['0', 'false', 'OFF'])(
    'HOURLY_SUMMARY=%s: nothing sent, window stays',
    async (v) => {
      await runS({ ...ON, HOURLY_SUMMARY: v });
      expect(telegramSent).toEqual([]);
      expect(state().reportWindowEnd).toBe(at(13).toISOString());
    },
  );

  it.each([undefined, '', '1'])('HOURLY_SUMMARY=%s: summary on', async (v) => {
    await runS({ ...ON, HOURLY_SUMMARY: v });
    expect(telegramSent).toHaveLength(1);
  });

  it('Telegram off: nothing is sent anywhere', async () => {
    await runS({ TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' });
    expect(telegramSent).toEqual([]);
    expect(macSent).toEqual([]);
    expect(state().reportWindowEnd).toBe(at(13).toISOString());
  });

  it('a summary-only text holds no company, title, link or token', async () => {
    boards.acme = ['Base 0.1', 'Lsecret 0.1'];
    failBoards.add('beta');
    await runS();
    const t = telegramSent[0]!;
    for (const w of ['Acme', 'Beta', 'Lsecret', 'HTTP', 'http', BOT])
      expect(t).not.toContain(w);
  });
});

// spec 004-hourly-summary D10, FR-011, FR-014: a failed run that sends no full alert still tells Telegram
describe('hourly failure text', () => {
  const at = (h: number, m = 0) => new Date(2026, 11, 21, h, m);
  const ON = { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' };
  const openDb = async () => {
    throw new Error('connect ECONNREFUSED');
  };
  const failAt = (h: number, env: Record<string, string> = ON) => {
    now = at(h);
    return run({ env, openDb });
  };

  beforeEach(() => {
    now = at(10);
    const st = state();
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ ...st, reportWindowEnd: at(9).toISOString() }),
    );
  });

  it('10:00 full alert to both; 11:00 to 15:00 Telegram text only; 16:00 full alert again', async () => {
    await failAt(10);
    expect(telegramSent).toHaveLength(1);
    expect(macSent).toHaveLength(1);
    const text = telegramSent[0];
    for (const h of [11, 12, 13, 14, 15]) {
      await failAt(h);
      expect(state().lastFailureAlertAt).toBe(at(10).toISOString());
      expect(state().delivery.telegram.at).toBe(at(h).toISOString());
    }
    expect(macSent).toHaveLength(1);
    expect(telegramSent).toHaveLength(6);
    expect(telegramSent[1]).toContain('pnpm run db:up'); // the fixed text of its kind
    expect(telegramSent[1]).not.toContain('ECONNREFUSED');
    expect(telegramSent[1]).not.toBe(text); // carries its own time
    await failAt(16);
    expect(macSent).toHaveLength(2);
    expect(telegramSent).toHaveLength(7);
    expect(state().lastFailureAlertAt).toBe(at(16).toISOString());
  });

  it('a failure text leaves the mac entry and the report window alone', async () => {
    await failAt(10);
    const mac = state().delivery.mac;
    await failAt(11);
    expect(state().delivery.mac).toEqual(mac);
    expect(state().reportWindowEnd).toBe(at(9).toISOString());
    expect(state().lastResult).toBe('failed');
  });

  it('the first summary after recovery starts at the last report with numbers', async () => {
    await failAt(10);
    await failAt(11);
    telegramSent = [];
    now = at(12);
    await run({ env: ON });
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('nothing new since 09:00');
  });

  it('a failed Telegram send is dropped: nothing else changes (story 3 scenario 4)', async () => {
    await failAt(10);
    telegramStatus = 500;
    expect(await failAt(11)).toEqual({ result: 'failed', kind: 'database' });
    expect(state().lastFailureAlertAt).toBe(at(10).toISOString());
    expect(state().delivery.telegram.error).toContain('500');
    expect(macSent).toHaveLength(1);
    expect(state().reportWindowEnd).toBe(at(9).toISOString());
  });

  it('a run on the lock sends and writes nothing', async () => {
    await failAt(10);
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({
        pid: 99999,
        startedAt: new Date(at(11).getTime() - 10 * 60_000).toISOString(),
      }),
    );
    const before = readFileSync(join(dir, 'state.json'), 'utf8');
    telegramSent = [];
    now = at(11);
    expect(await run({ env: ON })).toEqual({ result: 'busy' });
    expect(telegramSent).toEqual([]);
    expect(readFileSync(join(dir, 'state.json'), 'utf8')).toBe(before);
  });

  it('a stuck run follows the same rule', async () => {
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({
        pid: 99999,
        startedAt: new Date(at(10).getTime() - 3 * H).toISOString(),
      }),
    );
    now = at(10);
    await run({ env: ON });
    now = at(11);
    await run({ env: ON });
    expect(telegramSent).toHaveLength(2);
    expect(macSent).toHaveLength(1);
  });

  it.each(['0', 'off'])('HOURLY_SUMMARY=%s: no failure text', async (v) => {
    await failAt(10, { ...ON, HOURLY_SUMMARY: v });
    await failAt(11, { ...ON, HOURLY_SUMMARY: v });
    expect(telegramSent).toHaveLength(1);
  });

  it('Telegram off: no failure text, the mac rule is unchanged', async () => {
    const env = { TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' };
    await failAt(10, env);
    await failAt(11, env);
    expect(telegramSent).toEqual([]);
    expect(macSent).toHaveLength(1);
  });
});

// spec 006-auto-check: the step in the scheduled run
describe('automatic check in the scheduled run', () => {
  const ON = { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' };
  const runA = (o: Partial<RunDeps> = {}) => run({ env: ON, ...o });
  const turnOn = () => {
    writeSwitch(dir, { claudeDir: '/opt/claude/bin' });
    writeCount(dir, {
      day: localDay(now),
      calls: 0,
      failedToday: [],
      failuresInARow: 0,
      lastFailureAt: null,
      last: null,
    });
  };
  const report = () => telegramSent.at(-1)!;
  // a posting that already fits: the digest has something to send without a call
  const stored = async () => {
    boards.beta = ['Base 0.1', 'R Old 0.5'];
    await run();
    await setFits('R Old 0.5');
    asked = [];
  };

  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    writeFileSync(
      join(dir, 'rubric.md'),
      '## Must have\n## Deal-breakers\n## Nice to have\n',
    );
    writeFileSync(join(dir, 'f.md'), '### React\n5 years\n');
    await markFirstCheck(db, now);
    const input = loadCheckInput(
      join(dir, 'rubric.md'),
      join(dir, 'profile.yaml'),
    );
    await saveEval(db, {
      at: now.toISOString(),
      version: CHECK_VERSION,
      fingerprint: fingerprint(input.rubric, input.facts),
      passed: true,
      labels: 30,
      fits: 11,
      nos: 19,
      oldest: now.toISOString(),
      newest: now.toISOString(),
      agreed: 25,
      fitsRejected: 1,
      unsure: 3,
      titleRuleAgreed: 17,
    });
    turnOn();
  });

  // S1.1, D1
  it('sends a posting that fits, with its reason, in the run that stored it', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    expect(await runA()).toEqual({ result: 'ok' });
    expect(asked).toContain('A 0.9');
    expect(report()).toContain('A 0.9');
    expect(report()).toContain('fits: why A 0.9');
    expect(report()).toMatch(
      /\nnot checked by experience: .*\nautomatic check: ok, \d+ of 30 calls today\nwaiting for your answer: 0\n/,
    );
  });

  // S1.3, D9
  it('counts an unsure answer and an unclear location as waiting for the owner', async () => {
    boards.acme = ['Base 0.1', 'A 0.9', 'U 0.8'];
    answers = { '*': 'does not fit', 'A 0.9': 'unsure', 'U 0.8': 'fits' };
    expect(await runA()).toEqual({ result: 'nothing-new' });
    expect(report()).toContain('waiting for your answer: 2');
    expect(await alerted()).toEqual([]);
    expect((await listOpenQuestions(db, now)).map((q) => q.title)).toEqual(
      expect.arrayContaining(['A 0.9', 'U 0.8']),
    );
  });

  // S2.1, D4
  it('without the switch makes no call, and the message is the old one', async () => {
    deleteSwitch(dir);
    boards.acme = ['Base 0.1', 'A 0.9'];
    const before = readCount(dir);
    expect(await runA()).toEqual({ result: 'nothing-new' });
    expect(asked).toEqual([]);
    expect(report()).not.toMatch(/automatic check|waiting for your answer/);
    expect(readCount(dir)).toEqual(before);
    expect(existsSync(join(dir, 'check', 'run.lock'))).toBe(false);
  });

  // D9
  it('gives the old summary when the switch is off at the time of the summary', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    during = () => deleteSwitch(dir);
    expect(await runA()).toEqual({ result: 'ok' });
    expect(asked).toHaveLength(1);
    expect(report()).not.toMatch(/automatic check|waiting for your answer/);
  });

  // S3.1, D7, FR-005
  it('sends the report with the normal result and no failure alert when calls fail', async () => {
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8', 'C 0.7'];
    answers = { '*': 'failed' };
    expect(await runA()).toEqual({ result: 'nothing-new' });
    expect(asked).toHaveLength(2);
    expect(telegramSent).toHaveLength(1);
    expect(report()).toMatch(
      /automatic check: stopped after failed calls, next try after \d\d:\d\d, 2 of 30 calls today/,
    );
    expect(macSent).toEqual([]);
    expect(state().lastResult).toBe('nothing-new');
    expect(state().lastFailureAlertAt).toBeUndefined();
  });

  // S3.3
  it('drops the failure text from the report and the state when a call works again', async () => {
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8', 'C 0.7'];
    answers = { '*': 'failed' };
    await runA();
    answers = {};
    later(6);
    await runA();
    expect(report()).toContain('automatic check: ok, ');
    expect(report()).not.toMatch(/automatic check:.*failed/);
    expect(readCount(dir)!.last!.state).not.toMatch(/failed/);
  });

  // S3.6, D7
  it('goes on to the digest when a query of the check fails', async () => {
    await stored();
    let broken = 0;
    const openDb: RunDeps['openDb'] = async () => ({
      query: ((sql: string, ...a: unknown[]) =>
        /check_record/.test(sql) && !broken++
          ? Promise.reject(new Error('check boom'))
          : (db.query as (...x: unknown[]) => unknown)(sql, ...a)) as never,
      end: async () => {},
    });
    expect(await runA({ openDb })).toEqual({ result: 'ok' });
    expect(report()).toContain('R Old 0.5');
    expect(report()).toContain('automatic check: failed in this run');
  });

  // S3.8
  it('says that the count file is missing, and sends the digest', async () => {
    await stored();
    rmSync(join(dir, 'check', 'auto-state.json'));
    expect(await runA()).toEqual({ result: 'ok' });
    expect(asked).toEqual([]);
    expect(report()).toContain('R Old 0.5');
    expect(report()).toContain(
      'automatic check: blocked, run radar check auto on again',
    );
  });

  // S4.1, D8
  it('says that a manual check is open, and sends the digest', async () => {
    await stored();
    boards.acme = ['Base 0.1', 'A 0.9'];
    writeFileSync(
      join(dir, 'check', 'run.lock'),
      JSON.stringify({ pid: 1, startedAt: now.toISOString() }),
    );
    expect(await runA()).toEqual({ result: 'ok' });
    expect(asked).toEqual([]);
    expect(report()).toContain('R Old 0.5');
    expect(report()).toContain(
      'automatic check: waits, a manual check is open',
    );
  });

  // D12
  it('checks 30 waiting postings over several runs and sends each once', async () => {
    const titles = Array.from({ length: 30 }, (_, i) => `P${i + 10} 0.5`);
    boards.acme = ['Base 0.1', ...titles];
    boards.beta = [];
    takes = 60_000;
    const perRun: number[] = [];
    for (let h = 0; h < 4; h++) {
      later(h);
      const before = asked.length;
      await run();
      perRun.push(asked.length - before);
    }
    expect(perRun).toEqual([11, 11, 8, 0]);
    const sent = telegramSent.join('\n');
    for (const t of titles) expect(sent.split(` ${t} `), t).toHaveLength(2);
  });

  // SC-006
  it('makes at most 6 calls in 24 hours of failures, and sends only the reports', async () => {
    boards.acme = [
      'Base 0.1',
      ...Array.from({ length: 10 }, (_, i) => `P${i} 0.5`),
    ];
    answers = { '*': 'failed' };
    for (let h = 0; h < 24; h++) {
      later(h);
      await runA();
    }
    expect(asked.length).toBeGreaterThan(2);
    expect(asked.length).toBeLessThanOrEqual(6);
    expect(telegramSent).toHaveLength(24);
    expect(macSent).toEqual([]);
  });

  // D1
  it('checks after the scoring and before the Notion read', async () => {
    const events: string[] = [];
    const score = vi.mocked(matchAll).getMockImplementation()!;
    vi.mocked(matchAll).mockImplementation((d, p) => {
      events.push('score');
      return score(d, p);
    });
    during = () => events.push('check');
    boards = { acme: ['Base 0.1', 'A 0.9'], beta: [] };
    await runA({
      env: {
        ...ON,
        NOTION_TOKEN: 'secret_abc',
        NOTION_DATA_SOURCE_ID: '11111111-2222-3333-4444-555566667777',
      },
      fetch: ((url: string, init?: { body?: string }) => {
        if (url.startsWith('https://api.notion.com/')) events.push('notion');
        return fakeFetch(url, init);
      }) as typeof fetch,
    });
    expect(events.filter((e, i) => e !== events[i - 1])).toEqual([
      'score',
      'check',
      'notion',
    ]);
  });

  // D6
  it('counts the 30 minutes from the start of the run, not of the check', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    const start = now;
    await runA({
      fetch: ((url: string, init?: { body?: string }) => {
        if (!url.startsWith('https://api.telegram.org/'))
          now = new Date(start.getTime() + 31 * 60_000);
        return fakeFetch(url, init);
      }) as typeof fetch,
    });
    expect(asked).toEqual([]);
    expect(telegramSent).toHaveLength(1);
    expect(report()).toContain('automatic check: ok, 0 of 30 calls today');
  });

  // D9, spec 004 FR-001
  it('sends the digest without the summary when the open questions cannot be read', async () => {
    await stored();
    const openDb: RunDeps['openDb'] = async () => ({
      query: ((sql: string, ...a: unknown[]) =>
        /"locationDoubt"/.test(sql)
          ? Promise.reject(new Error('questions boom'))
          : (db.query as (...x: unknown[]) => unknown)(sql, ...a)) as never,
      end: async () => {},
    });
    expect(await runA({ openDb })).toEqual({ result: 'ok' });
    expect(report()).toContain('R Old 0.5');
    expect(report()).not.toContain('summary since');
    expect(console.error).toHaveBeenCalledWith(
      'hourly summary failed; the run goes on',
    );
  });

  // FR-004
  it('saves each verdict in the transaction of the run', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    const verdicts = async () =>
      (
        await db.query(
          'SELECT count(*)::int AS n FROM postings WHERE experience_verdict IS NOT NULL',
        )
      ).rows[0].n as number;
    let saved = 0;
    await runA({
      withTransaction: async (tx, fn) => {
        const before = await verdicts();
        const value = await fn(tx);
        saved += (await verdicts()) - before;
        return value;
      },
    });
    expect(asked.length).toBeGreaterThan(0);
    expect(saved).toBe(asked.length);
  });

  // D1: what `radar fetch` does (the lock, then one fetch per company) does not reach the check
  it('makes no call in a manual fetch', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    const before = readCount(dir);
    expect(await guardManualFetch(dir, now, () => true)).toEqual({
      proceed: true,
    });
    for (const c of loadCompanies(join(dir, 'companies.yaml')))
      await runFetch(db, c, fakeFetch, now);
    expect(asked).toEqual([]);
    expect(readCount(dir)).toEqual(before);
  });
});

// spec 007-radar-health user story 1: the health line in the scheduled run
describe('health line in the scheduled run', () => {
  const ON = { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' };
  const OFF = { ...ON, HOURLY_SUMMARY: '0' };
  const runH = (o: Partial<RunDeps> = {}) => onFakeClock({ env: ON, ...o });
  const lines = () => telegramSent.at(-1)!.split('\n');
  const healthLines = () => telegramSent.filter((t) => t.includes('health:'));
  let errors: string[];

  beforeEach(async () => {
    errors = [];
    vi.spyOn(console, 'error').mockImplementation(
      (m) => void errors.push(String(m)),
    );
    failBoards.add('beta');
    await fakeClock();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('S1.1: 25 hours and 3 errors: the line is the second line', async () => {
    await twoErrors('Beta');
    later(25);
    expect(await runH()).toEqual({ result: 'nothing-new' });
    expect(lines()[1]).toBe(
      `health: 1 problem. ${failingEntry('Beta', 3)} More: radar health`,
    );
    expect(lines()[2]).toBe('companies: 1 ok, 1 failed');
    expect(state().health).toEqual({
      lastShownAt: now.toISOString(),
      firstShown: { [`${await companyId('Beta')}:failing`]: now.toISOString() },
    });
  });

  it('S1.2: from 5 open postings to 0 for 24 hours: the line names a silent company', async () => {
    failBoards.delete('beta');
    boards.beta = [1, 2, 3, 4, 5].map((n) => `Job${n} 0.1`);
    later(1);
    await runH();
    boards.beta = [];
    later(2);
    await runH();
    expect(healthLines()).toEqual([]);
    later(26);
    expect(await runH()).toEqual({ result: 'nothing-new' });
    expect(lines()[1]).toBe(
      `health: 1 problem. Beta: 0 open postings since ${stamp(new Date(T0.getTime() + 2 * H))}, 5 before. More: radar health`,
    );
  });

  it.each([
    ['2 errors', 1, 25],
    ['a good load 23 hours ago', 2, 23],
  ])('S1.1: %s: no line', async (_name, rows, hours) => {
    for (let i = 1; i <= rows; i++) await load('Beta', i / 10, 'error');
    later(hours);
    await runH();
    expect(lines()[1]).toBe('companies: 1 ok, 1 failed');
  });

  // the first run after the feature ships has no line state
  it('one line shows all problems and starts the 7 days of each', async () => {
    failBoards.add('acme');
    boards.gamma = ['Base 0.1'];
    writeFileSync(
      join(dir, 'companies.yaml'),
      '- {name: Acme, ats: lever, board: acme}\n- {name: Beta, ats: lever, board: beta}\n- {name: Gamma, ats: lever, board: gamma}\n',
    );
    await twoErrors('Acme');
    await twoErrors('Beta');
    later(25);
    await runH();
    expect(lines()[1]).toBe(
      `health: 2 problems. ${failingEntry('Acme', 3)} ${failingEntry('Beta', 3)} More: radar health`,
    );
    expect(Object.keys(state().health.firstShown)).toHaveLength(2);
  });

  it.each([
    [72, 3],
    [240, 7],
  ])(
    'SC-001: %i hourly runs of one lasting problem give %i lines',
    async (runs, expected) => {
      await twoErrors('Beta');
      for (let i = 0; i < runs; i++) {
        later(25 + i);
        await runH();
      }
      expect(telegramSent).toHaveLength(runs);
      expect(healthLines()).toHaveLength(expected);
    },
    60_000,
  );

  it('SC-002: no problem, and only expired ones, give the old message', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    failBoards.clear();
    await onFakeClock();
    const [header, posting, ...rest] = telegramSent[0]!.split('\n');
    expect(header).toBe('job-radar: 1 new posting');
    expect(posting).toContain('A 0.9');
    expect(rest).toEqual([]);

    failBoards.add('beta');
    await twoErrors('Beta');
    later(200);
    const old = new Date(now.getTime() - 7 * 24 * H).toISOString();
    const health = {
      lastShownAt: old,
      firstShown: { [`${await companyId('Beta')}:failing`]: old },
    };
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ ...state(), health }),
    );
    boards.acme = ['Base 0.1', 'A 0.9', 'B 0.8'];
    telegramSent = [];
    await onFakeClock();
    expect(lines()).toHaveLength(2);
    expect(telegramSent[0]).not.toContain('Beta');
    expect(state().health).toEqual(health); // expired stays while it lasts
  });

  it.each([
    ['a digest', ['Base 0.1', 'A 0.9']],
    ['a summary-only message', ['Base 0.1']],
  ])(
    'S1.6, D6: after a failed send of %s the next message has the line',
    async (_name, titles) => {
      boards.acme = titles;
      await twoErrors('Beta');
      later(25);
      telegramStatus = 500;
      await runH();
      expect(healthLines()).toHaveLength(1); // the refused try
      expect(state().health).toEqual({ firstShown: {} });

      telegramStatus = 200;
      telegramSent = [];
      later(26);
      await runH();
      expect(healthLines()).toHaveLength(1);
      expect(state().health.lastShownAt).toBe(now.toISOString());
    },
  );

  it('a store that fails after the send: the next run sends the line again', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    await twoErrors('Beta');
    later(25);
    let calls = 0;
    const withTransaction: RunDeps['withTransaction'] = async (tx, fn) => {
      if (++calls > 3) throw new Error('write failed'); // markAlerted
      return fn(tx);
    };
    expect(await runH({ withTransaction })).toEqual({
      result: 'failed',
      kind: 'database',
    });
    expect(healthLines()).toHaveLength(1);
    expect(state().health).toEqual({ firstShown: {} }); // not touched
    telegramSent = [];
    later(26);
    await runH();
    expect(healthLines()).toHaveLength(1);
  });

  it('S1.7: a removed company ends without a message; added again it shows at once', async () => {
    await twoErrors('Beta');
    later(25);
    await runH();
    const both = readFileSync(join(dir, 'companies.yaml'), 'utf8');
    writeFileSync(
      join(dir, 'companies.yaml'),
      '- {name: Acme, ats: lever, board: acme}\n',
    );
    telegramSent = [];
    later(26);
    await runH();
    expect(telegramSent[0]).not.toContain('Beta');
    expect(healthLines()).toEqual([]);
    expect(state().health.firstShown).toEqual({});

    writeFileSync(join(dir, 'companies.yaml'), both);
    later(27);
    await runH();
    expect(healthLines()).toHaveLength(1);
    expect(Object.values(state().health.firstShown)).toEqual([
      now.toISOString(),
    ]);
  });

  it('S1.8: in a digest the line is the first footer line, also in the list file', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    await twoErrors('Beta');
    later(25);
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({
        ...state(),
        discovery: { day: '2026-12-19', addedUnshown: 2, sources: {} },
      }),
    );
    await onFakeClock();
    const line = `health: 1 problem. ${failingEntry('Beta', 3)} More: radar health`;
    expect(lines().slice(2)).toEqual([line, '2 companies added']);
    expect(listFiles()[0]).toContain(
      `<p>${line}</p>\n<p>2 companies added</p>`,
    );
    expect(telegramSent[0]).not.toContain('Failing');
    expect(macSent[0]).not.toContain('health');
    expect(state().health.lastShownAt).toBe(now.toISOString());
  });

  it('D7: with HOURLY_SUMMARY off and nothing new the line waits for the next digest', async () => {
    await twoErrors('Beta');
    later(25);
    await onFakeClock({ env: OFF });
    expect(telegramSent).toEqual([]);
    expect(state().health).toEqual({ firstShown: {} });

    boards.acme = ['Base 0.1', 'A 0.9'];
    later(26);
    await onFakeClock({ env: OFF });
    expect(healthLines()).toHaveLength(1);
    expect(Object.values(state().health.firstShown)).toEqual([
      now.toISOString(),
    ]);
  });

  it('D7: without Telegram each list file has the line and the 7 days do not start', async () => {
    const env = { TELEGRAM_BOT_TOKEN: '', TELEGRAM_CHAT_ID: '' };
    await twoErrors('Beta');
    // shown 1 hour before: with Telegram on, the line would not be due
    const shown = new Date(T0.getTime() + 24 * H).toISOString();
    const health = {
      lastShownAt: shown,
      firstShown: { [`${await companyId('Beta')}:failing`]: shown },
    };
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ ...state(), health }),
    );
    for (const [h, titles] of [
      [25, ['Base 0.1', 'A 0.9']],
      [26, ['Base 0.1', 'A 0.9', 'B 0.8']],
    ] as const) {
      boards.acme = [...titles];
      later(h);
      await onFakeClock({ env });
    }
    expect(listFiles()).toHaveLength(2);
    for (const file of listFiles())
      expect(file).toContain('health: 1 problem.');
    expect(state().health).toEqual(health);
  });

  it('D5: the line state holds the start of the run, not the time of the send', async () => {
    await twoErrors('Beta');
    later(25);
    let calls = 0;
    await runH({ now: () => new Date(now.getTime() + calls++ * 60_000) });
    expect(healthLines()).toHaveLength(1);
    expect(calls).toBeGreaterThan(1);
    expect(state().health.lastShownAt).toBe(now.toISOString());
  });

  it('S1.12: all companies fail: no line; then only one fails and the line names only it', async () => {
    failBoards.add('acme');
    await twoErrors('Acme');
    await twoErrors('Beta');
    later(25);
    expect(await runH()).toEqual({
      result: 'failed',
      kind: 'all-fetches-failed',
    });
    expect(healthLines()).toEqual([]);
    expect(state().health).toEqual({ firstShown: {} }); // not touched

    failBoards.delete('beta');
    telegramSent = [];
    later(26);
    await runH();
    expect(lines()[1]).toBe(
      `health: 1 problem. ${failingEntry('Acme', 4)} More: radar health`,
    );
  });

  it.each([
    ['with', ['Base 0.1', 'A 0.9'], 'ok'],
    ['without', ['Base 0.1'], 'nothing-new'],
  ])(
    'D15: a health query that throws, %s a digest: no line, state kept, same result',
    async (_name, titles, result) => {
      boards.acme = titles;
      await twoErrors('Beta');
      later(25);
      const health = { firstShown: { '999:silent': T0.toISOString() } };
      writeFileSync(
        join(dir, 'state.json'),
        JSON.stringify({ ...state(), health }),
      );
      const openDb = async () => ({
        query: ((sql: string, ...a: unknown[]) =>
          /WITH loads AS/.test(sql)
            ? Promise.reject(new Error('health boom'))
            : (db.query as (...x: unknown[]) => unknown)(sql, ...a)) as never,
        end: async () => {},
      });
      expect(await runH({ openDb })).toEqual({ result });
      expect(telegramSent).toHaveLength(1);
      expect(healthLines()).toEqual([]);
      expect(state().health).toEqual(health);
      expect(errors).toEqual(['health step failed; the run goes on']);
    },
  );

  it('D16: no error text in Telegram, list file or state, and no name in the line state', async () => {
    boards.acme = ['Base 0.1', 'A 0.9'];
    await twoErrors('Beta');
    later(25);
    await runH();
    const { rows } = await db.query(
      'SELECT error FROM fetch_runs WHERE error IS NOT NULL',
    );
    const out = [
      ...telegramSent,
      ...listFiles(),
      readFileSync(join(dir, 'state.json'), 'utf8'),
    ].join('\n');
    expect(rows.length).toBeGreaterThanOrEqual(3);
    for (const { error } of rows) expect(out).not.toContain(error);
    expect(out).not.toContain('secret-detail');
    expect(JSON.stringify(state().health)).not.toContain('Beta');
  });
});
