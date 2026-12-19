import type { RefreshDeps } from '../alert/applied-refresh.ts';
import { cleanField } from '../alert/text.ts';
import { matchApplied } from '../collect/applied-match.ts';
import type { AppliedPosting, AppliedRow } from '../collect/applied-types.ts';
import type { NotionSettings } from '../collect/notion-settings.ts';

// spec 003-applied-filter B5, story 3: one mark per posting, '' without a match. Pure: no request can leave here.
export function appliedMarks(
  postings: AppliedPosting[],
  rows: AppliedRow[],
): string[] {
  return postings.map((p) => {
    const m = matchApplied(p, rows);
    if (m.kind === 'none') return '';
    if (m.kind === 'hide') return '[applied]'; // status "In progress"
    const parts = [
      m.status && cleanField(m.status).toLowerCase(),
      m.appliedOn,
    ].filter(Boolean);
    return parts.length ? `[applied: ${parts.join(' ')}]` : '[applied]';
  });
}

const pad = (n: number) => String(n).padStart(2, '0');

// spec 003-applied-filter FR-012: the extra last line of radar new; local time like `schedule status`
export function appliedLine(
  settings: NotionSettings,
  copy: { readAt: Date } | null,
): string {
  if (!settings.on) return 'applied filter off';
  if (!copy) return 'applied list: none yet';
  const d = copy.readAt;
  return `applied list from ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// spec 003-applied-filter FR-003 (radar fetch): the dependency shape is the one the scheduled run uses
export const fetchRefreshDeps = (deps: RefreshDeps): RefreshDeps => deps;
