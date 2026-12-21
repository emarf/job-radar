import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Command } from 'commander';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connect } from '../db.ts';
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
