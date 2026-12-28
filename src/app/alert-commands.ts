import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Command } from 'commander';
import { connect, type Db } from '../db.ts';
import { readCount, readSwitch } from '../match/auto-state.ts';
import { claudeRunner } from '../match/claude-runner.ts';
import { lagReportText } from '../alert/lag-report.ts';
import {
  sendTest,
  telegramConfig,
  type FetchFn,
  type Runner,
} from '../alert/notify.ts';
import { summaryOn } from '../alert/summary.ts';
import { guardManualFetch, runScheduled, type RunDeps } from '../alert/run.ts';
import {
  plistPath,
  scheduleOff,
  scheduleOn,
  statusText,
  type Launchctl,
} from '../alert/schedule.ts';
import {
  isAlive,
  readState,
  releaseLock,
  type LockInfo,
} from '../alert/state.ts';
import { readNotionSettings } from '../collect/notion-settings.ts';
import { lagStats } from '../query/lag.ts';
import { parseSince } from '../query/new-postings.ts';

const exec = promisify(execFile);

export type AlertDeps = {
  now: () => Date;
  folder: string; // run state folder: state.json, run.lock, digests/
  agentDir: string;
  logDir: string;
  uid: number;
  execPath: string;
  workingDirectory: string;
  launchctl: Launchctl;
  runner: Runner;
  keepAwake: () => void;
  fetch: typeof fetch;
  env: Record<string, string | undefined>;
  isAlive: RunDeps['isAlive'];
  openDb: RunDeps['openDb'];
  companiesPath: string;
  profilePath: string;
  claude: RunDeps['claude'];
  rubricPath: string;
  log: (line: string) => void;
  error: (line: string) => void;
  setExitCode: (code: number) => void;
};

export const stateFolder = () =>
  join(homedir(), 'Library', 'Application Support', 'job-radar');

// Argv only, never a shell (a posting title cannot become a command); execFile kills the child at the timeout.
export const execRunner: Runner = (file, args, opts) =>
  exec(file, args, { timeout: opts.timeout });

const AWAKE_LIMIT_S = 30 * 60; // a hung run must not drain the battery

// Holds off idle sleep while this process lives. It is best effort: no caffeinate (Linux) changes nothing.
// shortcut: macOS ignores this assertion in a dark wake; only a real wake of the Mac would change that.
export function keepAwake(start: typeof spawn = spawn): void {
  try {
    const child = start(
      'caffeinate',
      ['-i', '-t', String(AWAKE_LIMIT_S), '-w', String(process.pid)],
      { stdio: 'ignore' },
    );
    child.on('error', () => {});
    child.unref(); // -w ends it after the run; the run must not wait for it
  } catch {
    // the run goes on without it
  }
}

export function realAlertDeps(): AlertDeps {
  return {
    now: () => new Date(),
    folder: stateFolder(),
    agentDir: join(homedir(), 'Library', 'LaunchAgents'),
    logDir: join(homedir(), 'Library', 'Logs', 'job-radar'),
    uid: process.getuid?.() ?? 0,
    execPath: process.execPath,
    workingDirectory: process.cwd(),
    launchctl: async (args) => {
      await exec('launchctl', args);
    },
    runner: execRunner,
    keepAwake,
    fetch,
    env: process.env,
    isAlive,
    openDb: connect,
    companiesPath: 'companies.yaml',
    profilePath: 'profile.yaml',
    claude: claudeRunner,
    rubricPath: 'rubric.md',
    log: console.log,
    error: console.error,
    setExitCode: (code) => {
      process.exitCode = code;
    },
  };
}

// spec 001-apply-early VII, VIII: the transaction belongs to the caller, never to src/alert
export async function withTransaction<T>(
  db: Db,
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  await db.query('BEGIN');
  try {
    const value = await fn(db);
    await db.query('COMMIT');
    return value;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  }
}

// spec 001-apply-early D13: true when the manual fetch holds the lock (the caller releases it); else prints why
export async function guardFetch(d: AlertDeps): Promise<boolean> {
  const g = await guardManualFetch(d.folder, d.now(), d.isAlive);
  if (!g.proceed) {
    d.error(`radar fetch: ${g.reason}`);
    d.setExitCode(1);
  }
  return g.proceed;
}

// Ctrl-C or SIGTERM skips the caller's finally: release the lock this process took, then exit 130 or 143.
// Call it only after guardFetch returned true. It returns a function that removes the handlers.
export function releaseLockOnSignal(
  folder: string,
  exit: (code: number) => void = (c) => process.exit(c),
  proc: Pick<NodeJS.Process, 'on' | 'off'> = process,
): () => void {
  const codes = { SIGINT: 130, SIGTERM: 143 } as const;
  const hs = (Object.keys(codes) as (keyof typeof codes)[]).map((sig) => {
    const h = () => {
      releaseLock(folder);
      exit(codes[sig]);
    };
    proc.on(sig, h);
    return [sig, h] as const;
  });
  return () => hs.forEach(([sig, h]) => proc.off(sig, h));
}

const hhmm = (d: Date) =>
  `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

// the lock file of a live holder, or null; reads only, never takes the lock
async function liveLock(d: AlertDeps): Promise<LockInfo | null> {
  try {
    const v = JSON.parse(
      readFileSync(join(d.folder, 'run.lock'), 'utf8'),
    ) as LockInfo;
    return Number.isInteger(v.pid) && (await d.isAlive(v.pid)) ? v : null;
  } catch {
    return null;
  }
}

export function registerAlertCommands(program: Command, d: AlertDeps): void {
  const schedule = program
    .command('schedule')
    .description('run fetch, match and alert every hour in the background');

  schedule
    .command('on')
    .description('install the launchd agent that starts a run every full hour')
    .action(async () => {
      try {
        await scheduleOn(
          {
            execPath: d.execPath,
            workingDirectory: d.workingDirectory,
            logDir: d.logDir,
          },
          d,
        );
      } catch (error) {
        d.error(
          `schedule on failed: ${error instanceof Error ? error.message.split('\n')[0] : error}`,
        );
        d.setExitCode(1);
        return;
      }
      const next = new Date(d.now());
      next.setMinutes(0, 0, 0);
      next.setHours(next.getHours() + 1);
      d.log(`agent installed: ${plistPath(d.agentDir)}`);
      d.log(`next run at ${hhmm(next)}`);
    });

  schedule
    .command('off')
    .description('remove the launchd agent')
    .action(async () => {
      await scheduleOff(d);
      d.log('schedule off');
    });

  schedule
    .command('status')
    .description('show the last run, delivery errors and a run in progress')
    .action(async () => {
      const tg = telegramConfig(d.env);
      d.log(
        statusText({
          on: existsSync(plistPath(d.agentDir)),
          state: readState(d.folder),
          telegramMissing: tg.on ? [] : tg.missing,
          lock: await liveLock(d),
          now: d.now(),
          notion: readNotionSettings(d.env),
          hourlySummary: summaryOn(d.env),
          ...(readSwitch(d.folder) && {
            autoCheck: { last: readCount(d.folder)?.last ?? null },
          }),
        }),
      );
    });

  // hidden: the launchd agent calls it (spec 001-apply-early D15)
  schedule
    .command('run', { hidden: true })
    .description('one scheduled run')
    .action(async () => {
      d.keepAwake(); // spec 002-more-companies D7
      const out = await runScheduled({
        now: d.now,
        folder: d.folder,
        openDb: d.openDb,
        withTransaction,
        fetch: d.fetch,
        isAlive: d.isAlive,
        runner: d.runner,
        env: d.env,
        companiesPath: d.companiesPath,
        profilePath: d.profilePath,
        claude: d.claude,
        rubricPath: d.rubricPath,
      });
      // a handled failure exits 0; only a crash exits 1
      if (out.result === 'failed' && out.kind === 'crash') d.setExitCode(1);
    });

  program
    .command('notify')
    .description('alert channels')
    .command('test')
    .description('send a test alert to each channel')
    .action(async () => {
      const tg = telegramConfig(d.env);
      const report = await sendTest(
        {
          runner: d.runner,
          fetchFn: d.fetch as unknown as FetchFn,
          telegram: tg.on ? tg.config : null,
          folder: join(d.folder, 'digests'),
        },
        d.now(),
      );
      const line = (name: string, r: { ok: boolean; error: string | null }) =>
        d.log(`${name}: ${r.ok ? 'delivered' : `failed (${r.error})`}`);
      line('macOS', report.mac);
      if (report.telegram) line('Telegram', report.telegram);
      else
        d.log(
          `Telegram: off (missing ${(tg.on ? [] : tg.missing).join(', ')})`,
        );
      if (!report.anyDelivered) d.setExitCode(1);
    });

  program
    .command('lag')
    .description('how late alerts are: published, first seen, alerted')
    .option('--since <window>', 'alerted in this window: 12h, 2d, 1w', '7d')
    .action(async ({ since }: { since: string }) => {
      let from: Date;
      try {
        from = parseSince(since, d.now());
      } catch (error) {
        d.error((error as Error).message);
        d.setExitCode(1);
        return;
      }
      const db = await d.openDb();
      try {
        d.log(lagReportText(await lagStats(db, from)));
      } finally {
        await db.end();
      }
    });
}
