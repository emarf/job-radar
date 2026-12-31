import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  acquireLock,
  failureAlertDue,
  isAlive,
  readHealthState,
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
  it('acquire leaves only run.lock, never empty', async () => {
    await acquireLock(dir, T(10), () => true);
    expect(readdirSync(dir)).toEqual(['run.lock']);
    expect(readFileSync(join(dir, 'run.lock'), 'utf8')).not.toBe('');
  });
  it('empty run.lock counts as dead', async () => {
    writeFileSync(join(dir, 'run.lock'), '');
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('acquired');
    expect(readdirSync(dir)).toEqual(['run.lock']);
  });
  it('lock replaced between read and takeover: busy, no overlap', async () => {
    lock(111, T(1));
    const r = await acquireLock(dir, T(10), () => {
      lock(222, T(9, 59)); // another run took over and wrote its own lock
      return false;
    });
    expect(r).toEqual({
      status: 'busy',
      holder: { pid: 222, startedAt: T(9, 59).toISOString() },
    });
    expect(readdirSync(dir)).toEqual(['run.lock']); // fresh lock put back
    expect(JSON.parse(readFileSync(join(dir, 'run.lock'), 'utf8')).pid).toBe(
      222,
    );
  });
  it('live holder with invalid or missing start: stuck', async () => {
    writeFileSync(
      join(dir, 'run.lock'),
      JSON.stringify({ pid: 111, startedAt: 'garbage' }),
    );
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('stuck');
    writeFileSync(join(dir, 'run.lock'), JSON.stringify({ pid: 111 }));
    expect((await acquireLock(dir, T(10), () => true)).status).toBe('stuck');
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

describe('notion state (spec 003-applied-filter FR-006)', () => {
  it('round trips the notion key; a file without it reads as before', () => {
    const dir = mkdtempSync(join(tmpdir(), 'radar-state-'));
    const notion = {
      at: '2026-12-19T10:01:00.000Z',
      result: 'failed' as const,
      lastOkAt: null,
      rows: null,
      reason: 'http' as const,
      httpStatus: 401,
    };
    writeState(dir, { lastResult: 'ok', notion });
    expect(readState(dir).notion).toEqual(notion);
    writeState(dir, { lastResult: 'ok' });
    expect(readState(dir).notion).toBeUndefined();
  });
});

describe('reportWindowEnd (spec 004-hourly-summary D4)', () => {
  it('round-trips with and without the field', () => {
    writeState(dir, { lastResult: 'ok' });
    expect(readState(dir).reportWindowEnd).toBeUndefined();
    writeState(dir, { reportWindowEnd: T(10).toISOString() });
    expect(readState(dir).reportWindowEnd).toBe(T(10).toISOString());
  });
});

describe('health line state (spec 007-radar-health D16)', () => {
  const at = '2026-12-31T10:00:00.000Z';
  const read = (health: unknown) => {
    writeFileSync(
      join(dir, 'state.json'),
      JSON.stringify({ lastResult: 'ok', health }),
    );
    return readHealthState(readState(dir));
  };

  it('missing: empty, and the other keys do not change', () => {
    writeState(dir, { lastResult: 'ok', reportWindowEnd: at });
    const state = readState(dir);
    expect(readHealthState(state)).toEqual({ firstShown: {} });
    expect(state).toEqual({ lastResult: 'ok', reportWindowEnd: at });
  });

  it('wrong type: empty', () => {
    for (const bad of [
      null,
      'x',
      [],
      {},
      { firstShown: null },
      { firstShown: [] },
    ])
      expect(read(bad)).toEqual({ firstShown: {} });
  });

  it('a bad time: empty', () => {
    for (const bad of [
      { lastShownAt: 'soon', firstShown: {} },
      { lastShownAt: 5, firstShown: {} },
      { lastShownAt: at, firstShown: { '1:silent': at, '2:failing': 'x' } },
      { firstShown: { '1:silent': 5 } },
    ])
      expect(read(bad)).toEqual({ firstShown: {} });
  });

  it('a good value round-trips, with and without lastShownAt', () => {
    const good = { lastShownAt: at, firstShown: { '1:silent': at } };
    expect(read(good)).toEqual(good);
    expect(read({ firstShown: {} })).toEqual({ firstShown: {} });
  });
});
