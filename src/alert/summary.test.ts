import { describe, expect, it } from 'vitest';
import type { AppliedRow } from '../collect/applied-types.ts';
import type { SourceResult } from '../collect/discover-types.ts';
import type { WindowFit } from '../query/summary-counts.ts';
import type { DiscoveryState } from './state.ts';
import {
  countHidden,
  discoverySummary,
  reportWindow,
  summaryOn,
} from './summary.ts';

// local-time dates: tests pass in every time zone
const L = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m);

describe('summaryOn (D11)', () => {
  it.each(['0', 'false', 'OFF', ' off ', 'False'])('%j is off', (v) =>
    expect(summaryOn({ HOURLY_SUMMARY: v })).toBe(false),
  );
  it.each([undefined, '', '1', 'yes', 'of'])('%j is on', (v) =>
    expect(summaryOn({ HOURLY_SUMMARY: v })).toBe(true),
  );
});

describe('reportWindow (D4)', () => {
  it('starts at the stored end, ends now', () => {
    const now = L(21, 14);
    expect(
      reportWindow({ reportWindowEnd: L(21, 13).toISOString() }, now),
    ).toEqual({
      start: L(21, 13),
      end: now,
    });
  });
  it('earlier day end is kept', () => {
    const now = L(21, 8);
    expect(
      reportWindow({ reportWindowEnd: L(20, 22, 40).toISOString() }, now).start,
    ).toEqual(L(20, 22, 40));
  });
  it('no stored end: the last hour', () => {
    expect(reportWindow({}, L(21, 14)).start).toEqual(L(21, 13));
  });
  it('stored end after now (clock back): the last hour', () => {
    expect(
      reportWindow({ reportWindowEnd: L(21, 15).toISOString() }, L(21, 14))
        .start,
    ).toEqual(L(21, 13));
  });
  it('garbage stored end: the last hour', () => {
    expect(reportWindow({ reportWindowEnd: 'nope' }, L(21, 14)).start).toEqual(
      L(21, 13),
    );
  });
});

const src = (result: SourceResult['result'], at: Date) => ({
  at: at.toISOString(),
  result,
  failedDays: 0,
});
const disc = (o: Partial<DiscoveryState>): DiscoveryState =>
  ({ day: '2026-12-21', addedUnshown: 0, sources: {}, ...o }) as DiscoveryState;

describe('discoverySummary (D7)', () => {
  const now = L(21, 14);
  it('no discovery state: not run', () =>
    expect(discoverySummary(undefined, now)).toEqual({ kind: 'not-run' }));
  it('last step on an earlier day: not run', () =>
    expect(
      discoverySummary(disc({ day: '2026-12-20', addedToday: 3 }), now),
    ).toEqual({
      kind: 'not-run',
    }));
  it('whole step failed today', () =>
    expect(discoverySummary(disc({ stepFailed: '2026-12-21' }), now)).toEqual({
      kind: 'failed',
    }));
  it('step failed yesterday does not count', () =>
    expect(
      discoverySummary(disc({ stepFailed: '2026-12-20', addedToday: 1 }), now),
    ).toEqual({ kind: 'ok', added: 1, failedSources: [] }));
  it('added with failed sources in the fixed order; off and none not named', () =>
    expect(
      discoverySummary(
        disc({
          addedToday: 2,
          sources: {
            wwr: src('missing', L(21, 9)),
            hn: src('failed', L(21, 9)),
            jobicy: src('off', L(21, 9)),
            target: src('none', L(21, 9)),
          },
        }),
        now,
      ),
    ).toEqual({ kind: 'ok', added: 2, failedSources: ['HN', 'WWR'] }));
  it('a retry that worked is not named', () =>
    expect(
      discoverySummary(
        disc({ addedToday: 3, sources: { hn: src('ok', L(21, 10)) } }),
        now,
      ),
    ).toEqual({ kind: 'ok', added: 3, failedSources: [] }));
  it('a failed source from an earlier day is not named', () =>
    expect(
      discoverySummary(
        disc({ addedToday: 0, sources: { hn: src('failed', L(20, 9)) } }),
        now,
      ),
    ).toEqual({ kind: 'ok', added: 0, failedSources: [] }));
  it('target list first, all four', () =>
    expect(
      discoverySummary(
        disc({
          sources: {
            wwr: src('failed', L(21, 9)),
            jobicy: src('failed', L(21, 9)),
            hn: src('failed', L(21, 9)),
            target: src('failed', L(21, 9)),
          },
        }),
        now,
      ),
    ).toEqual({
      kind: 'ok',
      added: 0,
      failedSources: ['target list', 'HN', 'Jobicy', 'WWR'],
    }));
});

describe('countHidden (D5)', () => {
  const fit: WindowFit = {
    company: 'Acme',
    title: 'Engineer',
    url: 'https://example.com/a',
    ats: 'greenhouse',
    board: 'acme',
    atsJobId: '1',
  };
  const row = (status: string | null): AppliedRow => ({
    company: 'Acme',
    role: 'Engineer',
    postingUrl: '',
    status,
    appliedOn: null,
  });
  it('an In progress row hides a fit posting', () =>
    expect(
      countHidden(
        [fit, { ...fit, title: 'Other', atsJobId: '2' }],
        [row('In progress')],
      ),
    ).toBe(1));
  it('a note row does not count', () =>
    expect(countHidden([fit], [row('Rejected')])).toBe(0));
  it('empty rows give 0', () => expect(countHidden([fit], [])).toBe(0));
});
