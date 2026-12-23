import { ADAPTERS, HttpError, type AtsName } from './adapters/index.ts';
import { countPostings } from './adapters/smartrecruiters.ts';

export type ProbeHit = { ats: AtsName; board: string; postings: number };

// Board names to try for a company name: "CD Projekt RED" → cdprojektred, cd-projekt-red.
// Slugs are case-insensitive on the ATS we checked, so lowercase is enough.
export function slugCandidates(name: string): string[] {
  const words = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // "Żabka" → "zabka"
    .replace(/ł/g, 'l') // ł has no combining form
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return [...new Set([words.join(''), words.join('-')])].filter(Boolean);
}

// Teamtailor's board is a host; every company has {slug}.teamtailor.com (custom domains are added by hand).
const boardFor = (ats: AtsName, slug: string) =>
  ats === 'teamtailor' ? `${slug}.teamtailor.com` : slug;

// SmartRecruiters needs a request per posting to fetch a board; one list request tells it exists.
const count = (ats: AtsName, board: string, fetchFn: typeof fetch) =>
  ats === 'smartrecruiters'
    ? countPostings(board, fetchFn)
    : ADAPTERS[ats](board, fetchFn).then((postings) => postings.length);

// What an ATS answers for a board it does not have (checked 2026-12-23). A real outage still shows as
// failures on the other hosts, so the name is not taken for one without a board.
const isMiss = (ats: AtsName, error: unknown): boolean => {
  if (ats === 'bamboohr' && error instanceof SyntaxError) return true; // redirect to the home page
  if (!(error instanceof HttpError)) return false;
  return (
    error.status === 404 ||
    error.status === 410 ||
    (ats === 'traffit' && error.status === 503) ||
    (ats === 'recruitee' && error.status === 403)
  );
};

// Every ATS × slug pair, in parallel. A board counts as found when it has at least one posting:
// an empty board or an unknown-board answer is a miss, since an empty board looks like a wrong slug.
// Any other error (network, time-out, 5xx) is a failure: the board may exist (spec 002-more-companies FR-006).
// Biggest board first: a name can match an unrelated small board elsewhere.
export async function probeBoards(
  name: string,
  fetchFn: typeof fetch,
): Promise<{ hits: ProbeHit[]; failures: number }> {
  const tries = (Object.keys(ADAPTERS) as AtsName[]).flatMap((ats) =>
    slugCandidates(name).map((slug) => ({ ats, board: boardFor(ats, slug) })),
  );
  let failures = 0;
  const results = await Promise.all(
    tries.map(async ({ ats, board }) => ({
      ats,
      board,
      postings: await count(ats, board, fetchFn).catch((error: unknown) => {
        if (!isMiss(ats, error)) failures++;
        return 0;
      }),
    })),
  );
  return {
    hits: results
      .filter((hit) => hit.postings > 0)
      .sort((a, b) => b.postings - a.postings),
    failures,
  };
}

export async function probe(
  name: string,
  fetchFn: typeof fetch,
): Promise<ProbeHit[]> {
  return (await probeBoards(name, fetchFn)).hits;
}
