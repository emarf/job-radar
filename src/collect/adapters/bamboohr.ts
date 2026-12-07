import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

// The board is the company subdomain, as in {board}.bamboohr.com/careers.
const base = (board: string) => `https://${board}.bamboohr.com/careers`;
const PARALLEL = 8;

// Only the fields we need; the career site returns more. Checked against test/fixtures/bamboohr.json.
export type BambooList = { result: BambooItem[] };

type BambooPlace = {
  city: string | null;
  state: string | null;
  country?: string | null;
};

export type BambooItem = {
  id: string;
  jobOpeningName: string; // the job title
  departmentLabel: string | null;
  location: BambooPlace;
  atsLocation: BambooPlace;
  isRemote: boolean | null;
};

// The list has no description or date: each opening's detail has them.
export type BambooDetail = {
  result: {
    jobOpening: {
      jobOpeningShareUrl: string;
      description: string; // HTML
      datePosted: string | null; // "2026-10-28"
    };
  };
};

// An unknown board redirects to bamboohr.com's home page, so getJson fails on the HTML: a miss for probe.
// shortcut: one detail request per opening on every fetch, as SmartRecruiters; fine for software-house sized boards.
export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  const { result: items } = (await getJson(
    `${base(board)}/list`,
    fetchFn,
  )) as BambooList;
  const details: BambooDetail[] = [];
  for (let i = 0; i < items.length; i += PARALLEL) {
    const batch = items.slice(i, i + PARALLEL);
    details.push(
      ...((await Promise.all(
        batch.map((item) =>
          getJson(`${base(board)}/${item.id}/detail`, fetchFn),
        ),
      )) as BambooDetail[]),
    );
  }
  return parse(items, details);
}

export function parse(items: BambooItem[], details: BambooDetail[]): Posting[] {
  return items.map((item, i) => {
    const job = details[i].result.jobOpening;
    const [a, l] = [item.atsLocation, item.location];
    return {
      atsJobId: item.id,
      title: item.jobOpeningName.trim(),
      // each part from where it is set: a remote opening can have a country and no city
      location: [a.city ?? l.city, a.state ?? l.state, a.country]
        .filter(Boolean)
        .join(', '),
      remote: item.isRemote ? true : null,
      department: item.departmentLabel || null,
      url: job.jobOpeningShareUrl,
      descriptionText: htmlToText(job.description),
      salaryText: null,
      publishedAt: job.datePosted ? new Date(job.datePosted) : null,
    };
  });
}
