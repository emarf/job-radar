import { matchApplied } from '../collect/applied-match.ts';
import type { AppliedRow } from '../collect/applied-types.ts';
import type { SourceName } from '../collect/discover-types.ts';
import type { WindowFit } from '../query/summary-counts.ts';
import type { SummaryInput } from './text.ts';
import type { DiscoveryState, RunState } from './state.ts';

// spec 004-hourly-summary D11: only "0", "false", "off" turn it off, so a typo keeps it on
export function summaryOn(env: { HOURLY_SUMMARY?: string }): boolean {
  return !['0', 'false', 'off'].includes(
    (env.HOURLY_SUMMARY ?? '').trim().toLowerCase(),
  );
}

// spec 004-hourly-summary D4: start is the stored end when valid and not after now, else one hour back
export function reportWindow(
  state: Pick<RunState, 'reportWindowEnd'>,
  now: Date,
): { start: Date; end: Date } {
  const stored = state.reportWindowEnd ? new Date(state.reportWindowEnd) : null;
  const ok = stored !== null && stored.getTime() <= now.getTime(); // NaN compares false
  return { start: ok ? stored : new Date(now.getTime() - 3600_000), end: now };
}

const day = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// fixed names, fixed order (FR-003, FR-004)
const SOURCES: [SourceName, string][] = [
  ['target', 'target list'],
  ['hn', 'HN'],
  ['jobicy', 'Jobicy'],
  ['wwr', 'WWR'],
];

// spec 004-hourly-summary D7: today's step from the run state; a source is failed by its latest result of today
export function discoverySummary(
  d: DiscoveryState | undefined,
  now: Date,
): SummaryInput['discovery'] {
  const today = day(now);
  if (!d || d.day !== today) return { kind: 'not-run' };
  if (d.stepFailed === today) return { kind: 'failed' };
  const failedSources = SOURCES.filter(([key]) => {
    const r = d.sources[key];
    return (
      r !== undefined &&
      (r.result === 'failed' || r.result === 'missing') &&
      day(new Date(r.at)) === today
    );
  }).map(([, label]) => label);
  return { kind: 'ok', added: d.addedToday ?? 0, failedSources };
}

// spec 004-hourly-summary D5: fit postings that the applied filter hides
export function countHidden(fit: WindowFit[], rows: AppliedRow[]): number {
  return fit.filter((p) => matchApplied(p, rows).kind === 'hide').length;
}
