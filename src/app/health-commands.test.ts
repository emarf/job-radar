import { execFile } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Command } from 'commander';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { planHealthLine } from '../alert/health-line.ts';
import { connect } from '../db.ts';
import { listCompanyHealth, problemsOf } from '../query/health.ts';
import { registerHealthCommands, type HealthDeps } from './health-commands.ts';

// local times: the report prints local time
const NOW = new Date(2026, 11, 31, 15, 20);
const dec = (day: number, h: number, m = 0) => new Date(2026, 11, day, h, m);
const TABLES = ['companies', 'postings', 'fetch_runs', 'discovered_companies'];

let db: pg.Client;
beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  // empty copies: other rows of the test database must not show up
  for (const t of TABLES)
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
});
afterEach(async () => {
  vi.unstubAllGlobals();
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

type Load = {
  added?: number;
  closed?: number;
  error?: string;
  seconds?: number;
};
async function load(id: number, start: Date, o: Load = {}) {
  await db.query(
    `INSERT INTO fetch_runs (company_id, started_at, finished_at, status, new_count, closed_count, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      id,
      start,
      new Date(start.getTime() + (o.seconds ?? 0) * 1000),
      o.error === undefined ? 'ok' : 'error',
      o.added ?? 0,
      o.closed ?? 0,
      o.error ?? null,
    ],
  );
}

type Verdict = { location?: string; role?: string; experience?: boolean };
async function postings(
  id: number,
  count: number,
  tag: string,
  o: Verdict = {},
  seen = dec(30, 12),
) {
  await db.query(
    `INSERT INTO postings (company_id, ats_job_id, title, url, content_hash, location_verdict, role_reason,
       experience_verdict, experience_reason, experience_at, experience_source, first_seen_at, last_seen_at)
     SELECT $1, $2 || n, 't', 'https://example.com/j', 'h', $3, $4, $5, $6, $7, $8, $9, $9
     FROM generate_series(1, $10) n`,
    [
      id,
      tag,
      o.location ?? 'ok',
      o.role ?? null,
      o.experience ? 'no' : null,
      o.experience ? 'r' : null,
      o.experience ? seen : null,
      o.experience ? 'check' : null,
      seen,
      count,
    ],
  );
}

async function dropped(name: string, ended: Date) {
  await db.query(
    `INSERT INTO discovered_companies (name, ats, board, source, post_title, open_postings, ok_postings, state, added_at, ended_at, end_reason)
     VALUES ($1, 'lever', $1, 'hn', 't', 0, 0, 'dropped', $2, $2, 'board gone')`,
    [name, ended],
  );
}

async function health(over: Partial<HealthDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let code = 0;
  const program = new Command().exitOverride();
  registerHealthCommands(program, {
    now: () => NOW,
    // the shared test client: end is a no-op, the outer transaction rolls back
    openDb: async () => Object.assign(db, { end: async () => {} }),
    log: (l) => out.push(l),
    error: (l) => err.push(l),
    setExitCode: (c) => {
      code = c;
    },
    ...over,
  });
  await program.parseAsync(['health'], { from: 'user' });
  return { text: out.join('\n'), out, err, code };
}

// the companies and numbers of the spec example
async function example() {
  const acme = await company('Acme Robotics');
  await load(acme, dec(30, 9, 2), { added: 3 });
  for (let i = 0; i < 30; i++)
    await load(acme, dec(30, 10 + Math.floor(i / 2), (i % 2) * 30), {
      error: 'HTTP 500',
    });
  const blue = await company('Blue Yak');
  await load(blue, dec(28, 10), { added: 40 });
  await load(blue, dec(29, 14, 3), { closed: 40 });
  await load(blue, dec(30, 14, 10));
  const cedar = await company('Cedar Labs');
  await load(cedar, dec(31, 14, 2), { added: 2 });
  await load(cedar, dec(31, 15), { error: 'HTTP 503' });
  const dune = await company('Dune Soft');
  await load(dune, dec(19, 10), { added: 2 });
  await load(dune, dec(20, 11, 1), { closed: 2 });
  await load(await company('Elm Data'), dec(31, 10));
  const fig = await company('Fig Systems');
  await load(fig, dec(31, 10), { added: 1 });
  await postings(fig, 1, 'old', {}, new Date(2026, 10, 25, 12));
  await company('Gull Works', false);
  await dropped('Gull Works', dec(27, 12));
  const hazel = await company('Hazel Cloud');
  await load(hazel, dec(31, 8), { added: 1, seconds: 40 });
  await load(hazel, dec(31, 9), { seconds: 48 });
  await load(hazel, dec(31, 10), { seconds: 2 * 3600 + 11 * 60 });
  const iris = await company('Iris Tech');
  await load(iris, dec(31, 8), { added: 1, seconds: 10 });
  await load(iris, dec(31, 9), { seconds: 21 });
  await load(iris, dec(31, 15, 4), { seconds: 40 });
  const jade = await company('Jade Apps');
  await load(jade, dec(31, 11), { added: 214, seconds: 20 });
  await postings(jade, 120, 'l', { location: 'drop' });
  await postings(jade, 71, 'r', { role: 'manager' });
  await postings(jade, 6, 'x', { experience: true });
  await postings(jade, 4, 'u', { location: 'unclear' });
  await postings(jade, 13, 'f');
  for (const [name, seconds] of [
    ['Kite Works', 15],
    ['Lynx Net', 12],
  ] as const)
    await load(await company(name), dec(31, 11), { added: 1, seconds });
}

const EXAMPLE = `job-radar health, 2026-12-31 15:20
last good load: 2026-12-31 15:04 (16 minutes ago)

PROBLEMS: 2
  Acme Robotics   no good load since 2026-12-30 09:02 (30 errors), last error: HTTP 500
  Blue Yak        0 open postings since 2026-12-29 14:03, 40 before

LAST LOAD FAILED: 1
  Cedar Labs      1 error, last good load 2026-12-31 14:02
NO OPEN POSTINGS: 2
  Dune Soft       since 2026-12-20 11:01
  Elm Data        never had one
NO NEW POSTING FOR 30 DAYS: 1
  Fig Systems     newest first seen 2026-11-25
DROPPED AUTOMATICALLY IN THE LAST 30 DAYS: 1
  Gull Works      2026-12-27, board gone

FILTERS: postings first seen in the last 7 days and open now
  new 214 = location 120 + role 71 + experience 6 + unclear 4 + fit 13
  These are the verdicts of today, not those of the day when each posting came.

LOAD TIMES: good loads of the last 7 days, 5 slowest companies
  Hazel Cloud     median 48 s, longest 2 h 11 min
  Iris Tech       median 21 s, longest 40 s
  Jade Apps       median 20 s, longest 20 s
  Kite Works      median 15 s, longest 15 s
  Lynx Net        median 12 s, longest 12 s
  A time can include sleep of the computer. The radar cannot tell sleep from a slow load.

See also: radar schedule status`;

// each row version of the temp tables: an insert, update or delete changes the list
async function rowVersions() {
  const all = [];
  for (const t of TABLES)
    all.push(
      (await db.query(`SELECT ctid::text, xmin::text FROM ${t} ORDER BY ctid`))
        .rows,
    );
  return all;
}

describe('radar health', () => {
  it('prints the report of the spec example (S2.1)', async () => {
    await example();
    const r = await health();
    expect(r.out).toEqual([EXAMPLE]);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
  });

  it('writes to no table and sends no request (S2.3, D14)', async () => {
    await example();
    const request = vi.fn();
    vi.stubGlobal('fetch', request);
    const before = await rowVersions();
    // Postgres now rejects a write to a permanent table, but not to a temp table: compare those
    await db.query('SET LOCAL transaction_read_only = on');
    expect((await health()).text).toBe(EXAMPLE);
    expect(await rowVersions()).toEqual(before);
    expect(request).not.toHaveBeenCalled();
  });

  it('names the same problems as the line does (D4)', async () => {
    await example();
    const problems = problemsOf(await listCompanyHealth(db, NOW));
    const { line } = planHealthLine(problems, { firstShown: {} }, NOW, true);
    const inLine = line!
      .replace(' More: radar health', '')
      .match(/(?<=\. )[^.:]+(?=: )/g)!;
    const block = (await health()).text.split('\n\n')[1].split('\n').slice(1);
    const inCommand = block.map((l) => l.trim().split(/ {2,}/)[0]);
    expect(inLine).toHaveLength(2);
    expect(inCommand.sort()).toEqual(inLine.sort());
  });

  it('says that the data is old, not that all is well (S2.2)', async () => {
    await load(await company('Acme Robotics'), dec(28, 15), { added: 1 });
    const { text } = await health();
    expect(text).toContain(
      'last good load: 2026-12-28 15:00 (3 days ago)\nThe data is old. Check radar schedule status.\n\nFILTERS',
    );
    expect(text).not.toContain('No problems found.');
  });

  it('lists all companies when all failed in the last run (S2.4)', async () => {
    for (const name of ['Acme Robotics', 'Blue Yak']) {
      const id = await company(name);
      await load(id, dec(31, 14), { added: 1 });
      await load(id, dec(31, 15), { error: 'timeout' });
    }
    const { text } = await health();
    expect(text).toContain('No problems found.\n\nLAST LOAD FAILED: 2\n');
    expect(text).toContain('  Acme Robotics   1 error');
    expect(text).toContain('  Blue Yak        1 error');
  });

  it('counts a changed verdict once, as the new one (D9)', async () => {
    const id = await company('Acme Robotics');
    await load(id, dec(31, 15), { added: 2 });
    await postings(id, 2, 'p');
    await db.query(
      "UPDATE postings SET role_reason = 'manager' WHERE ats_job_id = 'p1'",
    );
    expect((await health()).text).toContain(
      'new 2 = location 0 + role 1 + experience 0 + unclear 0 + fit 1',
    );
  });

  it('prints a list of 50 companies in full (D10)', async () => {
    for (let i = 10; i < 60; i++)
      await load(await company(`Company ${i}`), dec(31, 15));
    const { text } = await health();
    expect(text).toContain('NO OPEN POSTINGS: 50\n');
    expect(text.match(/never had one/g)).toHaveLength(50);
  });

  it('prints a name and an error as one clean line each (D10, D16)', async () => {
    const id = await company('Bad\nName\u001b[2J\u202e');
    await load(id, dec(29, 10), { added: 1 });
    for (const h of [11, 12, 13])
      await load(id, dec(31, h), {
        error: `boom\r\n\u001b[31m${'x'.repeat(300)}`,
      });
    const lines = (await health()).text.split('\n');
    const line = lines[lines.indexOf('PROBLEMS: 1') + 1];
    expect(line).toMatch(/^ {2}Bad Name \[2J +no good load since /);
    const error = line.split('last error: ')[1];
    expect(error.startsWith('boom   [31mxxx')).toBe(true);
    expect(Array.from(error)).toHaveLength(120);
    expect(lines.join('')).not.toMatch(/[\u001b\r\u202e]/);
  });

  it('prints only one line when no load is stored (D13)', async () => {
    await company('Acme Robotics');
    const r = await health();
    expect(r.out).toEqual(['No load yet. Run radar fetch.']);
    expect(r.code).toBe(0);
  });

  it('says that no problem was found, and has no empty list (D13)', async () => {
    await load(await company('Acme Robotics'), dec(31, 15), { added: 1 });
    const r = await health();
    expect(r.text).toContain(
      '(20 minutes ago)\n\nNo problems found.\n\nFILTERS',
    );
    expect(r.text).not.toMatch(/PROBLEMS:|FAILED:|OPEN POSTINGS:|DROPPED/);
    expect(r.code).toBe(0);
  });

  it('has `never` without a good load, and no load times (D12, D13)', async () => {
    const id = await company('Acme Robotics');
    for (const day of [29, 30, 31])
      await load(id, dec(day, 10), { error: 'HTTP 500' });
    const r = await health();
    expect(r.text).toContain(
      'last good load: never\nThe data is old. Check radar schedule status.\n\nPROBLEMS: 1\n  Acme Robotics   no good load yet, first try 2026-12-29 10:00 (3 errors), last error: HTTP 500',
    );
    expect(r.text).toContain('LOAD TIMES: no good load in the last 7 days');
    expect(r.code).toBe(0);
  });

  it('has no load times when the last good load is over 7 days old (D13)', async () => {
    await load(await company('Acme Robotics'), dec(20, 10), { added: 1 });
    expect((await health()).text).toContain(
      'LOAD TIMES: no good load in the last 7 days',
    );
  });

  it('exits 1 when the database is not reachable (D13)', async () => {
    const r = await health({
      openDb: async () => {
        throw new Error('connect ECONNREFUSED');
      },
    });
    expect(r.err).toEqual([
      'The database is not reachable. Start it with pnpm run db:up.',
    ]);
    expect(r.out).toEqual([]);
    expect(r.code).toBe(1);
  });

  it('exits 1 with a fixed text when a read fails (D13)', async () => {
    const end = vi.fn(async () => {});
    const r = await health({
      openDb: async () => ({
        query: (async () => {
          throw new Error('boom');
        }) as never,
        end,
        on: vi.fn(),
        removeAllListeners: vi.fn(),
      }),
    });
    expect(r.err).toEqual(['The health data cannot be read.']);
    expect(r.out).toEqual([]);
    expect(r.code).toBe(1);
    expect(end).toHaveBeenCalled();
  });

  it('prints only the fixed text when the connection is lost (D13)', async () => {
    const raw = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await health({
      openDb: async () => {
        const client = await connect();
        const { rows } = await client.query('SELECT pg_backend_pid() AS pid');
        const query = client.query.bind(client);
        // the server ends the connection before the first read of the command
        client.query = (async (text: string, values?: unknown[]) => {
          const lost = new Promise((done) => client.once('end', done));
          await db.query('SELECT pg_terminate_backend($1)', [rows[0].pid]);
          await lost;
          return query(text, values);
        }) as never;
        return client;
      },
    });
    expect(raw.mock.calls).toEqual([]);
    expect(r.out).toEqual([]);
    expect(r.err).toEqual(['The health data cannot be read.']);
    expect(r.code).toBe(1);
    raw.mockRestore();
  });

  it('counts only the postings of the last 7 days (D9)', async () => {
    const id = await company('Acme Robotics');
    await load(id, dec(31, 15), { added: 2 });
    await postings(id, 1, 'six', {}, dec(25, 15));
    await postings(id, 1, 'eight', {}, dec(23, 15));
    expect((await health()).text).toContain('new 1 = ');
  });

  it('cleans the reason of a drop (D10)', async () => {
    await load(await company('Acme Robotics'), dec(31, 15), { added: 1 });
    await dropped('Gull Works', dec(27, 12));
    await db.query(
      'UPDATE discovered_companies SET end_reason = $1 WHERE name = $2',
      ['board\n\u001b[31mgone', 'Gull Works'],
    );
    expect((await health()).text).toContain(
      '  Gull Works      2026-12-27, board  [31mgone\n',
    );
  });

  it.each([
    [25, true],
    [23, false],
  ])('a last good load %i h old: old data is %s (D12)', async (hours, old) => {
    await load(
      await company('Acme Robotics'),
      new Date(NOW.getTime() - hours * 3_600_000),
      { added: 1 },
    );
    expect((await health()).text.includes('The data is old.')).toBe(old);
  });

  it('prints the report when the connection does not close', async () => {
    await load(await company('Acme Robotics'), dec(31, 15), { added: 1 });
    const r = await health({
      openDb: async () => ({
        query: db.query.bind(db) as typeof db.query,
        on: vi.fn(),
        removeAllListeners: vi.fn(),
        end: async () => {
          throw new Error('end failed');
        },
      }),
    });
    expect(r.text).toContain('job-radar health,');
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);
  });

  // the registration in cli.ts, with a home folder of its own, so the state folder is temporary
  it('is a command of radar and leaves the state folder alone (S2.3)', async () => {
    const home = mkdtempSync(join(tmpdir(), 'radar-health-'));
    const folder = join(home, 'Library', 'Application Support', 'job-radar');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'state.json'), '{"lastResult":"ok"}');
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [join(import.meta.dirname, 'cli.ts'), 'health'],
      { env: { ...process.env, HOME: home } },
    );
    expect(stdout).toMatch(/^(job-radar health,|No load yet\.)/);
    expect(readdirSync(folder)).toEqual(['state.json']);
    expect(readFileSync(join(folder, 'state.json'), 'utf8')).toBe(
      '{"lastResult":"ok"}',
    );
  });
});
