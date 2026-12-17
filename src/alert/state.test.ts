import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acquireLock,
  failureAlertDue,
  isAlive,
  readState,
  releaseLock,
  writeState,
} from './state.ts';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'radar-state-'));
});
const T = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 18, h, m));
const lock = (pid: number, at: Date) =>
  writeFileSync(
    join(dir, 'run.lock'),
    JSON.stringify({ pid, startedAt: at.toISOString() }),
  );

describe('lock', () => {
  it('free: acquired and file holds pid and start', async () => {
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('acquired');
    expect(JSON.parse(readFileSync(join(dir, 'run.lock'), 'utf8'))).toEqual({
      pid: process.pid,
      startedAt: T(10).toISOString(),
    });
  });
  it('live and young: busy', async () => {
    lock(111, T(9, 30));
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('busy');
  });
  it('live and exactly 2 h: busy; older: stuck with start time', async () => {
    lock(111, T(8));
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('busy');
    const r = await acquireLock(dir, T(10, 1), () => true);
    expect(r).toEqual({
      status: 'stuck',
      holder: { pid: 111, startedAt: T(8).toISOString() },
    });
  });
  it('dead holder: taken over', async () => {
    lock(111, T(1));
    expect((await acquireLock(dir, T(10), () => false)).status).toBe(
      'acquired',
    );
    expect(JSON.parse(readFileSync(join(dir, 'run.lock'), 'utf8')).pid).toBe(
      process.pid,
    );
  });
  it('reused process id: isAlive false for a process that is not the radar', async () => {
    expect(await isAlive(process.pid)).toBe(false); // vitest worker, not src/app/cli.ts
    expect(await isAlive(2 ** 22 + 12345)).toBe(false);
  });
  it('unreadable file: taken over', async () => {
    writeFileSync(join(dir, 'run.lock'), 'not json');
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('acquired');
  });
  it('two acquires: second is busy; after release a third succeeds', async () => {
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('acquired');
    expect((await acquireLock(dir, T(10, 5), () => true)).status).toBe('busy');
    releaseLock(dir);
    releaseLock(dir);
    expect((await acquireLock(dir, T(10, 6), () => true)).status).toBe(
      'acquired',
    );
  });
});

describe('state file', () => {
  it('round trips, leaves no temp file, unreadable is empty', () => {
    writeState(dir, { lastResult: 'ok', lastRunStartedAt: 'x' });
    expect(readState(dir)).toEqual({ lastResult: 'ok', lastRunStartedAt: 'x' });
    expect(readdirSync(dir)).toEqual(['state.json']);
    writeFileSync(join(dir, 'state.json'), '{broken');
    expect(readState(dir)).toEqual({});
    expect(readState(join(dir, 'missing'))).toEqual({});
  });
});

describe('failureAlertDue', () => {
  const at = (d: Date) => ({ lastFailureAlertAt: d.toISOString() });
  it('5 h 59 min: no', () =>
    expect(failureAlertDue(at(T(4, 1)), T(10))).toBe(false));
  it('6 h: yes', () => expect(failureAlertDue(at(T(4)), T(10))).toBe(true));
  it('future time: yes', () =>
    expect(failureAlertDue(at(T(12)), T(10))).toBe(true));
  it('never alerted: yes', () => expect(failureAlertDue({}, T(10))).toBe(true));
});
