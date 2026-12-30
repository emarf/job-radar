import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Command } from 'commander';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { acquireLock } from '../alert/state.ts';
import { connect } from '../db.ts';
import { autoCheck } from '../match/auto-check.ts';
import { readSwitch, writeCount, writeSwitch } from '../match/auto-state.ts';
import { CHECK_VERSION } from '../match/check-input.ts';
import { markFirstCheck, saveEval } from '../match/experience-store.ts';
import {
  realTerminal,
  registerCheckCommands,
  type CheckDeps,
} from './check-commands.ts';

const RUBRIC = '## Must have\n## Deal-breakers\n## Nice to have\n';

let db: pg.Client;
let dir: string;
let printed: string[];

beforeEach(async () => {
  db = await connect();
  await db.query('BEGIN');
  for (const t of ['companies', 'postings', 'labels', 'check_record'])
    await db.query(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING ALL)`);
  await db.query('SET LOCAL search_path TO pg_temp, public');
  dir = mkdtempSync(join(tmpdir(), 'radar-check-cmd-'));
  printed = [];
});

afterEach(async () => {
  await db.query('ROLLBACK');
  await db.end();
});

function write() {
  writeFileSync(join(dir, 'rubric.md'), RUBRIC);
  writeFileSync(join(dir, 'f.md'), '### React\n5 years\n');
  writeFileSync(
    join(dir, 'other.yaml'),
    'version: v1\ntarget: x\nspokenLanguages: [english]\nfactSources:\n  - {path: f.md, split: h3}\n',
  );
}

async function radar(args: string[], over: Partial<CheckDeps> = {}) {
  let code = 0;
  const openDb = vi.fn(async () => ({
    query: db.query.bind(db) as never,
    end: async () => {},
  }));
  const run = vi.fn(async () => ({ code: 1, stdout: '' }));
  const onSignal = vi.fn((_folder: string) => () => {});
  const program = new Command().exitOverride();
  registerCheckCommands(program, {
    now: () => new Date(2026, 11, 22, 10, 0),
    openDb,
    withTransaction: (tx, fn) => fn(tx),
    terminal: {
      isTTY: true,
      ask: async () => null,
      print: (l) => printed.push(l),
    },
    run,
    env: {},
    folder: dir,
    isAlive: () => true,
    onSignal,
    rubricPath: join(dir, 'rubric.md'),
    profilePath: join(dir, 'profile.yaml'),
    setExitCode: (c) => {
      code = c;
    },
    ...over,
  });
  await program.parseAsync(args, { from: 'user' });
  return { code, openDb, run, onSignal };
}

describe('radar check', () => {
  it.each([['check'], ['check', 'label'], ['check', 'eval']])(
    '%s %s needs a terminal and opens nothing',
    async (...args) => {
      const t = await radar(args.filter(Boolean) as string[], {
        terminal: {
          isTTY: false,
          ask: async () => null,
          print: (l) => printed.push(l),
        },
      });
      expect(t.code).toBe(1);
      expect(printed).toEqual(['radar check needs a terminal']);
      expect(t.openDb).not.toHaveBeenCalled();
    },
  );

  // story 2 scenario 1
  it.each([['check'], ['check', 'eval']])(
    '%s %s stops with no rubric',
    async (...args) => {
      const t = await radar(args.filter(Boolean) as string[]);
      expect(t.code).toBe(1);
      expect(printed).toEqual([
        'rubric.md: missing or incomplete. Copy examples/rubric.example.md to rubric.md and edit it.',
      ]);
      expect(t.openDb).not.toHaveBeenCalled();
      expect(t.run).not.toHaveBeenCalled();
    },
  );

  it('reads --profile on the command and on eval', async () => {
    write();
    const profile = join(dir, 'other.yaml');

    expect((await radar(['check', '--profile', profile])).code).toBe(1);
    expect(printed.at(-1)).toMatch(/^no passed eval/);

    expect((await radar(['check', 'eval', '--profile', profile])).code).toBe(1);
    expect(printed.at(-1)).toBe('need 30 more labels');

    await radar(['check', 'eval', '--profile', join(dir, 'none.yaml')]);
    expect(printed.at(-1)).toContain('none.yaml');
  });

  it('label needs no rubric, holds the check lock and exits 0', async () => {
    const t = await radar(['check', 'label']);
    expect(t.code).toBe(0);
    expect(printed).toEqual(['0 labels (0 fit, 0 no)', 'need 30 more labels']);
    expect(t.onSignal).toHaveBeenCalledWith(join(dir, 'check'));
    expect(existsSync(join(dir, 'check', 'run.lock'))).toBe(false);
  });
});

describe('radar check auto', () => {
  const noTerminal = {
    isTTY: false,
    ask: async () => null,
    print: (l: string) => printed.push(l),
  };

  it('on needs a terminal and opens nothing', async () => {
    const t = await radar(['check', 'auto', 'on'], { terminal: noTerminal });
    expect(t.code).toBe(1);
    expect(printed).toEqual(['radar check needs a terminal']);
    expect(t.openDb).not.toHaveBeenCalled();
  });

  it('on takes the check lock, rubric and database', async () => {
    write();
    const t = await radar(['check', 'auto', 'on'], {
      rubricPath: join(dir, 'rubric.md'),
      profilePath: join(dir, 'other.yaml'),
    });
    expect(t.code).toBe(1);
    expect(printed).toEqual([
      'no passed eval for the current instructions and model. Run radar check eval.',
    ]);
    expect(t.onSignal).toHaveBeenCalledWith(join(dir, 'check'));
    expect(t.run).not.toHaveBeenCalled();
  });

  it('on names the rubric it cannot read', async () => {
    const t = await radar(['check', 'auto', 'on']);
    expect(t.code).toBe(1);
    expect(printed[0]).toMatch(/^rubric\.md: missing or incomplete/);
    expect(t.openDb).not.toHaveBeenCalled();
    expect(readSwitch(dir)).toBeNull();
  });

  it('on names the profile it cannot read', async () => {
    write();
    const t = await radar(['check', 'auto', 'on'], {
      rubricPath: join(dir, 'rubric.md'),
      profilePath: join(dir, 'none.yaml'),
    });
    expect(t.code).toBe(1);
    expect(printed[0]).toContain('none.yaml');
    expect(readSwitch(dir)).toBeNull();
  });

  // the hourly run reads profile.yaml only, so the consent must show those facts
  it('on refuses another --profile, with no question and no switch', async () => {
    write();
    const ask = vi.fn(async () => 'y');
    const other = join(dir, 'other.yaml');
    const t = await radar(['check', '--profile', other, 'auto', 'on'], {
      terminal: { isTTY: true, ask, print: (l) => printed.push(l) },
    });
    expect(t.code).toBe(1);
    expect(printed).toEqual([
      'auto on takes no --profile: the hourly run reads profile.yaml.',
    ]);
    expect(ask).not.toHaveBeenCalled();
    expect(t.openDb).not.toHaveBeenCalled();
    expect(readSwitch(dir)).toBeNull();
  });

  // D4: no terminal and no lock
  it('off deletes the switch, also while a check is open', async () => {
    writeSwitch(dir, { claudeDir: '/x' });
    await acquireLock(join(dir, 'check'), new Date(), () => true);
    const t = await radar(['check', 'auto', 'off'], { terminal: noTerminal });
    expect(t.code).toBe(0);
    expect(readSwitch(dir)).toBeNull();
    expect(printed).toEqual(['automatic check is off. No new call starts.']);
    expect(t.openDb).not.toHaveBeenCalled();
  });

  // D4: off and on again gives no new calls
  it('gives no new call after off and on again at 30 calls', async () => {
    write();
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'claude'), '', { mode: 0o755 });
    const now = new Date(2026, 11, 22, 10, 0);
    await saveEval(db, {
      at: now.toISOString(),
      version: CHECK_VERSION,
      fingerprint: 'f',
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
    await markFirstCheck(db, now);
    await db.query(
      "INSERT INTO companies (id, name, ats, board) VALUES (1, 'Acme', 'lever', 'acme')",
    );
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, location, url, content_hash,
         location_verdict, location_reason, baseline, first_seen_at, last_seen_at, description_text)
       VALUES (1, 'a', 'a', 'Warsaw', 'https://x/a', 'h', 'ok', 'Warsaw', false, $1, $1, 'Build.')`,
      [now],
    );
    writeSwitch(dir, { claudeDir: join(dir, 'bin') });
    writeCount(dir, {
      day: '2026-12-22',
      calls: 30,
      failedToday: [],
      failuresInARow: 0,
      lastFailureAt: null,
      last: null,
    });
    const over = {
      rubricPath: join(dir, 'rubric.md'),
      profilePath: join(dir, 'other.yaml'),
      env: { PATH: join(dir, 'bin') },
      terminal: {
        isTTY: true,
        ask: async () => 'y',
        print: (l: string) => printed.push(l),
      },
    };
    await radar(['check', 'auto', 'off'], over);
    const t = await radar(['check', 'auto', 'on'], over);
    expect(t.code).toBe(0);

    const run = vi.fn(async () => ({ code: 1, stdout: '' }));
    const state = await autoCheck(db, {
      folder: dir,
      now: () => now,
      startedAt: now,
      withTransaction: (tx, fn) => fn(tx),
      run,
      env: {},
      rubricPath: over.rubricPath,
      profilePath: over.profilePath,
      isAlive: () => true,
    });
    expect(state).toMatch(/^ok, 30 of 30 calls today/);
    expect(run).not.toHaveBeenCalled();
  });

  // spec 006-auto-check: the hourly run has its own output, with no counter
  it('shows no counter in the hourly run', async () => {
    write();
    mkdirSync(join(dir, 'bin'));
    writeFileSync(join(dir, 'bin', 'claude'), '', { mode: 0o755 });
    const now = new Date(2026, 11, 22, 10, 0);
    await saveEval(db, {
      at: now.toISOString(),
      version: CHECK_VERSION,
      fingerprint: 'f',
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
    await markFirstCheck(db, now);
    await db.query(
      "INSERT INTO companies (id, name, ats, board) VALUES (1, 'Acme', 'lever', 'acme')",
    );
    await db.query(
      `INSERT INTO postings (company_id, ats_job_id, title, location, url, content_hash,
         location_verdict, location_reason, baseline, first_seen_at, last_seen_at, description_text)
       VALUES (1, 'a', 'a', 'Warsaw', 'https://x/a', 'h', 'ok', 'Warsaw', false, $1, $1, 'Build.')`,
      [now],
    );
    writeSwitch(dir, { claudeDir: join(dir, 'bin') });
    writeCount(dir, {
      day: '2026-12-22',
      calls: 0,
      failedToday: [],
      failuresInARow: 0,
      lastFailureAt: null,
      last: null,
    });
    const stdout = vi.spyOn(process.stdout, 'write');
    const run = vi.fn(async () => ({ code: 1, stdout: '' }));
    const state = await autoCheck(db, {
      folder: dir,
      now: () => now,
      startedAt: now,
      withTransaction: (tx, fn) => fn(tx),
      run,
      env: {},
      rubricPath: join(dir, 'rubric.md'),
      profilePath: join(dir, 'other.yaml'),
      isAlive: () => true,
    });
    const written = stdout.mock.calls.map(String).join('');
    stdout.mockRestore();
    expect(run).toHaveBeenCalledOnce();
    expect(state).toMatch(/^ok, 1 of 30 calls today/);
    expect(written).not.toContain('checking');
  });
});

describe('realTerminal', () => {
  it('reads a line, and gives null when the input is closed', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const term = realTerminal(input, output);
    expect(term.isTTY).toBe(false);

    const first = term.ask('Fit?');
    input.write('y\n');
    expect(await first).toBe('y');

    const second = term.ask('Fit?');
    input.end();
    expect(await second).toBeNull();
    expect(await term.ask('Fit?')).toBeNull();
    expect(String(output.read())).toContain('Fit? ');
  });

  // a readline that stays on the input echoes each later key once more
  it('leaves no listener on the input between questions', async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    const output = Object.assign(new PassThrough(), { isTTY: true });
    const term = realTerminal(input, output);

    for (let i = 0; i < 3; i++) {
      const reply = term.ask('Fit?');
      input.write('y\r');
      expect(await reply).toBe('y');
      expect(input.listenerCount('keypress')).toBe(0);
      expect(String(output.read()).match(/y/g)).toHaveLength(1);
    }
  });

  // a stream that says it is a terminal puts readline in terminal mode, where it takes the keys itself
  // spec 005-experience-fit FR-002
  it('writes the counter over itself, and leaves no old characters', () => {
    const output = new PassThrough();
    const term = realTerminal(new PassThrough(), output);

    term.status!('checking 9 of 10, 1 failed');
    term.status!('checking 10 of 10');
    term.status!('');
    term.print('done');

    expect(String(output.read())).toBe(
      '\r\x1b[Kchecking 9 of 10, 1 failed\r\x1b[Kchecking 10 of 10\r\x1b[Kdone\n',
    );
  });

  it('passes Ctrl-C to the process, and gives null on Ctrl-D', async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    const output = Object.assign(new PassThrough(), { isTTY: true });
    const kill = vi.spyOn(process, 'kill').mockImplementation(() => true);
    const term = realTerminal(input, output);
    expect(term.isTTY).toBe(true);

    const first = term.ask('Fit?');
    input.write('\x03');
    expect(kill).toHaveBeenCalledWith(process.pid, 'SIGINT');
    input.write('n\r');
    expect(await first).toBe('n');

    const second = term.ask('Fit?');
    input.write('\x04');
    expect(await second).toBeNull();
    kill.mockRestore();
  });
});
