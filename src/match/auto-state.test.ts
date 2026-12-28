import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  deleteSwitch,
  onDay,
  readCount,
  readSwitch,
  waitEnds,
  writeCount,
  writeSwitch,
  type AutoCount,
} from './auto-state.ts';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'radar-auto-state-'));
});

const count: AutoCount = {
  day: '2026-12-28',
  calls: 3,
  failedToday: [12],
  failuresInARow: 1,
  lastFailureAt: '2026-12-28T10:00:00.000Z',
  last: { state: 'ok, 3 of 30 calls today', at: '2026-12-28T10:00:00.000Z' },
};

const put = (name: string, text: string) => {
  mkdirSync(join(folder, 'check'), { recursive: true });
  writeFileSync(join(folder, 'check', name), text);
};

describe('the switch', () => {
  it('is written, read and deleted', () => {
    expect(readSwitch(folder)).toBeNull();
    writeSwitch(folder, { claudeDir: '/x/bin' });
    expect(readSwitch(folder)).toEqual({ claudeDir: '/x/bin' });
    deleteSwitch(folder);
    expect(readSwitch(folder)).toBeNull();
    deleteSwitch(folder); // twice is not an error
  });

  // spec 006-auto-check D4: a broken switch means off
  it.each(['{', 'null', '{}', '{"claudeDir": 1}', '{"claudeDir": "bin"}'])(
    'is off when the file is %s',
    (text) => {
      put('auto.json', text);
      expect(readSwitch(folder)).toBeNull();
    },
  );
});

describe('the count file', () => {
  it('is written whole, with no temporary file left', () => {
    writeCount(folder, count);
    expect(readCount(folder)).toEqual(count);
    writeCount(folder, { ...count, lastFailureAt: null, last: null });
    expect(readCount(folder)).toMatchObject({ last: null });
    expect(readdirSync(join(folder, 'check'))).toEqual(['auto-state.json']);
  });

  it('is null when it is missing', () => {
    expect(readCount(folder)).toBeNull();
  });

  it.each<[string, object]>([
    ['day', { day: 'today' }],
    ['calls', { calls: -1 }],
    ['calls', { calls: '3' }],
    ['failedToday', { failedToday: [1.5] }],
    ['failuresInARow', { failuresInARow: null }],
    ['lastFailureAt', { lastFailureAt: 5 }],
    ['last', { last: { state: 'ok' } }],
  ])('is broken with a wrong %s', (_name, wrong) => {
    put('auto-state.json', JSON.stringify({ ...count, ...wrong }));
    expect(readCount(folder)).toBeNull();
  });

  it('is broken when it is not JSON', () => {
    put('auto-state.json', '{');
    expect(readCount(folder)).toBeNull();
  });
});

// spec 006-auto-check D3
describe('onDay', () => {
  it('starts again at 0 on a later day', () => {
    expect(onDay(count, new Date(2026, 11, 29, 0, 0))).toEqual({
      ...count,
      day: '2026-12-29',
      calls: 0,
      failedToday: [],
    });
  });

  it('keeps the count on the same and on an earlier day', () => {
    expect(onDay(count, new Date(2026, 11, 28, 23, 59))).toEqual(count);
    expect(onDay(count, new Date(2026, 11, 27, 12, 0))).toEqual(count);
  });
});

// spec 006-auto-check D7
describe('waitEnds', () => {
  const failed = { ...count, failuresInARow: 2 };
  const at = Date.parse(count.lastFailureAt!);
  const HOUR = 3600_000;

  it('is 6 hours after the last of 2 failures', () => {
    expect(waitEnds(failed, new Date(at + 6 * HOUR - 1))).toEqual(
      new Date(at + 6 * HOUR),
    );
    expect(waitEnds(failed, new Date(at + 6 * HOUR))).toBeNull();
  });

  it('is null after 1 failure, and for a time in the future', () => {
    expect(waitEnds(count, new Date(at))).toBeNull();
    expect(waitEnds(failed, new Date(at - 1))).toBeNull();
  });
});
