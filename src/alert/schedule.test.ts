import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunState } from './state.ts';
import {
  agentPlist,
  plistPath,
  scheduleOff,
  scheduleOn,
  statusText,
} from './schedule.ts';

const input = (d: string) => ({
  execPath: '/usr/bin/node',
  workingDirectory: '/work/a&b',
  logDir: join(d, 'logs'),
});
function setup() {
  const d = mkdtempSync(join(tmpdir(), 'radar-sched-'));
  const calls: string[][] = [];
  const env = {
    agentDir: join(d, 'agents'),
    uid: 501,
    launchctl: async (a: string[]) => void calls.push(a),
  };
  return { d, calls, env };
}

describe('schedule', () => {
  it('plist has calendar interval, escaped values, no RunAtLoad, StartInterval or token', () => {
    const p = agentPlist(input('/x'));
    expect(p).toContain('<key>StartCalendarInterval</key>');
    expect(p).toContain('<key>Minute</key>\n    <integer>0</integer>');
    expect(p).toContain('/work/a&amp;b');
    for (const bad of ['RunAtLoad', 'StartInterval', 'TOKEN', 'TELEGRAM'])
      expect(p).not.toContain(bad);
  });
  it('on: bootout then bootstrap; twice leaves one file; bootout error ignored', async () => {
    const { d, calls, env } = setup();
    await scheduleOn(input(d), env);
    await scheduleOn(input(d), {
      ...env,
      launchctl: async (a) => {
        calls.push(a);
        if (a[0] === 'bootout') throw new Error('not loaded');
      },
    });
    const file = plistPath(env.agentDir);
    expect(calls.map((c) => c[0])).toEqual([
      'bootout',
      'bootstrap',
      'bootout',
      'bootstrap',
    ]);
    expect(calls[1]).toEqual(['bootstrap', 'gui/501', file]);
    expect(readdirSync(env.agentDir)).toEqual(['com.job-radar.run.plist']);
    expect(readFileSync(file, 'utf8')).toContain('StartCalendarInterval');
  });
  it('off removes the file and works when already off', async () => {
    const { d, calls, env } = setup();
    await scheduleOn(input(d), env);
    await scheduleOff(env);
    expect(existsSync(plistPath(env.agentDir))).toBe(false);
    await scheduleOff(env);
    expect(calls.at(-1)).toEqual(['bootout', 'gui/501/com.job-radar.run']);
  });
});

const ON = { on: true as const, token: 't', dataSourceId: 'd' };

describe('statusText', () => {
  const now = new Date(2026, 11, 18, 17, 0);
  const base = {
    on: true,
    state: {},
    telegramMissing: [],
    lock: null,
    now,
    notion: ON,
    hourlySummary: true,
  };
  const at = (h: number) => new Date(2026, 11, 18, h, 0).toISOString();
  it('shows last error, delivery error and Telegram off with names', () => {
    const t = statusText({
      ...base,
      telegramMissing: ['TELEGRAM_CHAT_ID'],
      state: {
        lastRunStartedAt: new Date(2026, 11, 18, 10, 5).toISOString(),
        lastResult: 'failed',
        lastError: 'db down',
        delivery: { mac: { at: 'x', error: 'no notifier' } },
      },
    });
    expect(t).toContain('Schedule: on');
    expect(t).toContain('Last run: 2026-12-18 10:05, failed');
    expect(t).not.toContain('T10:00');
    expect(t).toContain('failed: db down');
    expect(t).toContain('Delivery error (mac): no notifier');
    expect(t).toContain('Telegram off (missing TELEGRAM_CHAT_ID)');
  });
  it('in progress and stuck', () => {
    expect(
      statusText({ ...base, lock: { pid: 1, startedAt: at(16) } }),
    ).toContain('Run in progress since 16:00');
    const old = statusText({
      ...base,
      on: false,
      lock: { pid: 1, startedAt: at(14) },
    });
    expect(old).toContain('Schedule: off');
    expect(old).toContain('stuck since 14:00');
  });
});

describe('statusText discovery lines', () => {
  const base = {
    on: true,
    state: {},
    telegramMissing: [],
    lock: null,
    now: new Date(2026, 11, 18, 17, 0),
    notion: ON,
    hourlySummary: true,
  };
  const at = new Date(2026, 11, 18, 9, 5).toISOString();
  it('says not run yet without discovery state', () => {
    expect(statusText(base)).toContain('Discovery: not run yet');
  });
  it('one line per source, fixed text; off and missing carry no time', () => {
    const t = statusText({
      ...base,
      state: {
        discovery: {
          day: '2026-12-18',
          addedUnshown: 0,
          sources: {
            wwr: { at, result: 'off', failedDays: 0 },
            jobicy: { at, result: 'failed', failedDays: 2 },
            hn: { at, result: 'ok', failedDays: 0 },
            target: { at, result: 'missing', failedDays: 1 },
          },
        },
      },
    });
    expect(t.split('\n').slice(-4)).toEqual([
      'Discovery target list: missing',
      'Discovery HN: ok, 2026-12-18 09:05',
      'Discovery Jobicy: failed 2 days in a row, 2026-12-18 09:05',
      'Discovery WWR: off',
    ]);
  });
  it('shows how many target names were tried', () => {
    const at = new Date(2026, 11, 18, 9, 5).toISOString();
    const t = statusText({
      on: true,
      state: {
        discovery: {
          day: '2026-12-18',
          addedUnshown: 0,
          sources: {
            target: {
              at,
              result: 'ok',
              failedDays: 0,
              tried: 153,
              total: 307,
            },
          },
        },
      },
      telegramMissing: [],
      lock: null,
      notion: { on: false, missing: [] },
      hourlySummary: false,
      now: new Date(2026, 11, 18, 10, 0),
    });
    expect(t).toContain(
      'Discovery target list: ok, 153 of 307 names tried, 2026-12-18 09:05',
    );
  });
});

describe('statusText Notion line (spec 003-applied-filter FR-005)', () => {
  const base = {
    on: true,
    state: {},
    telegramMissing: [],
    lock: null,
    now: new Date(2026, 11, 19, 12, 0),
    hourlySummary: true,
  };
  const t = (h: number, m: number) =>
    new Date(2026, 11, 19, h, m).toISOString();
  const line = (i: Parameters<typeof statusText>[0]) =>
    statusText(i)
      .split('\n')
      .filter((l) => l.startsWith('Notion'));
  it('prints the seven fixed texts', () => {
    const off = (missing: string[]) => ({ on: false as const, missing });
    expect(
      line({ ...base, notion: off(['NOTION_TOKEN', 'NOTION_DATA_SOURCE_ID']) }),
    ).toEqual(['Notion: off']);
    expect(line({ ...base, notion: off(['NOTION_DATA_SOURCE_ID']) })).toEqual([
      'Notion: off (missing NOTION_DATA_SOURCE_ID)',
    ]);
    expect(line({ ...base, notion: off(['NOTION_TOKEN']) })).toEqual([
      'Notion: off (missing NOTION_TOKEN)',
    ]);
    expect(line({ ...base, notion: ON })).toEqual(['Notion: not read yet']);
    const st = (n: object) => ({
      ...base,
      notion: ON,
      state: { notion: n } as never,
    });
    expect(
      line(st({ at: t(10, 1), result: 'ok', lastOkAt: t(10, 1), rows: 214 })),
    ).toEqual(['Notion: ok, 214 rows, 2026-12-19 10:01']);
    expect(
      line(
        st({
          at: t(10, 1),
          result: 'failed',
          lastOkAt: t(9, 1),
          rows: 3,
          reason: 'http',
          httpStatus: 401,
        }),
      ),
    ).toEqual(['Notion: failed at 2026-12-19 10:01, last ok 2026-12-19 09:01']);
    expect(
      line(
        st({
          at: t(10, 1),
          result: 'failed',
          lastOkAt: null,
          rows: null,
          reason: 'timeout',
        }),
      ),
    ).toEqual(['Notion: failed at 2026-12-19 10:01, last ok never']);
  });
  it('sits after the lock line and before the discovery lines', () => {
    const out = statusText({
      ...base,
      notion: ON,
      lock: { pid: 1, startedAt: t(11, 0) },
    }).split('\n');
    const i = out.indexOf('Notion: not read yet');
    expect(out[i - 1]).toMatch(/^Run in progress/);
    expect(out[i + 1]).toMatch(/^Hourly summary/); // spec 004 FR-008
    expect(out[i + 2]).toMatch(/^Discovery/);
  });
});

// spec 004-hourly-summary FR-008
describe('statusText hourly summary line', () => {
  const base = {
    on: true,
    state: {} as RunState,
    telegramMissing: [],
    lock: null,
    now: new Date(2026, 11, 21, 15, 0),
    notion: ON,
    hourlySummary: true,
  };
  const line = (i: Parameters<typeof statusText>[0]) =>
    statusText(i)
      .split('\n')
      .filter((l) => l.startsWith('Hourly summary'));
  it('off', () => {
    expect(line({ ...base, hourlySummary: false })).toEqual([
      'Hourly summary: off',
    ]);
  });
  it('on, no report yet', () => {
    expect(line(base)).toEqual(['Hourly summary: on, no report yet']);
  });
  it('on, last report in local time, no error text', () => {
    const state = {
      reportWindowEnd: new Date(2026, 11, 21, 14, 0).toISOString(),
      lastError: 'secret boom',
    };
    expect(line({ ...base, state })).toEqual([
      'Hourly summary: on, last report 2026-12-21 14:00',
    ]);
  });
  it('sits right after the Notion line', () => {
    const out = statusText(base).split('\n');
    expect(out[out.indexOf('Notion: not read yet') + 1]).toBe(
      'Hourly summary: on, no report yet',
    );
  });
});

// spec 006-auto-check D9, S2.6
describe('statusText automatic check line', () => {
  const base = {
    on: true,
    state: {} as RunState,
    telegramMissing: [],
    lock: null,
    now: new Date(2026, 11, 28, 15, 0),
    notion: ON,
    hourlySummary: true,
  };
  const line = (i: Parameters<typeof statusText>[0]) =>
    statusText(i)
      .split('\n')
      .filter((l) => l.startsWith('Automatic check'));
  const stored = (last: { state: string; at: string } | null) => ({
    day: '2026-12-28',
    calls: 0,
    failedToday: [],
    failuresInARow: 0,
    lastFailureAt: null,
    last,
  });
  it('is off without the switch', () => {
    expect(line(base)).toEqual(['Automatic check: off']);
  });
  it('is on with the last stored state and its local time', () => {
    const last = {
      state: 'ok, 3 of 30 calls today',
      at: new Date(2026, 11, 28, 14, 0).toISOString(),
    };
    expect(line({ ...base, autoCheck: { count: stored(last) } })).toEqual([
      'Automatic check: on, ok, 3 of 30 calls today, 2026-12-28 14:00',
    ]);
  });
  it('is on with no stored state', () => {
    expect(line({ ...base, autoCheck: { count: stored(null) } })).toEqual([
      'Automatic check: on, no run yet',
    ]);
  });
  it('is blocked with no usable count file', () => {
    expect(line({ ...base, autoCheck: { count: null } })).toEqual([
      'Automatic check: on, blocked, run radar check auto on again',
    ]);
  });
});
