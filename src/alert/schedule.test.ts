import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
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

describe('statusText', () => {
  const now = new Date(2026, 11, 18, 17, 0);
  const base = { on: true, state: {}, telegramMissing: [], lock: null, now };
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
});
