import { execFile } from 'node:child_process';
import {
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';

import type { SourceName, SourceResult } from '../collect/discover-types.ts';

const run = promisify(execFile);

// spec 002-more-companies data-model: old state files have no `discovery` key; readers treat it as empty
export type DiscoveryState = {
  day: string; // local day of the last daily step, "YYYY-MM-DD", also when it failed
  addedUnshown: number; // companies added that no delivered digest showed yet
  addedToday?: number; // companies added in this local day, all attempts (daily cap B5); old state files have none
  stepFailed?: string; // local day the whole daily step threw; old state files have none
  sources: Partial<Record<SourceName, SourceResult>>;
};

// spec 003-applied-filter data-model: old state files have no `notion` key (not read yet). Fixed codes and times only (FR-006).
export type NotionState = {
  at: string;
  result: 'ok' | 'failed';
  lastOkAt: string | null;
  rows: number | null;
  reason?:
    | 'config'
    | 'http'
    | 'network'
    | 'timeout'
    | 'body'
    | 'store'
    | 'schema'
    | 'incomplete';
  httpStatus?: number;
};

export type Delivery = { at: string; error: string | null };

// spec 007-radar-health D16: a key is `<companyId>:<kind>`, so the state holds no name and no error text.
// Times are ISO strings.
export type HealthState = {
  lastShownAt?: string;
  firstShown: Record<string, string>;
};

export type RunState = {
  lastRunStartedAt?: string;
  lastRunEndedAt?: string;
  lastResult?: 'ok' | 'nothing-new' | 'failed';
  failureKind?: string | null;
  lastError?: string | null;
  lastFailureAlertAt?: string | null;
  delivery?: { mac?: Delivery; telegram?: Delivery };
  discovery?: DiscoveryState;
  notion?: NotionState;
  reportWindowEnd?: string; // spec 004-hourly-summary D4: ISO end of the last report window that reached Telegram; old files have none
  health?: HealthState; // spec 007-radar-health D5: read it with readHealthState; old files have none
};

export type LockInfo = { pid: number; startedAt: string };

export type LockResult =
  | { status: 'acquired' }
  | { status: 'busy'; holder: LockInfo }
  | { status: 'stuck'; holder: LockInfo };

export const STUCK_AFTER_MS = 2 * 3600_000; // spec 001-apply-early D16
export const ALERT_EVERY_MS = 6 * 3600_000; // spec 001-apply-early D7

export function readState(folder: string): RunState {
  try {
    const v: unknown = JSON.parse(
      readFileSync(join(folder, 'state.json'), 'utf8'),
    );
    return v !== null && typeof v === 'object' && !Array.isArray(v)
      ? (v as RunState)
      : {};
  } catch {
    return {}; // unreadable file is empty state (R5)
  }
}

const isTime = (v: unknown) =>
  typeof v === 'string' && !Number.isNaN(Date.parse(v));
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

// spec 007-radar-health D16: a damaged value counts as missing as a whole
export function readHealthState(state: RunState): HealthState {
  const v: unknown = state.health;
  if (
    isRecord(v) &&
    (v.lastShownAt === undefined || isTime(v.lastShownAt)) &&
    isRecord(v.firstShown) &&
    Object.values(v.firstShown).every(isTime)
  )
    return v as HealthState;
  return { firstShown: {} };
}

export function writeState(folder: string, state: RunState): void {
  mkdirSync(folder, { recursive: true });
  const tmp = join(folder, `state.json.${process.pid}.tmp`);
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, join(folder, 'state.json'));
}

function readLock(file: string): LockInfo | null {
  try {
    const v = JSON.parse(
      readFileSync(file, 'utf8'),
    ) as Partial<LockInfo> | null;
    if (v && Number.isInteger(v.pid))
      return { pid: v.pid as number, startedAt: v.startedAt ?? '' } as LockInfo; // missing start: age is NaN, so stuck
  } catch {
    // unreadable: dead holder
  }
  return null;
}

// spec 001-apply-early D13, D16: one lock for scheduled runs and manual fetch
export async function acquireLock(
  folder: string,
  now: Date,
  isAlive: (pid: number) => boolean | Promise<boolean>,
): Promise<LockResult> {
  mkdirSync(folder, { recursive: true });
  const file = join(folder, 'run.lock');
  const mine: LockInfo = { pid: process.pid, startedAt: now.toISOString() };
  // write a temp file, then link it: run.lock is never half-written (B8)
  const tryLink = (): boolean => {
    const tmp = join(folder, `run.lock.${randomUUID()}.tmp`);
    writeFileSync(tmp, JSON.stringify(mine));
    try {
      linkSync(tmp, file);
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      return false;
    } finally {
      unlinkSync(tmp);
    }
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    if (tryLink()) return { status: 'acquired' };
    const holder = readLock(file);
    if (holder && (await isAlive(holder.pid))) {
      const age = now.getTime() - Date.parse(holder.startedAt);
      // NaN age (bad start time) counts as stuck (D16)
      return { status: age <= STUCK_AFTER_MS ? 'busy' : 'stuck', holder };
    }
    // takeover (R4): rename is atomic, so one taker wins; then check what we took
    const stale = join(folder, `run.lock.${randomUUID()}.stale`);
    try {
      renameSync(file, stale);
    } catch {
      continue; // another run removed it first; the retry decides
    }
    const taken = readLock(stale);
    const same =
      taken?.pid === holder?.pid && taken?.startedAt === holder?.startedAt;
    if (!same) {
      // shortcut: a third run may start in the gap before the link, after a crash plus two starts in the same instant; upgrade if that ever shows up
      try {
        linkSync(stale, file); // put the fresh lock back; never overwrites
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      unlinkSync(stale);
      return { status: 'busy', holder: taken ?? mine };
    }
    unlinkSync(stale);
  }
  const holder = readLock(file);
  return holder ? { status: 'busy', holder } : { status: 'busy', holder: mine };
}

export function releaseLock(folder: string): void {
  try {
    unlinkSync(join(folder, 'run.lock'));
  } catch {
    // already gone
  }
}

// spec 001-apply-early D7: at most one failure alert per 6 hours; a future time counts as expired
export function failureAlertDue(state: RunState, now: Date): boolean {
  if (!state.lastFailureAlertAt) return true;
  const at = Date.parse(state.lastFailureAlertAt);
  if (Number.isNaN(at) || at > now.getTime()) return true;
  return now.getTime() - at >= ALERT_EVERY_MS;
}

// R4: signal 0 and the command name, so a reused process id does not look alive
export async function isAlive(pid: number): Promise<boolean> {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return false;
  }
  try {
    const { stdout } = await run('ps', ['-p', String(pid), '-o', 'command=']);
    return stdout.includes('src/app/cli.ts');
  } catch {
    return false;
  }
}
