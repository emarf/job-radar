import { classifyLocation } from '../enrich/location.ts';
import { roleMismatch } from '../enrich/role.ts';
import { ADAPTERS, HttpError, type AtsName } from './adapters/index.ts';
import { probeBoards } from './probe.ts';

// Structural: T3 owns the real SourceItem type.
export type MatchItem = {
  company: string;
  title: string;
  location: string;
  remote: boolean | null;
  text: string;
};

// spec 002-more-companies D4, B2: the two rules that make a posting's verdict column.
export function passesRules(
  item: Pick<MatchItem, 'title' | 'location' | 'remote' | 'text'>,
  spokenLanguages: string[],
): boolean {
  if (roleMismatch(item.title) !== null) return false;
  const { verdict } = classifyLocation(
    item.location,
    item.remote,
    item.text,
    spokenLanguages,
  );
  return verdict === 'ok' || verdict === 'unclear';
}

const BOARD = /^[a-z0-9][a-z0-9-]{0,62}$/;
// Hosts with the board in the first path segment, or as one subdomain label of the suffix.
const PATH_HOSTS: Record<string, AtsName> = {
  'boards.greenhouse.io': 'greenhouse',
  'job-boards.greenhouse.io': 'greenhouse',
  'jobs.lever.co': 'lever',
  'jobs.ashbyhq.com': 'ashby',
  'apply.workable.com': 'workable',
  'jobs.smartrecruiters.com': 'smartrecruiters',
};
const SUB_SUFFIXES: [string, AtsName][] = [
  ['.recruitee.com', 'recruitee'],
  ['.jobs.personio.de', 'personio'],
  ['.teamtailor.com', 'teamtailor'],
  ['.bamboohr.com', 'bamboohr'],
  ['.traffit.com', 'traffit'],
];

export function parseLink(link: URL): { ats: AtsName; board: string } | null {
  const host = link.hostname.toLowerCase();
  const pathAts = PATH_HOSTS[host];
  if (pathAts) {
    const board = link.pathname.split('/')[1]?.toLowerCase() ?? '';
    return BOARD.test(board) ? { ats: pathAts, board } : null;
  }
  for (const [suffix, ats] of SUB_SUFFIXES) {
    if (!host.endsWith(suffix)) continue;
    const label = host.slice(0, -suffix.length);
    if (!BOARD.test(label)) return null; // also rejects a dot: one label only
    return { ats, board: ats === 'teamtailor' ? host : label };
  }
  return null;
}

// spec 002-more-companies B3, B10, FR-009: https links only, whole host compared, never opened.
export function atsFromText(
  text: string,
): { ats: AtsName; board: string } | null {
  for (const raw of text.match(/https:\/\/[^\s<>"')\]]+/gi) ?? []) {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      continue;
    }
    const found = parseLink(url);
    if (found) return found;
  }
  return null;
}

// spec 002-more-companies R5: open = all postings, ok = those passing the role and location rules.
export async function boardStats(
  ats: AtsName,
  board: string,
  fetchFn: typeof fetch,
  spokenLanguages: string[],
): Promise<{ open: number; ok: number }> {
  const postings = await ADAPTERS[ats](board, fetchFn);
  const ok = postings.filter(
    (p) =>
      roleMismatch(p.title) === null &&
      classifyLocation(p.location, p.remote, p.descriptionText, spokenLanguages)
        .verdict === 'ok',
  ).length;
  return { open: postings.length, ok };
}

export type BoardMatch =
  | { kind: 'board'; ats: AtsName; board: string; open: number; ok: number }
  | { kind: 'none' }
  | { kind: 'retry' };

const gone = (e: unknown) =>
  e instanceof HttpError && (e.status === 404 || e.status === 410);

// spec 002-more-companies B3, D4, FR-006: link first, else probe; the board needs an open posting.
// retry = a network error hid the answer, so the item stays unprocessed.
export async function matchBoard(
  item: Pick<MatchItem, 'company' | 'text'>,
  deps: { fetchFn: typeof fetch; spokenLanguages: string[] },
): Promise<BoardMatch> {
  const { fetchFn, spokenLanguages } = deps;
  let target = atsFromText(item.text);
  if (!target) {
    const { hits, failures } = await probeBoards(item.company, fetchFn);
    if (hits.length === 0) return { kind: failures > 0 ? 'retry' : 'none' };
    target = { ats: hits[0].ats, board: hits[0].board };
  }
  try {
    const stats = await boardStats(
      target.ats,
      target.board,
      fetchFn,
      spokenLanguages,
    );
    return stats.open >= 1
      ? { kind: 'board', ...target, ...stats }
      : { kind: 'none' };
  } catch (error) {
    return { kind: gone(error) ? 'none' : 'retry' };
  }
}
