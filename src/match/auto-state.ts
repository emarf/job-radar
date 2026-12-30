import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join } from 'node:path';

// The two files of the automatic check in <state folder>/check: the switch and the count.

// spec 006-auto-check D3: a constant, not a setting
export const MAX_CALLS = 30;
// spec 006-auto-check D6
export const MAX_CHECK_MS = 10 * 60_000;
export const MAX_INTO_RUN_MS = 30 * 60_000;
// spec 006-auto-check D7
export const FAILURES_TO_STOP = 2;
const WAIT_MS = 6 * 3600_000;

export type AutoSwitch = { claudeDir: string }; // the folder of `claude` (D5)

export type AutoCount = {
  day: string; // local day, "YYYY-MM-DD"
  calls: number;
  failedToday: number[]; // posting ids
  failuresInARow: number;
  lastFailureAt: string | null;
  last: { state: string; at: string } | null;
};

const file = (folder: string, name: string) => join(folder, 'check', name);

function read(folder: string, name: string): any {
  try {
    return JSON.parse(readFileSync(file(folder, name), 'utf8'));
  } catch {
    return null;
  }
}

// whole or not at all, and on disk before the caller goes on (D3)
function write(folder: string, name: string, value: object): void {
  mkdirSync(join(folder, 'check'), { recursive: true });
  const tmp = file(folder, `${name}.${process.pid}.tmp`);
  const fd = openSync(tmp, 'w');
  try {
    writeFileSync(fd, JSON.stringify(value));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file(folder, name));
}

// spec 006-auto-check D4: a missing or broken switch means off
export function readSwitch(folder: string): AutoSwitch | null {
  const v = read(folder, 'auto.json');
  return typeof v?.claudeDir === 'string' && isAbsolute(v.claudeDir)
    ? { claudeDir: v.claudeDir }
    : null;
}

export const writeSwitch = (folder: string, value: AutoSwitch) =>
  write(folder, 'auto.json', value);

export const deleteSwitch = (folder: string) =>
  rmSync(file(folder, 'auto.json'), { force: true });

const isCount = (n: unknown) => Number.isInteger(n) && (n as number) >= 0;

// null: missing or broken
export function readCount(folder: string): AutoCount | null {
  const v = read(folder, 'auto-state.json');
  const ok =
    /^\d{4}-\d{2}-\d{2}$/.test(v?.day) &&
    isCount(v.calls) &&
    Array.isArray(v.failedToday) &&
    v.failedToday.every(isCount) &&
    isCount(v.failuresInARow) &&
    (v.lastFailureAt === null || typeof v.lastFailureAt === 'string') &&
    (v.last === null ||
      (typeof v.last?.state === 'string' && typeof v.last.at === 'string'));
  return ok ? (v as AutoCount) : null;
}

export const writeCount = (folder: string, value: AutoCount) =>
  write(folder, 'auto-state.json', value);

export function localDay(at: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
}

// spec 006-auto-check D3: only a later day starts a new count
export function onDay(count: AutoCount, now: Date): AutoCount {
  const day = localDay(now);
  return day > count.day ? { ...count, day, calls: 0, failedToday: [] } : count;
}

// spec 006-auto-check D7: when the wait after failed calls ends; null when there is no wait.
// A failure time in the future counts as expired.
export function waitEnds(count: AutoCount, now: Date): Date | null {
  if (count.failuresInARow < FAILURES_TO_STOP) return null;
  const at = Date.parse(count.lastFailureAt ?? '');
  const age = now.getTime() - at;
  return age >= 0 && age < WAIT_MS ? new Date(at + WAIT_MS) : null;
}
