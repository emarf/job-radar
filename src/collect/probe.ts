import { ADAPTERS, type AtsName } from './adapters/index.ts';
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

// Every ATS × slug pair, in parallel. A board counts as found when it has at least one posting:
// an error (404 for an unknown board) or an empty board is a miss, since an empty board looks like a wrong slug.
// Biggest board first: a name can match an unrelated small board elsewhere.
export async function probe(
  name: string,
  fetchFn: typeof fetch,
): Promise<ProbeHit[]> {
  const tries = (Object.keys(ADAPTERS) as AtsName[]).flatMap((ats) =>
    slugCandidates(name).map((slug) => ({ ats, board: boardFor(ats, slug) })),
  );
  const results = await Promise.all(
    tries.map(async ({ ats, board }) => ({
      ats,
      board,
      postings: await count(ats, board, fetchFn).catch(() => 0),
    })),
  );
  return results
    .filter((hit) => hit.postings > 0)
    .sort((a, b) => b.postings - a.postings);
}
