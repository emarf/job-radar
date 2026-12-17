import { execFile } from 'node:child_process';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export type Delivery = { at: string; error: string | null };

export type RunState = {
  lastRunStartedAt?: string;
  lastRunEndedAt?: string;
  lastResult?: 'ok' | 'nothing-new' | 'failed';
  failureKind?: string | null;
  lastError?: string | null;
  lastFailureAlertAt?: string | null;
  delivery?: { mac?: Delivery; telegram?: Delivery };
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
    if (v && Number.isInteger(v.pid) && typeof v.startedAt === 'string')
      return v as LockInfo;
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
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(file, JSON.stringify(mine), { flag: 'wx' });
      return { status: 'acquired' };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    const holder = readLock(file);
    if (holder && (await isAlive(holder.pid))) {
      const age = now.getTime() - Date.parse(holder.startedAt);
      return { status: age > STUCK_AFTER_MS ? 'stuck' : 'busy', holder };
    }
    try {
      unlinkSync(file); // takeover (R4)
    } catch {
      // another run removed it first; the retry decides
    }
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
