import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, relative } from 'node:path';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { connect } from '../db.ts';
import {
  readCount,
  readSwitch,
  writeCount,
  writeSwitch,
  type AutoCount,
} from './auto-state.ts';
import { turnAutoOn } from './auto-switch.ts';
import { CHECK_VERSION } from './check-input.ts';
import { markFirstCheck, saveEval } from './experience-store.ts';

const RUBRIC = '## Must have\nReact\n## Deal-breakers\n## Nice to have\n';
const NOW = new Date(2026, 11, 28, 10, 0);

let db: pg.Client;
let folder: string;
let bin: string;
let printed: string[];

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  for (const t of ['companies', 'postings', 'check_record'])
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
  folder = mkdtempSync(join(tmpdir(), 'radar-switch-'));
  bin = join(folder, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'claude'), '');
  chmodSync(join(bin, 'claude'), 0o755);
  printed = [];
  await passEval();
  await markFirstCheck(db, NOW);
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
  rmSync(folder, { recursive: true, force: true });
});

const passEval = (o: { passed?: boolean; version?: string } = {}) =>
  saveEval(db, {
    at: NOW.toISOString(),
    version: o.version ?? CHECK_VERSION,
    fingerprint: 'f',
    passed: o.passed ?? true,
    labels: 30,
    fits: 11,
    nos: 19,
    oldest: NOW.toISOString(),
    newest: NOW.toISOString(),
    agreed: 25,
    fitsRejected: 1,
    unsure: 3,
    titleRuleAgreed: 17,
  });

const count = (o: Partial<AutoCount> = {}): AutoCount => ({
  day: '2026-12-28',
  calls: 0,
  failedToday: [],
  failuresInARow: 0,
  lastFailureAt: null,
  last: null,
  ...o,
});

async function waiting(n: number) {
  const { rows } = await db.query(
    "INSERT INTO companies (name, ats, board) VALUES ('Acme', 'lever', 'acme') RETURNING id",
  );
  for (let i = 0; i < n; i++)
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, location, url, content_hash,
         location_verdict, location_reason, baseline, first_seen_at, last_seen_at, description_text)
       VALUES ($1, $2, $2, 'Warsaw', 'https://x/' || $2, 'h', 'ok', 'Warsaw', false, $3, $3, 'Build.')`,
      [rows[0].id, `P${i}`, NOW],
    );
}

// `reply` answers the one question; null is a closed input
const on = (reply: string | null = 'y', path = bin) =>
  turnAutoOn(
    db,
    {
      isTTY: true,
      ask: async (q) => {
        printed.push(q);
        return reply;
      },
      print: (l) => printed.push(l),
    },
    {
      folder,
      now: () => NOW,
      env: { PATH: path },
      rubric: RUBRIC,
      facts: [
        { sourceFile: 'f.md', heading: 'React', text: 'x', kind: 'strength' },
      ],
    },
  );

const untouched = () => {
  expect(readSwitch(folder)).toBeNull();
  expect(readCount(folder)).toBeNull();
};

describe('radar check auto on', () => {
  // S2.2
  it('turns the check on after "y", and makes no call', async () => {
    expect(await on()).toBe(0);
    expect(readSwitch(folder)).toEqual({ claudeDir: bin });
    expect(readCount(folder)).toEqual(count());
    expect(printed.at(-1)).toBe(
      'automatic check is on. The next hourly report shows if the calls work.',
    );
  });

  it.each(['n', null])('changes nothing with the answer %s', async (reply) => {
    expect(await on(reply)).toBe(0);
    untouched();
  });

  // D5 step 2, D12
  it('says what is sent, when, how much and how to stop, before the question', async () => {
    await waiting(3);
    await on('n');
    const before = printed.slice(0, printed.indexOf('Turn it on? [y / n]'));
    const text = before.join('\n');
    expect(text).toContain(RUBRIC);
    expect(text).toContain('1 facts');
    expect(text).toContain('text of each posting');
    expect(text).toContain('every hourly run, with no question');
    expect(text).toContain('at most 30 calls per local day');
    expect(text).toContain('3 postings wait now');
    expect(text).toContain('radar check auto off');
  });

  // S2.4, D10
  it.each([
    ['missing', () => db.query('UPDATE check_record SET eval = NULL')],
    ['failed', () => passEval({ passed: false })],
    ['old', () => passEval({ version: 'old' })],
  ])('stays off with a %s eval', async (_, arrange) => {
    await arrange();
    expect(await on()).toBe(1);
    expect(printed).toEqual([
      'no passed eval for the current instructions and model. Run radar check eval.',
    ]);
    untouched();
  });

  it('stays off before the first manual check', async () => {
    await db.query('UPDATE check_record SET first_check_at = NULL');
    expect(await on()).toBe(1);
    expect(printed).toEqual([
      'no first check yet. Run radar check one time, then turn this on.',
    ]);
    untouched();
  });

  it('stays off when the PATH has no claude that can run', async () => {
    const other = join(folder, 'other');
    mkdirSync(join(other, 'claude'), { recursive: true }); // a folder
    const plain = join(folder, 'plain');
    mkdirSync(plain);
    writeFileSync(join(plain, 'claude'), '', { mode: 0o644 });
    expect(await on('y', [other, plain].join(delimiter))).toBe(1);
    expect(printed).toEqual([
      'claude is not in the PATH. Install Claude Code, or add its folder to the PATH.',
    ]);
    untouched();
  });

  // D5: the folder of the link, not of its target
  it('stores the folder where the PATH found claude', async () => {
    const links = join(folder, 'links');
    mkdirSync(links);
    symlinkSync(join(bin, 'claude'), join(links, 'claude'));
    await on('y', ['/nowhere', links, bin].join(delimiter));
    expect(readSwitch(folder)).toEqual({ claudeDir: links });
  });

  // a relative entry would store a folder that depends on where the command started
  it('skips a PATH entry that is not absolute', async () => {
    const rel = relative(process.cwd(), join(folder, 'rel'));
    mkdirSync(rel);
    writeFileSync(join(rel, 'claude'), '', { mode: 0o755 });
    await on('y', [rel, bin].join(delimiter));
    expect(readSwitch(folder)).toEqual({ claudeDir: bin });
  });

  it('writes the count file before the switch', async () => {
    // the switch cannot be written: the count file is there already
    mkdirSync(join(folder, 'check', 'auto.json'), { recursive: true });
    await expect(on()).rejects.toThrow();
    expect(readCount(folder)).toEqual(count());
  });

  it('writes no switch when the count file cannot be written', async () => {
    mkdirSync(join(folder, 'check', 'auto-state.json'), { recursive: true });
    await expect(on()).rejects.toThrow();
    expect(readSwitch(folder)).toBeNull();
  });

  // D5, D7
  it('keeps the count, clears the failures and the stored state', async () => {
    const last = { state: 'ok, 30 of 30 calls today', at: NOW.toISOString() };
    writeCount(
      folder,
      count({
        calls: 30,
        failedToday: [4],
        failuresInARow: 2,
        lastFailureAt: NOW.toISOString(),
        last,
      }),
    );
    await on();
    expect(readCount(folder)).toEqual(count({ calls: 30 }));
  });

  it.each([
    ['2027-03-01', '2026-12-28'],
    ['2026-12-30', '2026-12-28'],
    ['2026-12-29', '2026-12-29'],
    ['2026-12-01', '2026-12-01'],
  ])('turns the stored day %s into %s', async (stored, day) => {
    writeCount(folder, count({ day: stored, calls: 5 }));
    writeSwitch(folder, { claudeDir: bin });
    await on();
    expect(readCount(folder)).toEqual(count({ day, calls: 5 }));
  });
});
