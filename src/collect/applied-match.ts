import { parseLink } from './discover-match.ts';
import type {
  AppliedMatch,
  AppliedPosting,
  AppliedRow,
} from './applied-types.ts';

// spec 003-applied-filter FR-008, research R8: https only, whole host through parseLink, never opened.
// Recruitee, Teamtailor, Traffit and the board-less Workable link have no job id in the URL: null (D7).
export function parsePostingUrl(
  url: string,
): { ats: string; board: string; jobId: string } | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const link = parseLink(u);
  if (!link) return null;
  // R8: path compare ignores case; ids are lowercased in done() anyway.
  const seg = u.pathname
    .split('/')
    .filter(Boolean)
    .map((s) => s.toLowerCase());
  if (seg.at(-1) === 'application' || seg.at(-1) === 'apply') seg.pop();
  const { ats, board } = link;
  const done = (jobId: string | undefined) =>
    jobId ? { ats, board, jobId: jobId.toLowerCase() } : null;
  const digits = (s: string | undefined) =>
    /^\d+$/.test(s ?? '') ? s : undefined;
  switch (ats) {
    case 'greenhouse':
      return seg.length === 3 && seg[1] === 'jobs'
        ? done(digits(seg[2]))
        : null;
    case 'lever':
    case 'ashby':
      return seg.length === 2 && /^[0-9a-f-]{36}$/i.test(seg[1])
        ? done(seg[1])
        : null;
    case 'workable':
      return seg.length === 3 && seg[1] === 'j' && /^[a-z0-9]+$/i.test(seg[2])
        ? done(seg[2])
        : null;
    case 'smartrecruiters':
      return seg.length === 2
        ? done(/^(\d+)(?:-.*)?$/.exec(seg[1])?.[1])
        : null;
    case 'personio':
      return seg.length === 2 && seg[0] === 'job' ? done(digits(seg[1])) : null;
    case 'bamboohr':
      if (seg.length === 2 && seg[0] === 'careers') return done(digits(seg[1]));
      return seg.join('/') === 'jobs/view.php'
        ? done(digits(u.searchParams.get('id') ?? undefined))
        : null;
    default:
      return null;
  }
}

// spec 003-applied-filter B7, FR-009, research R9.
export function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .split(' ')
    .filter((w) => w && !['senior', 'staff', 'lead', 'ii', 'iii'].includes(w))
    .join(' ');
}

export function normalizeCompany(company: string): string {
  return company
    .toLowerCase()
    .trim()
    .replace(/\.$/, '')
    .replace(/[,\s]+(inc|ltd|gmbh|s\.a)$/, '')
    .trim();
}

const inProgress = (r: AppliedRow) =>
  r.status?.trim().toLowerCase() === 'in progress';

// spec 003-applied-filter D4, D7, D8, D9: a usable URL decides alone; else company and title.
export function matchApplied(
  posting: AppliedPosting,
  rows: AppliedRow[],
): AppliedMatch {
  const company = normalizeCompany(posting.company);
  const title = normalizeTitle(posting.title);
  const matching = rows.filter((r) => {
    const u = parsePostingUrl(r.postingUrl);
    if (u)
      return (
        u.ats === posting.ats &&
        u.board === posting.board.toLowerCase() &&
        u.jobId === posting.atsJobId.toLowerCase()
      );
    const c = normalizeCompany(r.company);
    const t = normalizeTitle(r.role);
    return c !== '' && t !== '' && c === company && t === title;
  });
  if (matching.length === 0) return { kind: 'none' };
  if (matching.some(inProgress)) return { kind: 'hide' };
  // Latest date first, no date last; the sort is stable, so the first row wins a tie (R10).
  const [best] = [...matching].sort((a, b) =>
    a.appliedOn === b.appliedOn
      ? 0
      : a.appliedOn === null
        ? 1
        : b.appliedOn === null
          ? -1
          : b.appliedOn.localeCompare(a.appliedOn),
  );
  return { kind: 'note', status: best.status, appliedOn: best.appliedOn };
}
