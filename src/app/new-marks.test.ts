import { describe, expect, it, vi } from 'vitest';
import type { AppliedRow } from '../collect/applied-types.ts';
import type { RefreshDeps } from '../alert/applied-refresh.ts';
import { appliedLine, appliedMarks, fetchRefreshDeps } from './new-marks.ts';

const row = (o: Partial<AppliedRow>): AppliedRow => ({
  company: 'Acme',
  role: 'Frontend Engineer',
  postingUrl: '',
  status: null,
  appliedOn: null,
  ...o,
});
const posting = (title: string) => ({
  company: 'Acme',
  title,
  ats: 'lever',
  board: 'acme',
  atsJobId: 'j1',
});
const marks = (r: AppliedRow) =>
  appliedMarks([posting('Frontend Engineer')], [r])[0];

describe('appliedMarks (spec 003-applied-filter B5, story 3)', () => {
  it('marks In progress as [applied]', () => {
    expect(marks(row({ status: 'In progress', appliedOn: '2026-12-01' }))).toBe(
      '[applied]',
    );
  });
  it('shows status in lower case and date', () => {
    expect(marks(row({ status: 'Rejected', appliedOn: '2026-11-14' }))).toBe(
      '[applied: rejected 2026-11-14]',
    );
  });
  it('drops the missing status', () => {
    expect(marks(row({ appliedOn: '2026-12-15' }))).toBe(
      '[applied: 2026-12-15]',
    );
  });
  it('drops the missing date', () => {
    expect(marks(row({ status: 'Rejected' }))).toBe('[applied: rejected]');
  });
  it('is [applied] when both are missing', () => {
    expect(marks(row({}))).toBe('[applied]');
  });
  it('cleans the status text', () => {
    expect(marks(row({ status: 'Re\njected' }))).toBe('[applied: re jected]');
  });
  it('gives an empty mark without a match, one per posting', () => {
    expect(
      appliedMarks([posting('Frontend Engineer'), posting('Other')], [row({})]),
    ).toEqual(['[applied]', '']);
  });
});

describe('appliedLine (FR-012)', () => {
  const on = { on: true as const, token: 't', dataSourceId: 'd' };
  const off = { on: false as const, missing: ['NOTION_TOKEN'] };
  const copy = { readAt: new Date(2026, 11, 19, 10, 2), rowCount: 3 };
  it('shows the copy time (local)', () => {
    expect(appliedLine(on, copy)).toBe('applied list from 2026-12-19 10:02');
  });
  it('says off, also when a copy exists', () => {
    expect(appliedLine(off, copy)).toBe('applied filter off');
  });
  it('says none yet without a copy', () => {
    expect(appliedLine(on, null)).toBe('applied list: none yet');
  });
});

describe('fetchRefreshDeps (story 4 scenario 6)', () => {
  it('gives refreshApplied the same dependency shape as the run', () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    const withTransaction = vi.fn();
    const deps: RefreshDeps = fetchRefreshDeps({
      env: { NOTION_TOKEN: 'x' },
      fetch: fetchFn,
      now: () => new Date(0),
      folder: '/state',
      withTransaction,
    });
    expect(Object.keys(deps).sort()).toEqual([
      'env',
      'fetch',
      'folder',
      'now',
      'withTransaction',
    ]);
    expect(deps.folder).toBe('/state');
  });
});
