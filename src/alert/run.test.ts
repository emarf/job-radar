import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCompanies } from '../collect/companies.ts';
import { runFetch } from '../collect/fetch.ts';
import { connect } from '../db.ts';
import { matchAll } from '../match/match.ts';
import { guardManualFetch, runScheduled, type RunDeps } from './run.ts';

vi.mock('../enrich/embed.ts', () => ({ embedPending: vi.fn(async () => 0) }));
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

const lever = (titles: string[]) =>
  titles.map((t) => ({
    id: t,
    text: t,
    categories: { location: 'Remote' },
    hostedUrl: `https://jobs.example/${encodeURIComponent(t)}`,
    createdAt: 0,
    description: `<p>${t}</p>`,
    descriptionPlain: t,
    lists: [],
  }));

const fakeFetch = (async (url: string, init?: { body?: string }) => {
  if (url.startsWith('https://api.telegram.org/')) {
    telegramSent.push(JSON.parse(init!.body!).text);
    return { status: telegramStatus, json: async () => ({ ok: true }) };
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
  env: { TELEGRAM_BOT_TOKEN: BOT, TELEGRAM_CHAT_ID: '42' },
  companiesPath: join(dir, 'companies.yaml'),
  profilePath: join(dir, 'profile.yaml'),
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
const later = (h: number) => (now = new Date(T0.getTime() + h * H));

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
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
      "UPDATE postings SET role_reason = NULL, location_verdict = CASE WHEN title LIKE 'U%' THEN 'unclear' ELSE 'ok' END WHERE true",
    );
    await d.query(
      `INSERT INTO matches (posting_id, profile_version, score, top_fact_ids)
       SELECT id, 'v1', substring(title from '[0-9.]+$')::float8, '{}' FROM postings WHERE closed_at IS NULL
       ON CONFLICT (posting_id, profile_version) DO NOTHING`,
    );
    return 0;
  });
  await run(); // first fetch stores the baseline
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

  it('footer after 3 failures of one company; no alert; no digest without news', async () => {
    failBoards.add('beta');
    await run();
    await run();
    expect(telegramSent).toHaveLength(0);
    boards.acme = ['Base 0.1', 'A 0.9'];
    await run(); // third failure
    expect(telegramSent).toHaveLength(1);
    expect(telegramSent[0]).toContain('Failing: Beta (3)');
    await run(); // nothing new: the footer alone sends nothing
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
      reason: 'a scheduled run is in progress',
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
