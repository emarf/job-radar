import {
  existsSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs';
import { EventEmitter } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Command } from 'commander';
import { describe, expect, it, vi } from 'vitest';
import { connect } from '../db.ts';
import { writeCount, writeSwitch } from '../match/auto-state.ts';
import {
  execRunner,
  guardFetch,
  keepAwake,
  releaseLockOnSignal,
  registerAlertCommands,
  withTransaction,
  type AlertDeps,
} from './alert-commands.ts';

const NOW = new Date('2026-12-18T10:20:00');
const tmp = () => mkdtempSync(join(tmpdir(), 'alert-cmd-'));

function setup(over: Partial<AlertDeps> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  let code = 0;
  const launchctl = vi.fn(async (_a: string[]) => {});
  const runner = vi.fn(async (_f: string, _a: string[]) => ({}));
  const okFetch = vi.fn(async () => ({
    status: 200,
    json: async () => ({ ok: true }),
  }));
  const deps: AlertDeps = {
    now: () => NOW,
    folder: tmp(),
    agentDir: tmp(),
    logDir: tmp(),
    uid: 501,
    execPath: '/usr/bin/node',
    workingDirectory: '/work/job-radar',
    launchctl,
    runner: runner as unknown as AlertDeps['runner'],
    keepAwake: vi.fn(),
    fetch: okFetch as unknown as typeof fetch,
    env: {},
    isAlive: () => false,
    openDb: connect,
    companiesPath: 'none.yaml',
    profilePath: 'none.yaml',
    claude: async () => {
      throw new Error('no call in these tests');
    },
    rubricPath: 'none.md',
    log: (l) => out.push(l),
    error: (l) => err.push(l),
    setExitCode: (c) => {
      code = c;
    },
    ...over,
  };
  const program = new Command().exitOverride();
  registerAlertCommands(program, deps);
  const run = (...args: string[]) => program.parseAsync(args, { from: 'user' });
  return { deps, run, out, err, launchctl, runner, okFetch, code: () => code };
}

describe('schedule', () => {
  it('on writes the agent, prints path and next full hour', async () => {
    const t = setup();
    await t.run('schedule', 'on');
    const file = join(t.deps.agentDir, 'com.job-radar.run.plist');
    expect(existsSync(file)).toBe(true);
    expect(t.out).toEqual([`agent installed: ${file}`, 'next run at 11:00']);
    expect(t.launchctl).toHaveBeenCalledTimes(2);
    expect(t.code()).toBe(0);
  });

  it('on exits 1 when launchctl fails', async () => {
    const launchctl = vi.fn(async (a: string[]) => {
      if (a[0] === 'bootstrap') throw new Error('bootstrap failed\nmore');
    });
    const t = setup({ launchctl });
    await t.run('schedule', 'on');
    expect(t.err).toEqual(['schedule on failed: bootstrap failed']);
    expect(t.code()).toBe(1);
  });

  it('off removes the agent, also when already off', async () => {
    const t = setup();
    await t.run('schedule', 'on');
    await t.run('schedule', 'off');
    expect(existsSync(join(t.deps.agentDir, 'com.job-radar.run.plist'))).toBe(
      false,
    );
    await t.run('schedule', 'off');
    expect(t.out.at(-1)).toBe('schedule off');
    expect(t.code()).toBe(0);
  });

  it('status shows schedule, last run, Telegram and a live run', async () => {
    const t = setup({ isAlive: () => true });
    writeFileSync(
      join(t.deps.folder, 'state.json'),
      JSON.stringify({
        lastRunStartedAt: new Date('2026-12-18T09:00:00').toISOString(),
        lastResult: 'failed',
        lastError: 'boom',
      }),
    );
    writeFileSync(
      join(t.deps.folder, 'run.lock'),
      JSON.stringify({
        pid: 1,
        startedAt: new Date('2026-12-18T10:00:00').toISOString(),
      }),
    );
    await t.run('schedule', 'status');
    const text = t.out.join('\n');
    expect(text).toContain('Schedule: off');
    expect(text).toContain('Last run: 2026-12-18 09:00, failed: boom');
    expect(text).toContain(
      'Telegram off (missing TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID)',
    );
    expect(text).toContain('Run in progress since 10:00');
  });

  it('status prints the Notion line from the environment (spec 003-applied-filter FR-005)', async () => {
    const off = setup();
    await off.run('schedule', 'status');
    expect(off.out.join('\n')).toContain('Notion: off\n');
    const half = setup({ env: { NOTION_TOKEN: 'secret_abc' } });
    await half.run('schedule', 'status');
    expect(half.out.join('\n')).toContain(
      'Notion: off (missing NOTION_DATA_SOURCE_ID)',
    );
    const on = setup({
      env: { NOTION_TOKEN: 'secret_abc', NOTION_DATA_SOURCE_ID: 'abc' },
    });
    await on.run('schedule', 'status');
    expect(on.out.join('\n')).toContain('Notion: not read yet');
    expect(on.out.join('\n')).not.toContain('secret_abc');
  });

  // spec 006-auto-check D9, S2.6
  it('status reads the switch and the last state of the automatic check', async () => {
    const t = setup();
    await t.run('schedule', 'status');
    expect(t.out.join('\n')).toContain('Automatic check: off');
    writeSwitch(t.deps.folder, { claudeDir: '/opt/claude/bin' });
    writeCount(t.deps.folder, {
      day: '2026-12-18',
      calls: 1,
      failedToday: [],
      failuresInARow: 0,
      lastFailureAt: null,
      last: {
        state: 'ok, 1 of 30 calls today',
        at: new Date('2026-12-18T10:00:00').toISOString(),
      },
    });
    t.out.length = 0;
    await t.run('schedule', 'status');
    expect(t.out.join('\n')).toContain(
      'Automatic check: on, ok, 1 of 30 calls today, 2026-12-18 10:00',
    );
  });

  // C1, spec 006-auto-check D9
  it.each(['missing', 'broken'])(
    'status says blocked when the count file is %s, and writes nothing',
    async (how) => {
      const t = setup();
      writeSwitch(t.deps.folder, { claudeDir: '/opt/claude/bin' });
      const file = join(t.deps.folder, 'check', 'auto-state.json');
      if (how === 'broken') writeFileSync(file, '{');
      await t.run('schedule', 'status');
      expect(t.out.join('\n')).toContain(
        'Automatic check: on, blocked, run radar check auto on again\n',
      );
      if (how === 'broken') expect(readFileSync(file, 'utf8')).toBe('{');
      else expect(existsSync(file)).toBe(false);
    },
  );

  // C5, spec 006-auto-check D9
  it('status says no run yet when no state is stored', async () => {
    const t = setup();
    writeSwitch(t.deps.folder, { claudeDir: '/opt/claude/bin' });
    writeCount(t.deps.folder, {
      day: '2026-12-18',
      calls: 0,
      failedToday: [],
      failuresInARow: 0,
      lastFailureAt: null,
      last: null,
    });
    await t.run('schedule', 'status');
    expect(t.out.join('\n')).toContain('Automatic check: on, no run yet\n');
  });

  it('status prints the discovery lines (spec 002-more-companies FR-015)', async () => {
    const t = setup();
    const at = new Date('2026-12-18T09:05:00').toISOString();
    writeFileSync(
      join(t.deps.folder, 'state.json'),
      JSON.stringify({
        discovery: {
          day: '2026-12-18',
          addedUnshown: 0,
          sources: { hn: { at, result: 'ok', failedDays: 0 } },
        },
      }),
    );
    await t.run('schedule', 'status');
    expect(t.out.join('\n')).toContain('Discovery HN: ok, 2026-12-18 09:05');
  });

  it('status prints a failed discovery day', async () => {
    const t = setup();
    writeFileSync(
      join(t.deps.folder, 'state.json'),
      JSON.stringify({
        discovery: {
          day: '2026-12-18',
          stepFailed: '2026-12-18',
          addedUnshown: 0,
          sources: {},
        },
      }),
    );
    await t.run('schedule', 'status');
    expect(t.out.join('\n')).toContain('Discovery: failed on 2026-12-18');
  });

  it('status ignores a dead lock holder', async () => {
    const t = setup({ isAlive: () => false });
    writeFileSync(
      join(t.deps.folder, 'run.lock'),
      JSON.stringify({ pid: 1, startedAt: NOW.toISOString() }),
    );
    await t.run('schedule', 'status');
    expect(t.out.join('\n')).not.toContain('Run in progress');
  });

  it('run is hidden from help and a busy lock exits 0 without work', async () => {
    const t = setup({ isAlive: () => true });
    writeFileSync(
      join(t.deps.folder, 'run.lock'),
      JSON.stringify({ pid: 1, startedAt: NOW.toISOString() }),
    );
    const program = new Command();
    registerAlertCommands(program, t.deps);
    expect(
      program.commands.find((c) => c.name() === 'schedule')!.helpInformation(),
    ).not.toContain('one scheduled run');
    await t.run('schedule', 'run');
    expect(t.code()).toBe(0);
    expect(t.okFetch).not.toHaveBeenCalled();
    expect(t.runner).not.toHaveBeenCalled();
    expect(t.deps.keepAwake).toHaveBeenCalledTimes(1);
  });
});

// spec 002-more-companies D7
describe('keepAwake', () => {
  const child = () => Object.assign(new EventEmitter(), { unref: vi.fn() });

  it('holds off idle sleep until this process ends, 30 minutes at most', () => {
    const c = child();
    const start = vi.fn(() => c);
    keepAwake(start as unknown as Parameters<typeof keepAwake>[0]);
    expect(start).toHaveBeenCalledWith(
      'caffeinate',
      ['-i', '-t', '1800', '-w', String(process.pid)],
      { stdio: 'ignore' },
    );
    expect(c.unref).toHaveBeenCalled();
  });

  it('does not fail the run when caffeinate is missing or cannot start', () => {
    const c = child();
    keepAwake((() => c) as unknown as Parameters<typeof keepAwake>[0]);
    expect(() => c.emit('error', new Error('spawn ENOENT'))).not.toThrow();
    const thrower = () => {
      throw new Error('EAGAIN');
    };
    expect(() =>
      keepAwake(thrower as unknown as Parameters<typeof keepAwake>[0]),
    ).not.toThrow();
  });
});

describe('notify test', () => {
  it('with Telegram: both channels delivered, exit 0', async () => {
    const t = setup({
      env: { TELEGRAM_BOT_TOKEN: '1:tok', TELEGRAM_CHAT_ID: '42' },
    });
    await t.run('notify', 'test');
    expect(t.out).toEqual(['macOS: delivered', 'Telegram: delivered']);
    expect(t.okFetch).toHaveBeenCalledTimes(1);
    expect(t.code()).toBe(0);
  });

  it('without Telegram values: names the missing ones, Mac still counts', async () => {
    const t = setup({ env: { TELEGRAM_CHAT_ID: '42' } });
    await t.run('notify', 'test');
    expect(t.out).toEqual([
      'macOS: delivered',
      'Telegram: off (missing TELEGRAM_BOT_TOKEN)',
    ]);
    expect(t.okFetch).not.toHaveBeenCalled();
    expect(t.code()).toBe(0);
  });

  it('exits 1 when no channel delivered', async () => {
    const runner = vi.fn(async () => {
      throw new Error('no notifier');
    });
    const t = setup({ runner: runner as unknown as AlertDeps['runner'] });
    await t.run('notify', 'test');
    expect(t.out[0]).toContain('macOS: failed');
    expect(t.code()).toBe(1);
  });
});

describe('lag', () => {
  const fakeDb = (seen: { since?: unknown }) =>
    ({
      query: vi.fn(async (_sql: string, params?: unknown[]) => {
        seen.since = params?.[0];
        return { rows: [{ count: 0, future: 0 }] };
      }),
      end: vi.fn(async () => {}),
    }) as unknown as ReturnType<AlertDeps['openDb']>;

  it('defaults to 7 days and --since 30d widens it', async () => {
    const seen: { since?: unknown } = {};
    const t = setup({ openDb: async () => fakeDb(seen) as never });
    await t.run('lag');
    expect(seen.since).toEqual(new Date(NOW.getTime() - 7 * 86400_000));
    expect(t.out[0]).toContain('Alerted postings');
    await t.run('lag', '--since', '30d');
    expect(seen.since).toEqual(new Date(NOW.getTime() - 30 * 86400_000));
  });

  it('a bad --since prints the message, exits 1, opens no database', async () => {
    const openDb = vi.fn();
    const t = setup({ openDb: openDb as never });
    await t.run('lag', '--since', 'soon');
    expect(t.err[0]).toContain('--since must look like');
    expect(t.code()).toBe(1);
    expect(openDb).not.toHaveBeenCalled();
  });
});

describe('withTransaction', () => {
  const db = () => {
    const calls: string[] = [];
    return {
      calls,
      query: async (sql: string) => {
        calls.push(sql);
        return {};
      },
    };
  };
  it('commits on success and rolls back on error', async () => {
    const a = db();
    expect(await withTransaction(a as never, async () => 5)).toBe(5);
    expect(a.calls).toEqual(['BEGIN', 'COMMIT']);
    const b = db();
    await expect(
      withTransaction(b as never, async () => {
        throw new Error('x');
      }),
    ).rejects.toThrow('x');
    expect(b.calls).toEqual(['BEGIN', 'ROLLBACK']);
  });
});

describe('execRunner', () => {
  it('kills the child at the timeout and passes argv without a shell', async () => {
    await expect(
      execRunner(process.execPath, ['-e', 'setTimeout(()=>{},10000)'], {
        timeout: 200,
      }),
    ).rejects.toThrow();
    const r = (await execRunner(
      process.execPath,
      ['-p', 'process.argv[1]', '$(echo hi);x'],
      { timeout: 5000 },
    )) as { stdout: string };
    expect(r.stdout.trim()).toBe('$(echo hi);x');
  });
});

describe('radar fetch lock guard', () => {
  const lock = (t: ReturnType<typeof setup>, startedAt: Date) =>
    writeFileSync(
      join(t.deps.folder, 'run.lock'),
      JSON.stringify({ pid: 1, startedAt: startedAt.toISOString() }),
    );

  it('refuses on a live young lock', async () => {
    const t = setup({ isAlive: () => true });
    lock(t, NOW);
    expect(await guardFetch(t.deps)).toBe(false);
    expect(t.err).toEqual([
      'radar fetch: another run is in progress (scheduled run or radar fetch)',
    ]);
    expect(t.code()).toBe(1);
  });

  it('refuses on a stuck lock with the start time', async () => {
    const t = setup({ isAlive: () => true });
    lock(t, new Date(NOW.getTime() - 3 * 3600_000));
    expect(await guardFetch(t.deps)).toBe(false);
    expect(t.err).toEqual(['radar fetch: a run has been stuck since 07:20']);
    expect(t.code()).toBe(1);
  });

  it('proceeds holding the lock when free; a dead holder is taken over', async () => {
    const t = setup({ isAlive: () => false });
    lock(t, NOW);
    expect(await guardFetch(t.deps)).toBe(true);
    expect(existsSync(join(t.deps.folder, 'run.lock'))).toBe(true);
    expect(t.code()).toBe(0);
  });
});

// spec 002-more-companies story 5 scenario 5: a manual radar fetch runs no discovery
it('the manual fetch command does not import or call discovery', () => {
  const src = readFileSync(join(__dirname, 'cli.ts'), 'utf8');
  expect(src).not.toMatch(/runDiscovery|collect\/discover\.ts/);
});

describe('releaseLockOnSignal', () => {
  it('releases the lock and exits 130 or 143, and can be removed', () => {
    const folder = tmp();
    const file = join(folder, 'run.lock');
    const proc = new EventEmitter();
    const exit = vi.fn();
    const off = releaseLockOnSignal(folder, exit, proc as never);
    for (const [sig, code] of [
      ['SIGINT', 130],
      ['SIGTERM', 143],
    ] as const) {
      writeFileSync(file, '{}');
      proc.emit(sig);
      expect(existsSync(file)).toBe(false);
      expect(exit).toHaveBeenLastCalledWith(code);
    }
    off();
    expect(proc.listenerCount('SIGINT') + proc.listenerCount('SIGTERM')).toBe(
      0,
    );
  });
});
