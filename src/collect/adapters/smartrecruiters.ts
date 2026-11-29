import { htmlToText, type Posting } from '../posting.ts';
import { getJson } from './http.ts';

// The board is the company identifier as it appears in jobs.smartrecruiters.com/{identifier}.
const base = (board: string) =>
  `https://api.smartrecruiters.com/v1/companies/${board}/postings`;
const PAGE = 100; // the API's maximum
const PARALLEL = 8;

// Only the fields we need; the API returns more. Checked against test/fixtures/smartrecruiters.json.
export type SmartRecruitersList = {
  offset: number;
  totalFound: number;
  content: SmartRecruitersItem[];
};

export type SmartRecruitersItem = {
  id: string;
  name: string; // the job title
  releasedDate: string; // ISO 8601
  location: { fullLocation: string; remote: boolean; hybrid: boolean };
  department?: { label: string };
};

// The list has no description: each posting's own endpoint has it, as HTML sections
// (companyDescription, jobDescription, qualifications, additionalInformation).
export type SmartRecruitersDetail = {
  id: string;
  postingUrl: string;
  jobAd: { sections: Record<string, { text?: string }> };
};

// An unknown company is not an error here: the API answers 200 with an empty list.
// shortcut: one detail request per posting on every fetch, so a board with thousands of postings is slow;
// fetch details only for new or unseen ids if such a board is ever added.
export async function fetchBoard(
  board: string,
  fetchFn: typeof fetch,
): Promise<Posting[]> {
  const items: SmartRecruitersItem[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = (await getJson(
      `${base(board)}?limit=${PAGE}&offset=${offset}`,
      fetchFn,
    )) as SmartRecruitersList;
    items.push(...page.content);
    if (page.content.length === 0 || items.length >= page.totalFound) break;
  }
  const details: SmartRecruitersDetail[] = [];
  for (let i = 0; i < items.length; i += PARALLEL) {
    const batch = items.slice(i, i + PARALLEL);
    details.push(
      ...((await Promise.all(
        batch.map((item) => getJson(`${base(board)}/${item.id}`, fetchFn)),
      )) as SmartRecruitersDetail[]),
    );
  }
  return parse(items, details);
}

export function parse(
  items: SmartRecruitersItem[],
  details: SmartRecruitersDetail[],
): Posting[] {
  return items.map((item, i) => {
    const sections = Object.values(details[i].jobAd.sections);
    return {
      atsJobId: item.id,
      title: item.name.trim(),
      location: item.location.fullLocation ?? '',
      remote: item.location.remote ? true : item.location.hybrid ? false : null,
      department: item.department?.label ?? null,
      url: details[i].postingUrl,
      descriptionText: htmlToText(sections.map((s) => s.text ?? '').join(' ')),
      salaryText: null,
      publishedAt: item.releasedDate ? new Date(item.releasedDate) : null,
    };
  });
}

// How many postings the board has, from one list request: enough to tell whether a board exists.
export async function countPostings(
  board: string,
  fetchFn: typeof fetch,
): Promise<number> {
  const page = (await getJson(
    `${base(board)}?limit=1`,
    fetchFn,
  )) as SmartRecruitersList;
  return page.totalFound;
}
